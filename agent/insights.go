package main

import (
	"context"
	"time"
)

// One-shot notifications carry only a revision. Readers re-check identity on the snapshot.
func (a *agent) changed() {
	a.revision++
	if a.changes != nil {
		close(a.changes)
	}
	a.changes = make(chan struct{})
}
func (a *agent) wait(ctx context.Context, after uint64) obj {
	a.Lock()
	if a.changes == nil {
		a.changes = make(chan struct{})
	}
	ch, rev := a.changes, a.revision
	a.Unlock()
	if rev == after {
		select {
		case <-ctx.Done():
		case <-ch:
		case <-time.After(12 * time.Second):
		}
	}
	a.Lock()
	defer a.Unlock()
	return obj{"v": 1, "revision": a.revision}
}
func (a *agent) manual(now int64) bool {
	f := a.focus
	return f.Manual && f.Visible && f.Until > now && f.Overview != ""
}
func quality(rows []sample, now int64) obj {
	var sent, rx int
	var sum, peak float64
	var last int64
	for _, r := range rows {
		if now-r.Time > 300000 || r.Time > now {
			continue
		}
		sent += r.Sent
		rx += r.Received
		last = r.Time
		if r.MS != nil {
			sum += *r.MS * float64(r.Received)
			peak = max(peak, *r.MS)
		}
	}
	result := obj{"sent": sent, "received": rx, "time": last, "state": "unknown"}
	if sent == 0 {
		return result
	}
	result["loss"] = 100 * float64(sent-rx) / float64(sent)
	result["state"] = "ok"
	if rx > 0 {
		result["ms"] = sum / float64(rx)
		result["peak"] = peak
	}
	if misses := failures(rows, now); misses >= 2 {
		result["state"] = "unanswered"
	} else if misses == 1 {
		result["state"] = "unconfirmed"
	} else if sent >= 6 && (sent-rx)*10 >= sent && len(rows) >= 2 && rows[len(rows)-1].Received < rows[len(rows)-1].Sent && rows[len(rows)-2].Received < rows[len(rows)-2].Sent {
		result["state"] = "loss"
	} else if sent >= 6 && sum > 200*float64(rx) {
		result["state"] = "slow"
	}
	return result
}
func (a *agent) health(now int64) string {
	s := a.s
	if s.Status.Self == nil {
		return "unknown"
	}
	if x := s.Status.Self.KeyExpiry; x != nil && !x.IsZero() && x.UnixMilli() <= now {
		return "expired"
	}
	if !s.Prefs.WantRunning || s.Status.BackendState == "Stopped" {
		return "stopped"
	}
	if !s.Live {
		return "recovering"
	}
	if d, ok := a.dns.(map[string]any); ok && d["code"] != "disabled" && !matched(d["code"]) {
		return "dns"
	}
	if len(s.Status.Health) > 0 {
		return "warning"
	}
	for _, r := range a.samples {
		q := quality(r, now)
		if q["sent"].(int) >= 6 && q["state"] != "ok" && q["state"] != "unconfirmed" {
			return "degraded"
		}
	}
	return "connected"
}

// Record only observed windows. Never bridge a pause, service restart or missing peer.
type span struct {
	Start, End int64
	Online     bool
}

