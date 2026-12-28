package main

import (
	"context"
	"errors"

	"slices"
	"strconv"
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
	continuity        continuity
	resumed, noUplink bool

	watches                            map[string]portWatch
	portBusy, testing                  bool
	benchAfter, rebindAfter, linkCheck int64
	routes                             map[string]routeEvidence
	resolverAt                         int64
	resolverOK                         bool
	board                              dashboard
	pendingScope                       string
	pendingUntil                       int64
	pendingCheck                       bool
	issue                              incident
	announced, checkDNS, resolving     bool
	requested                          string
	manualAfter, restartAfter          int64
	rates                              map[string]obj
	revision                           uint64
	changes                            chan struct{}
	spans                              map[string]span
	started, lastRecovery              int64
	recoveries                         int

	sync.Mutex
	workers                          sync.WaitGroup
	systemLocked                     bool
	engine                           engine
	dir                              string
	db                               store
	opts                             options
	pins                             []string
	focus                            focus
	s                                snapshot
	at, lastPrune, lastCost, lastDNS int64
	slow, locked, battery, failed    bool
	cost, links                      string
	dns                              any
	events                           []event
	traffic                          []point
	samples                          map[string][]sample
	last                             map[string]int64
	busy                             bool
	cancel                           context.CancelFunc
	generation                       int
	updates                          updater
	wake                             chan struct{}
}

