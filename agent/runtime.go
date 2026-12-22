package main

import (
	"context"
	"errors"
	"net"

	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type options struct {
	Smart, History, AutoRecover, AutoDNS, BatterySaver, MeteredSaver, AutoCheck, AutoDownload bool
	Targets, Interval, Retention                                                              string
}

func (p options) valid() bool {
	return (p.Targets == "pins" || p.Targets == "all") && (p.Interval == "auto" || p.Interval == "60" || p.Interval == "300" || p.Interval == "900") && (p.Retention == "6" || p.Retention == "24" || p.Retention == "72") && (!p.AutoDownload || p.AutoCheck)
}
func (p options) hours() int { n, _ := strconv.Atoi(p.Retention); return n }

type focus struct {
	Detail, Overview, HistoryNode string
	Manual, Dashboard, Visible    bool
	Until                         int64
}
type point struct {
	Time int64    `json:"time"`
	Down *float64 `json:"down"`
	Up   *float64 `json:"up"`
}
type agent struct {
	rates                 map[string]obj
	revision              uint64
	changes               chan struct{}
	spans                 map[string]span
	started, lastRecovery int64
	recoveries            int

	sync.Mutex
	workers                                                 sync.WaitGroup
	systemLocked                                            bool
	engine                                                  engine
	dir                                                     string
	db                                                      store
	opts                                                    options
	pins                                                    []string
	focus                                                   focus
	s                                                       snapshot
	at, lastPrune, missing, retry, delay, lastCost, lastDNS int64
	slow, locked, battery, failed                           bool
	cost, links                                             string
	dns                                                     any
	events                                                  []event
	traffic                                                 []point
	samples                                                 map[string][]sample
	last                                                    map[string]int64
	busy                                                    bool
	cancel                                                  context.CancelFunc
	generation                                              int
	updates                                                 updater
	wake                                                    chan struct{}
}

func newAgent(e engine, db store, dir string) *agent {
	a := &agent{started: time.Now().UnixMilli(), db: db, dir: dir, engine: e, cost: "unknown", wake: make(chan struct{}, 1)}
	a.opts = options{Targets: "pins", Interval: "auto", Retention: "24", AutoRecover: true, MeteredSaver: true, BatterySaver: true}
	var p options
	if db.get("policy", &p) && p.valid() {
		a.opts = p
	}
	a.reset()
	if !a.opts.History {
		a.check(db.clear())
	}
	return a
}
func (a *agent) reset() {
	a.generation++
	if a.cancel != nil {
		a.cancel()
	}
	a.traffic = nil
	a.events = nil
	a.samples = map[string][]sample{}
	a.last = map[string]int64{}
	a.pins = nil
	a.focus = focus{}
	a.missing = 0
	a.retry = 0
	a.delay = 15000
	a.lastDNS = 0
	a.dns = nil
}
func (a *agent) check(e error) {
	if e != nil {
		a.failed = true
	}
}
func (a *agent) record(t int64, label string) {
	a.events = append([]event{{t, label}}, a.events...)
	if len(a.events) > 32 {
		a.events = a.events[:32]
	}
	if a.opts.History && a.s.Owner != "" {
		_, e := a.db.Exec("INSERT INTO events VALUES(?,?,?)", hash(a.s.Scope), t, label)
		a.check(e)
	}
}
func short(id string) string {
	return hash(id)[:8]
}
func (a *agent) observe(s snapshot, now int64) {
	a.rates = map[string]obj{}
	old := a.s
	elapsed := now - a.at
	if s.Scope != old.Scope {
		a.reset()
		if s.Owner != "" {
			a.db.get("pins/"+hash(s.Scope), &a.pins)
			if a.opts.History {
				a.events = a.db.events(hash(s.Scope))
				if len(a.events) > 32 {
					a.events = a.events[:32]
				}
			}
		}
	}
	a.s = s
	a.occupancy(s, now)
	a.changed()
	a.at = now
	if s.Scope == "" {
		return
	}
	if old.Scope != s.Scope || old.Live != s.Live || old.Status.BackendState != s.Status.BackendState {
		msg := "等待引擎"
		if !s.Prefs.WantRunning || s.Status.BackendState == "Stopped" {
			msg = "已停止连接"
		} else if s.Live {
			msg = "本机在线"
		} else if s.Status.BackendState == "Running" {
			msg = "等待网络恢复"
		}
		a.record(now, msg)
		if !s.Live {
			a.generation++
			if a.cancel != nil {
				a.cancel()
			}
			a.samples = map[string][]sample{}
			a.last = map[string]int64{}
			a.traffic = nil
			a.dns = nil
		}
	}
	me := s.Status.Self
	if me != nil && me.KeyExpiry != nil && me.KeyExpiry.UnixMilli() > now && me.KeyExpiry.UnixMilli()-now < 7*day {
		var date string
		k := "expiry/" + hash(s.Scope)
		if !a.db.get(k, &date) || date != me.KeyExpiry.String() {
			a.record(now, "本机授权将在 7 天内到期")
			a.check(a.db.set(k, me.KeyExpiry.String()))
		}
	}
	if !s.Live {
		return
	}
	if old.Live && s.Scope == old.Scope {
		for id := range old.Nodes {
			if s.Nodes[id] == nil {
				a.record(now, "节点 "+short(id)+" 已移出网络视图")
			}
		}
	}
	var down, up int64
	valid := false
	for id, n := range s.Nodes {
		before := old.Nodes[id]
		if before == nil || !old.Live || old.Scope != s.Scope || before.ip() != n.ip() {
			continue
		}
		if n.Online != before.Online {
			a.record(now, "节点 "+short(id)+map[bool]string{true: " 上线", false: " 离线"}[n.Online])
		} else if n.Online && n.path() != before.path() {
			a.record(now, "节点 "+short(id)+" · "+map[string]string{"direct": "直连", "relay": "中继", "unknown": "路径待确认"}[n.path()])
		}
		if n.RxBytes >= before.RxBytes && n.TxBytes >= before.TxBytes && elapsed > 0 && elapsed < 60000 {
			if elapsed <= 12000 {
				a.rates[id] = obj{"down": float64(n.RxBytes-before.RxBytes) * 1000 / float64(elapsed), "up": float64(n.TxBytes-before.TxBytes) * 1000 / float64(elapsed)}
			}
			down += n.RxBytes - before.RxBytes
			up += n.TxBytes - before.TxBytes
			valid = true
		}
	}
	for id, rows := range a.samples {
		n := s.Nodes[id]
		if n == nil || !n.Online || n.ip() != rows[len(rows)-1].IP || now-rows[len(rows)-1].Time > 300000 {
			delete(a.samples, id)
		}
	}
	for id := range a.last {
		if n := s.Nodes[id]; n == nil || !n.Online {
			delete(a.last, id)
		}
	}
	if valid && a.opts.History {
		a.check(a.db.aggregate(hash(s.Scope), now, down, up, sample{}))
	}
	v := point{Time: now}
	if valid && elapsed <= 12000 {
		d, u := float64(down)*1000/float64(elapsed), float64(up)*1000/float64(elapsed)
		v.Down = &d
		v.Up = &u
	}
	a.traffic = append(a.traffic, v)
	for len(a.traffic) > 100 || a.traffic[0].Time < now-300000 {
		a.traffic = a.traffic[1:]
	}
}
func (a *agent) next(now int64) *node {
	if !a.s.Live || a.busy || a.systemLocked || a.locked {
		return nil
	}
	f := a.focus
	visible := f.Visible && now < f.Until
	if a.manual(now) {
		if n := a.s.Nodes[f.Overview]; n != nil && n.Online && n.ip() != "" && now-a.last[n.ID] >= 10000 {
			return n
		}
	}
	if !a.opts.Smart {
		return nil
	}
	pins := map[string]bool{}
	for _, id := range a.pins {
		pins[id] = true
	}
	var best *node
	for id, n := range a.s.Nodes {
		if a.manual(now) && f.Overview == id || !n.Online || n.ip() == "" || !pins[id] && a.opts.Targets != "all" {
			continue
		}
		delay, _ := strconv.Atoi(a.opts.Interval)
		if delay == 0 {
			delay = 300
			if pins[id] {
				delay = 60
			}
		}
		if a.slow {
			delay = max(300, delay*3)
		} else {
			if visible && f.Detail == id {
				delay = 10
			} else if visible && f.Overview == id {
				delay = 15
			}
			rows := a.samples[id]
			l := len(rows)
			if l > 0 && rows[l-1].Received == 0 && (l == 1 || rows[l-2].Received != 0) {
				delay = min(15, delay)
			}
		}
		if now-a.last[id] >= int64(delay)*1000 && (best == nil || a.last[id] < a.last[best.ID] || a.last[id] == a.last[best.ID] && id < best.ID) {
			best = n
		}
	}
	return best
}
func (a *agent) probe(ctx context.Context, id string, automatic bool) (sample, error) {
	a.Lock()
	s := a.s
	n := s.Nodes[id]
	if a.systemLocked || a.locked || !s.Live || n == nil || !n.Online || a.busy || automatic && a.next(time.Now().UnixMilli()) != n {
		a.Unlock()
		return sample{}, errors.New("busy")
	}
	a.busy = true
	gen := a.generation
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	a.cancel = cancel
	a.last[id] = time.Now().UnixMilli()
	a.Unlock()
	defer cancel()
	r, e := a.engine.probe(ctx, s, n)
	a.Lock()
	defer a.Unlock()
	a.busy = false
	a.cancel = nil
	current := a.s.Nodes[id]
	if e != nil || gen != a.generation || a.systemLocked || a.locked || !a.s.Live || current == nil || !current.Online || current.ip() != r.IP {
		return sample{}, errors.New("changed")
	}
	rows := append(a.samples[id], r)
	if len(rows) > 30 {
		rows = rows[len(rows)-30:]
	}
	a.samples[id] = rows
	a.changed()
	if r.Received == 0 {
		a.record(r.Time, "节点 "+short(id)+" · 私网无响应")
	}
	if a.opts.History {
		a.check(a.db.add(s.key(n), r, n.path()))
		a.check(a.db.aggregate(hash(s.Scope), r.Time, 0, 0, r))
	}
	return r, nil
}
func (a *agent) eligible(s snapshot, t int64) bool {
	me := s.Status.Self
	return a.opts.AutoRecover && me != nil && s.Owner != "" && s.Status.BackendState == "Running" && s.Prefs.WantRunning && !me.Online && (me.KeyExpiry == nil || me.KeyExpiry.IsZero() || me.KeyExpiry.UnixMilli() > t)
}
func (a *agent) recover(ctx context.Context, s snapshot, t int64) {
	a.Lock()
	if !a.eligible(s, t) {
		a.missing = 0
		a.delay = 15000
		a.retry = 0
		a.Unlock()
		return
	}
	if a.missing == 0 {
		a.missing = t
	}
	if t-a.missing < 8000 || t < a.retry {
		a.Unlock()
		return
	}
	a.retry = t + a.delay
	a.delay = min(a.delay*2, 300000)
	a.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	fresh, e := a.engine.read(ctx)
	a.Lock()
	ok := e == nil && fresh.Scope == s.Scope && a.eligible(fresh, t)
	a.Unlock()
	if !ok {
		return
	}
	err := a.engine.command(ctx, "debug", "rebind").Run()
	a.Lock()
	defer a.Unlock()
	if err != nil {
		a.record(t, "重新绑定失败，稍后重试")
	} else {
		a.lastRecovery = t
		a.recoveries++
		a.record(t, "已请求重新绑定网络接口")
	}
}
func (a *agent) tick(ctx context.Context) {
	s, err := a.engine.read(ctx)
	if err != nil {
		s = snapshot{}
	}
	now := time.Now().UnixMilli()
	addrs, _ := net.InterfaceAddrs()
	var names []string
	for _, v := range addrs {
		names = append(names, v.String())
	}
	sort.Strings(names)
	links := strings.Join(names, ",")
	a.Lock()
	changed := a.links != "" && links != a.links
	a.links = links
	if changed || now-a.lastCost >= 60000 || now < a.lastCost {
		a.lastCost = now
		a.Unlock()
		c, b := resources(ctx)
		a.Lock()
		a.cost = c
		a.battery = b
	}
	a.slow = a.opts.BatterySaver && a.battery || a.opts.MeteredSaver && a.cost != "free"
	a.observe(s, now)
	if changed {
		a.record(now, "网络接口变化")
		a.lastDNS = 0
	}
	if now-a.lastPrune >= 60000 || now < a.lastPrune {
		a.lastPrune = now
		a.check(a.db.prune(now, a.opts.hours()))
	}
	if now >= a.focus.Until {
		a.locked = false
	}
	target := a.next(now)
	if a.opts.AutoDNS && s.Live && !a.systemLocked && !a.locked && (a.lastDNS == 0 || len(s.Status.Health) > 0 && now-a.lastDNS >= 300000) {
		a.lastDNS = now
		g := a.generation
		a.workers.Add(1)
		go func() {
			defer a.workers.Done()
			c, cancel := context.WithTimeout(ctx, 4*time.Second)
			defer cancel()
			code := diagnose(c, s)
			a.Lock()
			defer a.Unlock()
			if a.generation == g && a.opts.AutoDNS {
				a.dns = map[string]any{"code": code, "time": now}
			}
		}()
	}
	if !a.opts.AutoDNS {
		a.dns = nil
	}
	if a.engine.siteFile != "" {
		a.updateTick(ctx, now)
	}
	a.Unlock()
	if target != nil {
		a.workers.Add(1)
		go func() { defer a.workers.Done(); a.probe(ctx, target.ID, true) }()
	}
	if err == nil {
		a.recover(ctx, s, now)
	}
}
func (a *agent) loop(ctx context.Context) {
	for ctx.Err() == nil {
		a.tick(ctx)
		delay := 4 * time.Second
		a.Lock()
		now := time.Now().UnixMilli()
		if a.manual(now) {
			remaining := a.last[a.focus.Overview] + 10000 - now
			if remaining > 0 && remaining < 4000 {
				delay = time.Duration(remaining) * time.Millisecond
			}
		}
		a.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		case <-a.wake:
		}
	}
}