func (a *agent) occupancy(s snapshot, now int64) {
	if !a.opts.History || !s.Live {
		a.spans = nil
		return
	}
	next := map[string]span{}
	for _, n := range s.Nodes {
		k := s.key(n)
		x, ok := a.spans[k]
		if !ok || x.Online != n.Online || now-x.End > 12000 || now < x.End {
			x = span{now, now, n.Online}
		}
		prev := x.End
		x.End = now
		next[k] = x
		if now == x.Start || prev/60000 != now/60000 {
			_, err := a.db.Exec("INSERT OR REPLACE INTO spans VALUES(?,?,?,?)", k, x.Start, x.End, x.Online)
			a.check(err)
		}
	}
	for k, x := range a.spans {
		if next[k].Start != x.Start {
			_, err := a.db.Exec("UPDATE spans SET finish=? WHERE k=? AND start=?", x.End, k, x.Start)
			a.check(err)
		}
	}
	a.spans = next
}
func (a *agent) timeline(n *node, now int64) obj {
	key := a.s.key(n)
	start := now - day
	var intervals []span
	rows, e := a.db.Query("SELECT start,finish,online FROM spans WHERE k=? AND finish>? ORDER BY start DESC LIMIT 512", key, start)
	if e == nil {
		defer rows.Close()
		for rows.Next() {
			var x span
			if rows.Scan(&x.Start, &x.End, &x.Online) == nil {
				if y, ok := a.spans[key]; ok && x.Start == y.Start {
					x = y
				}
				x.Start = max(start, x.Start)
				intervals = append(intervals, x)
			}
		}
		rows.Close()
	}
	var seen, online int64
	for _, x := range intervals {
		d := max(int64(0), x.End-x.Start)
		seen += d
		if x.Online {
			online += d
		}
	}
	return obj{"intervals": intervals, "observed": seen, "online": online, "start": start, "end": now}
}
func (d store) trends(scope, key string, now int64, hours int) obj {
	traffic := [][]int64{}
	rows, e := d.Query("SELECT t/3600000*3600000,sum(down),sum(up) FROM stats WHERE scope=? AND period=60000 AND t>? GROUP BY 1 ORDER BY 1", scope, now-day)
	if e == nil {
		for rows.Next() {
			var t, r, w int64
			if rows.Scan(&t, &r, &w) == nil {
				traffic = append(traffic, []int64{t, r, w})
			}
		}
		rows.Close()
	}
	quality := []sample{}
	bucket := int64(hours) * 60000
	if key != "" {
		rows, e = d.Query("SELECT t/?*?,sum(ms*rx)/max(1.0,sum(rx)),sum(rx),count(*)*3 FROM samples WHERE k=? AND t>? GROUP BY 1 ORDER BY 1", bucket, bucket, key, now-int64(hours)*3600000)
		if e == nil {
			for rows.Next() {
				var r sample
				if rows.Scan(&r.Time, &r.MS, &r.Received, &r.Sent) == nil {
					quality = append(quality, r)
				}
			}
			rows.Close()
		}
	}
	return obj{"traffic": traffic, "quality": quality, "since": now - int64(hours)*3600000}
}
func (a *agent) insights(meta obj, now int64) {
	var pages, free int
	if a.db.QueryRow("SELECT page_count,freelist_count FROM pragma_page_count,pragma_freelist_count").Scan(&pages, &free) == nil {
		meta["storage"] = obj{"used": (pages - free) * 4096, "allocated": pages * 4096, "limit": 64 << 20}
	}
	meta["policy"] = a.opts
	meta["battery"] = a.battery
	meta["live"] = a.s.Live
	if a.opts.AutoDNS && a.s.Live && a.s.Prefs.CorpDNS && a.lastDNS > 0 {
		meta["nextDNS"] = a.lastDNS + a.dnsInterval(a.s)
	}
	meta["resolving"] = a.resolving
	meta["target"] = a.focus.Overview
	meta["rates"] = a.rates
	a.dashboard(meta, now)
	meta["health"] = a.health(now)
	meta["diagnosis"] = a.diagnosis(now)
	meta["manual"] = a.manual(now)
	meta["paused"] = a.locked || a.systemLocked
	meta["service"] = obj{"started": a.started, "bytes": pages * 4096, "recoveries": a.recoveries, "sample": a.at, "lastRecovery": a.lastRecovery}
	if a.opts.History && a.s.Live && a.focus.Visible && a.focus.Until > now {
		key := ""
		if n := a.s.Nodes[a.focus.Overview]; n != nil {
			key = a.s.key(n)
		}
		if n := a.s.Nodes[a.focus.HistoryNode]; n != nil {
			meta["historyTarget"] = n.ID
			meta["availability"] = a.timeline(n, now)
		}
		if a.focus.Overview != "" || a.focus.Dashboard {
			meta["trends"] = a.db.trends(hash(a.s.Scope), key, now, a.opts.hours())
		}
	}
}
