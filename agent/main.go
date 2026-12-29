package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"
)

const version = "0.37.0"

var instance atomic.Pointer[agent]

func setLocked(locked bool) {
	if a := instance.Load(); a != nil {
		a.Lock()
		a.systemLocked = locked
		if locked && a.cancel != nil {
			a.cancel()
		}
		a.Unlock()
	}
}

func resumeEngine() {
	if a := instance.Load(); a != nil {
		a.Lock()
		a.resumed = true
		a.Unlock()
		select {
		case a.wake <- struct{}{}:
		default:
		}
	}
}

type request struct {
	IP                                                   string
	Port                                                 int
	Compare                                              []string
	Minutes                                              int64
	After                                                uint64
	Dashboard                                            bool
	V                                                    int
	Op, Site, Owner, Node, Overview, Detail, HistoryNode string
	Visible, Manual                                      bool
	Locked                                               *bool
	Policy                                               *options
	Pins                                                 *[]string
	Rows                                                 [][]json.RawMessage
}
type obj = map[string]any

func bad(s string) obj { return obj{"error": s, "v": 1} }
func (a *agent) handle(ctx context.Context, q request) obj {
	if q.V != 1 {
		return bad("version")
	}
	if q.Op == "benchmark" {
		return a.benchmark(ctx, q)
	}
	if q.Op == "wait" {
		return a.wait(ctx, q.After)
	}
	a.Lock()
	if q.Op == "probe" {
		if a.s.Site != q.Site || a.s.Owner != q.Owner {
			a.Unlock()
			return bad("scope")
		}
		a.Unlock()
		r, e := a.probe(ctx, q.Node, false)
		if e != nil {
			return bad("unavailable")
		}
		return obj{"v": 1, "result": r}
	}
	defer a.Unlock()
	now := time.Now().UnixMilli()
	s := a.s
	switch q.Op {
	case "watchPort":
		return a.watch(q)
	case "health":
		var latest int64
		for _, rows := range a.samples {
			if len(rows) > 0 {
				latest = max(latest, rows[len(rows)-1].Time)
			}
		}
		return obj{"v": 1, "version": version, "sampleAt": a.at, "live": s.Live, "continuity": a.continuityStatus(now), "recoveries": a.recoveries, "issue": a.issue, "history": a.opts.History, "smart": a.opts.Smart, "probeAt": latest, "locked": a.locked || a.systemLocked, "points": len(a.traffic), "storageError": a.failed}
	case "storageDetails":
		if s.Owner == "" || q.Site != s.Site || q.Owner != s.Owner {
			return bad("scope")
		}
		// Walk pages only on an explicit request, never on the polling path.
		rows, err := a.db.QueryContext(ctx, "SELECT name,pgsize FROM dbstat WHERE aggregate=TRUE")
		if err != nil {
			return bad("storage")
		}
		defer rows.Close()
		sizes := map[string]int64{}
		for rows.Next() {
			var name string
			var bytes int64
			if rows.Scan(&name, &bytes) != nil {
				return bad("storage")
			}
			switch name {
			case "flow", "flow_time":
				sizes["flow"] += bytes
			case "event_metadata", "events_lookup":
				sizes["events"] += bytes
			case "stats", "events", "samples", "spans":
				sizes[name] += bytes
			default:
				sizes["other"] += bytes
			}
		}
		if rows.Err() != nil {
			return bad("storage")
		}
		return obj{"v": 1, "sizes": sizes}
	case "clearHistory":
		if s.Owner == "" || q.Owner != s.Owner || q.Site != s.Site {
			return bad("scope")
		}
		if a.db.clear() != nil {
			return bad("storage")
		}
		a.generation++
		if a.cancel != nil {
			a.cancel()
		}
		a.events = nil
		a.samples = map[string][]sample{}
		a.traffic = nil
		a.spans = nil
		a.board.Lines = nil
		a.changed()
		return obj{"v": 1, "ok": true}
	case "configure":
		if q.Policy == nil || !q.Policy.valid() {
			return bad("policy")
		}
		p := *q.Policy
		if p != a.opts {
			if a.db.set("policy", p) != nil {
				return bad("storage")
			}
			a.generation++
			if a.cancel != nil {
				a.cancel()
			}
			prior := a.opts
			a.opts = p
			if !p.AutoDNS {
				a.dns = nil
				a.checkDNS = false
			}
			if !p.History {
				a.spans = nil
				a.board.Lines = nil
				a.events = nil
			}
			if prior.AutoCheck != p.AutoCheck || prior.AutoDownload != p.AutoDownload {
				a.updates.configure(a)
			}
			a.changed()
			a.lastPrune = 0
			a.lastDNS = 0
		}
		if len(q.Rows) > 0 && p.History {
			if a.db.migrate(q.Rows, p.hours()) != nil {
				return bad("migration")
			}
		}
		return obj{"v": 1, "ok": true}
	case "wake":
		select {
		case a.wake <- struct{}{}:
		default:
		}
		return obj{"v": 1, "ok": true}
	case "cancel":
		a.updates.stop()
		return obj{"v": 1, "ok": true}
	case "snapshot", "context", "events", "recheck", "repair":
		if q.Op != "snapshot" && (s.Owner == "" || s.Site != q.Site || s.Owner != q.Owner) {
			return bad("scope")
		}
	default:
		return bad("operation")
	}
	if q.Op == "recheck" || q.Op == "repair" {
		return a.requestCheck(now, q.Op == "repair")
	}
	if q.Op == "events" {
		return obj{"v": 1, "events": a.db.events(hash(s.Scope)), "stats": a.db.report(hash(s.Scope), now)}
	}
	if q.Op == "context" {
		switch q.Minutes {
		case 0, 1, 5, 60, 360, 1440:
		default:
			return bad("range")
		}
		if len(q.Compare) > 3 {
			return bad("compare")
		}
		for _, id := range q.Compare {
			if len(id) > 128 {
				return bad("id")
			}
		}
		boardChanged := q.Minutes != a.board.Minutes || encode(q.Compare) != encode(a.board.Compare)
		a.board.Minutes = q.Minutes
		a.board.Compare = q.Compare
		if q.Pins != nil {
			if len(*q.Pins) > 1024 {
				return bad("size")
			}
			for _, id := range *q.Pins {
				if id == "" || len(id) > 128 {
					return bad("id")
				}
			}
			if encode(a.pins) != encode(*q.Pins) {
				if a.db.set("pins/"+hash(s.Scope), *q.Pins) != nil {
					return bad("storage")
				}
				a.pins = *q.Pins
			}
		}
		if q.Locked != nil {
			a.locked = *q.Locked
			if a.locked && a.cancel != nil {
				a.cancel()
			}
		}
		changed := boardChanged || a.focus.HistoryNode != q.HistoryNode || a.focus.Overview != q.Overview || a.focus.Manual != q.Manual || a.focus.Dashboard != q.Dashboard
		a.focus = focus{q.Detail, q.Overview, q.HistoryNode, q.Manual, q.Dashboard, q.Visible, now + 15000}
		if changed {
			select {
			case a.wake <- struct{}{}:
			default:
			}
		}
		return obj{"v": 1, "ok": true}
	}
	meta := obj{"agent": version, "owner": s.Owner, "site": s.Site, "sampleAt": a.at, "slow": a.slow, "cost": a.cost, "failed": a.failed, "dns": a.dns, "smart": a.opts.Smart, "traffic": a.traffic}
	if s.Live {
		list := []obj{}
		for id, points := range a.samples {
			list = append(list, obj{"id": id, "points": points, "quality": quality(points, now)})
		}
		watches := map[string]portWatch{}
		for id, w := range a.watches {
			if n := s.Nodes[id]; n != nil && n.ip() == w.IP {
				watches[id] = w
			}
		}
		meta["portWatches"] = watches
		meta["samples"] = list
		meta["lastPaths"] = a.routes
		if a.opts.History {
			meta["retention"] = a.opts.Retention
			if n := s.Nodes[a.focus.Overview]; n != nil {
				meta["past"] = a.db.summary(n.ID, s.key(n))
			}
			meta["stats"] = a.db.report(hash(s.Scope), now)
		}
	}
	a.insights(meta, now)
	meta["sequence"] = a.revision
	return obj{"v": 1, "status": s.Status, "prefs": s.Prefs, "meta": meta, "events": a.events, "pins": a.pins, "update": a.updates.info}
}
func (a *agent) serveConn(ctx context.Context, c net.Conn) {
	defer c.Close()
	c.SetDeadline(time.Now().Add(22 * time.Second))
	var q request
	d := json.NewDecoder(io.LimitReader(c, 1200000))
	d.DisallowUnknownFields()
	if d.Decode(&q) != nil {
		json.NewEncoder(c).Encode(bad("request"))
		return
	}
	json.NewEncoder(c).Encode(a.handle(ctx, q))
}
func serve(ctx context.Context, e engine, dir string, l net.Listener, nas bool) error {
	defer l.Close()
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	db, err := openStore(filepath.Join(dir, "history.db"))
	if err != nil {
		return err
	}
	defer db.Close()
	a := newAgent(e, db, dir)
	if nas {
		a.opts.AutoCheck = false
		a.opts.AutoDownload = false
		a.opts.Smart = os.Getenv("ISLET_MONITOR") == "1"
		a.opts.Targets = "all"
		a.opts.History = os.Getenv("ISLET_HISTORY") == "1"
	}
	instance.Store(a)
	defer instance.Store(nil)
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var wg sync.WaitGroup
	wg.Add(1)
	go func() { defer wg.Done(); a.loop(ctx) }()
	if !nas && e.siteFile != "" {
		wg.Add(1)
		go func() { defer wg.Done(); watchLock(ctx) }()
	}
	go func() { <-ctx.Done(); l.Close() }()
	slots := make(chan struct{}, 12)
	for {
		c, e := l.Accept()
		if e != nil {
			break
		}
		select {
		case slots <- struct{}{}:
			wg.Add(1)
			go func() { defer wg.Done(); defer func() { <-slots }(); a.serveConn(ctx, c) }()
		default:
			c.Close()
		}
	}
	cancel()
	wg.Wait()
	a.workers.Wait()
	return nil
}
func printStatus(endpoint string) error {
	c, err := connect(endpoint)
	if err != nil {
		return err
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(4 * time.Second))
	json.NewEncoder(c).Encode(request{V: 1, Op: "health"})
	data, err := bufio.NewReader(c).ReadString('\n')
	if err == nil {
		fmt.Print(data)
	}
	return err
}
func main() {
	if e := platform(); e != nil {
		fmt.Fprintln(os.Stderr, "Agent unavailable:", e)
		os.Exit(1)
	}
}