func newAgent(e engine, db store, dir string) *agent {
	a := &agent{started: time.Now().UnixMilli(), db: db, dir: dir, engine: e, cost: "unknown", wake: make(chan struct{}, 1)}
	a.opts = options{Targets: "pins", Interval: "auto", Retention: "24", AutoRecover: true, MeteredSaver: true, BatterySaver: true}
	var p options
	if db.get("policy", &p) && p.valid() {
		a.opts = p
	}
	a.db.get("dns-restart-after", &a.restartAfter)
	a.reset()
	return a
}
func (a *agent) reset() {
	a.routes = nil
	a.continuity = continuity{}
	a.watches = map[string]portWatch{}
	a.linkCheck = 0
	a.generation++
	if a.cancel != nil {
		a.cancel()
	}
	a.traffic = nil
	a.board = dashboard{}
	a.resolverAt = 0
	a.events = nil
	a.samples = map[string][]sample{}
	a.last = map[string]int64{}
	a.pins = nil
	a.focus = focus{}
	a.issue = incident{}
	a.announced = false
	a.requested = ""
	a.checkDNS = false
	a.lastDNS = 0
	a.dns = nil
}
func (a *agent) check(e error) {
	if e != nil {
		a.failed = true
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
			a.db.get("ports/"+hash(s.Scope), &a.watches)
			if a.watches == nil {
				a.watches = map[string]portWatch{}
			}
			if a.opts.History {
				a.events = a.db.events(hash(s.Scope))
				if len(a.events) > 32 {
					a.events = a.events[:32]
				}
			}
		}
	}
	a.s = s
	a.continuity.update(old, s, a.at, now)
	keepFlow := running(s, now) && meshAddress(s.Status.Self.ip())
	a.occupancy(s, now)
	a.observePaths(s, now)
	a.changed()
	a.at = now
	if s.Scope == "" {
		return
	}
	if old.Scope != s.Scope || old.Live != s.Live || old.Status.BackendState != s.Status.BackendState {
		msg := "engine.wait"
		if !s.Prefs.WantRunning || s.Status.BackendState == "Stopped" {
			msg = "network.stopped"
		} else if s.Live {
			msg = "network.online"
		} else if s.Status.BackendState == "Running" {
			msg = "control.wait"
		}
		a.record(now, msg)
		if !s.Live {
			a.generation++
			if a.cancel != nil {
				a.cancel()
			}
			a.samples = map[string][]sample{}
			a.last = map[string]int64{}
			if !keepFlow {
				a.traffic = nil
				a.board = dashboard{}
			}
			a.dns = nil
			a.lastDNS = 0
			a.checkDNS = false
			a.requested = ""
		}
	}
	me := s.Status.Self
	if me != nil && me.KeyExpiry != nil && me.KeyExpiry.UnixMilli() > now && me.KeyExpiry.UnixMilli()-now < 7*day {
		var date string
		k := "expiry/" + hash(s.Scope)
		if !a.db.get(k, &date) || date != me.KeyExpiry.String() {
			a.record(now, "device.expiring")
			a.check(a.db.set(k, me.KeyExpiry.String()))
		}
	}
	if !s.Live && !keepFlow {
		a.traffic = nil
		a.board = dashboard{}
		a.linkCheck = 0
		return
	}
	if s.Live && old.Live && s.Scope == old.Scope {
		for id := range old.Nodes {
			if s.Nodes[id] == nil {
				a.record(now, "peer.removed", map[string]string{"peer": short(id)})
			}
		}
	}
	var down, up int64
	valid := false
	for id, n := range s.Nodes {
		before := old.Nodes[id]
		if before == nil || old.Scope != s.Scope || before.ip() != n.ip() || before.UserID != n.UserID ||
			(!old.Live || !s.Live) && (!running(old, now) || !keepFlow || old.Status.Self.ip() != me.ip() || !n.InNetworkMap || !before.InNetworkMap ||
				!meshAddress(n.ip()) || n.ip() == me.ip() || n.KeyExpiry != nil && !n.KeyExpiry.IsZero() && n.KeyExpiry.UnixMilli() <= now) {
			continue
		}
		if s.Live && old.Live && n.Online != before.Online {
			a.record(now, map[bool]string{true: "peer.online", false: "peer.offline"}[n.Online], map[string]string{"peer": short(id)})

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
	// Preserve byte counters but never count stale peers as online.
	if s.Live {
		a.capture(now, elapsed, v)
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
	// One bounded confirmation after a failed round, including an explicit
	// one-shot check. Pause while locked, disconnected or no longer eligible.
	for id, rows := range a.samples {
		if failures(rows, now) != 1 {
			continue
		}
		last := rows[len(rows)-1]
		n := a.s.Nodes[id]
		if n != nil && n.Online && n.ip() == last.IP && now-last.Time >= 15000 && now-last.Time < 60000 && a.last[id] <= last.Time {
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
			} else if visible && (f.Overview == id || slices.Contains(a.board.Compare, id)) {
				delay = 15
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
	a.saveProbe(id, r)
	if a.opts.History {
		a.check(a.db.add(s.key(n), r, n.path()))
		a.check(a.db.aggregate(hash(s.Scope), r.Time, 0, 0, r))
	}
	return r, nil
}
func (a *agent) tick(ctx context.Context) {
	s, err := a.engine.read(ctx)
	if err != nil {
		s = snapshot{}
	}
	now := time.Now().UnixMilli()
	links, usable := linkSignature()
	a.Lock()
	changed := links != "" && a.links != "" && links != a.links
	if links != "" {
		a.links = links
		a.noUplink = !usable
	}
	if changed || now-a.lastCost >= 60000 || now < a.lastCost {
		a.lastCost = now
		a.Unlock()
		c, b := resources(ctx)
		a.Lock()
		a.cost = c
		a.battery = b
	}
	a.slow = a.opts.BatterySaver && a.battery || a.opts.MeteredSaver && a.cost != "free"
	resumed := a.at != 0 && (a.resumed || now-a.at > 20000 || now < a.at)
	a.resumed = false
	if changed || resumed {
		a.routes = nil
		a.continuity = continuity{}
	}
	previous := a.s
	a.observe(s, now)
	if !s.Live || !s.Prefs.CorpDNS {
		a.resolverAt = 0
	} else if changed || resumed || a.resolverAt == 0 || now-a.resolverAt >= 30000 {
		a.resolverOK = resolverReady()
		a.resolverAt = now
	}
	if changed || resumed {
		if resumed {
			a.record(now, "monitor.resumed")
		} else {
			a.record(now, "network.changed")
		}
		if previous.Scope == s.Scope && running(previous, now) && running(s, now) && !a.noUplink {
			a.linkCheck = now + 3000
		}
		a.resetWatchEvidence()
		a.samples = map[string][]sample{}
		a.last = map[string]int64{}
		a.generation++
		if a.cancel != nil {
			a.cancel()
		}
		a.dns = nil
		a.lastDNS = 0
	}
	if now-a.lastPrune >= 60000 || now < a.lastPrune {
		a.lastPrune = now
		a.check(a.db.prune(now, a.opts.hours()))
	}
	if now >= a.focus.Until {
		a.locked = false
	}
	if !s.Live || !previous.Live {
		a.resetWatchEvidence()
	}
	a.checkPorts(ctx, now)
	target := a.next(now)
	a.scheduleDNS(ctx, s, now)
	a.track(now)
	if a.engine.siteFile != "" {
		a.updateTick(ctx, now)
	}
	a.Unlock()
	if target != nil {
		a.workers.Add(1)
		go func() { defer a.workers.Done(); a.probe(ctx, target.ID, true) }()
	}
	if err == nil {
		a.repair(ctx, s, now)
		a.recoverLink(ctx, now)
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
