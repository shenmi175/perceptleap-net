package main

import (
	"database/sql"
	"math"
	"sort"
)

// Current observations stay in RAM. Persist only duration-weighted buckets.
type trace struct {
	Key    string
	Live   []dot
	Bucket bucket
}
type dot struct {
	T    int64
	D, U float64
	On   int
}
type bucket struct {
	t, elapsed int64
	d, u       float64
	on         int
}
type dashboard struct {
	Lines   map[string]*trace
	Compare []string
	Minutes int64
}

func (a *agent) capture(now, elapsed int64, total point) {
	if a.board.Lines == nil {
		a.board.Lines = map[string]*trace{}
	}
	for id := range a.board.Lines {
		if id != "" && a.s.Nodes[id] == nil {
			delete(a.board.Lines, id)
		}
	}
	online := 0
	for _, n := range a.s.Nodes {
		if n.Online {
			online++
		}
	}
	var tx *sql.Tx
	defer func() {
		if tx != nil {
			a.check(tx.Commit())
		}
	}()
	add := func(id, key string, d, u float64, on int) {
		l := a.board.Lines[id]
		if l == nil || l.Key != key {
			l = &trace{Key: key}
			a.board.Lines[id] = l
		}
		if len(l.Live) > 0 && now < l.Live[len(l.Live)-1].T {
			l.Live = nil
			l.Bucket = bucket{}
		}
		l.Live = append(l.Live, dot{now, d, u, on})
		for len(l.Live) > 230 || now-l.Live[0].T > 900000 {
			l.Live = l.Live[1:]
		}
		if !a.opts.History {
			return
		}
		t := now / 30000 * 30000
		b := &l.Bucket
		if t != b.t {
			if b.elapsed > 0 {
				if tx == nil {
					var err error
					tx, err = a.db.Begin()
					if err != nil {
						a.check(err)
						return
					}
				}
				for _, p := range []int64{30000, 300000} {
					_, err := tx.Exec(`INSERT INTO flow VALUES(?,?,?,?,?,?,?) ON CONFLICT(k,p,t) DO UPDATE SET
      d=d+excluded.d,u=u+excluded.u,ms=ms+excluded.ms,n=excluded.n`, key, p, b.t/p*p, b.d, b.u, b.elapsed, b.on)
					a.check(err)
				}
			}
			*b = bucket{t: t}
		}
		if d >= 0 && elapsed > 0 && elapsed <= 12000 {
			b.elapsed += elapsed
			b.d += d * float64(elapsed)
			b.u += u * float64(elapsed)
			b.on = on
		}
	}
	d, u := -1., -1.
	if total.Down != nil {
		d, u = *total.Down, *total.Up
	}
	add("", hash(a.s.Scope), d, u, online)
	for id, n := range a.s.Nodes {
		d, u = -1., -1.
		if r := a.rates[id]; r != nil {
			d, u = r["down"].(float64), r["up"].(float64)
		}
		on := 0
		if n.Online {
			on = 1
		}
		add(id, a.s.key(n), d, u, on)
	}
}
func distribution(groups map[string][]sample, now int64) obj {
	var values []float64
	var jitter float64
	var count, pairs, sent, received int
	for _, rows := range groups {
		var prev *float64
		seen := false
		for _, s := range rows {
			if s.Time > now || now-s.Time > 300000 || s.Sent == 0 {
				continue
			}
			seen = true
			sent += s.Sent
			received += s.Received
			if s.MS != nil {
				values = append(values, *s.MS)
				if prev != nil {
					jitter += math.Abs(*s.MS - *prev)
					pairs++
				}
			}
			prev = s.MS
		}
		if seen {
			count++
		}
	}
	out := obj{"count": count, "sent": sent}
	if sent > 0 {
		out["loss"] = 100 * float64(sent-received) / float64(sent)
	}
	if pairs > 0 {
		out["jitter"] = jitter / float64(pairs)
	}
	if n := len(values); n > 0 {
		sort.Float64s(values)
		out["median"] = (values[(n-1)/2] + values[n/2]) / 2
		out["p95"] = values[(95*n-1)/100]
	}
	return out
}
func (a *agent) dashboard(meta obj, now int64) {
	if !a.s.Live || !a.focus.Visible || !a.focus.Dashboard || a.focus.Until <= now {
		return
	}
	minutes := a.board.Minutes
	if minutes == 0 {
		minutes = 5
	}
	start := now - minutes*60000
	traces := obj{}
	wanted := map[string]bool{"": true}
	for _, id := range a.board.Compare {
		wanted[id] = true
	}
	labels := map[string]string{}
	// Only join historical measurements belonging to currently visible identities.
	scope := map[string]string{}
	for id, l := range a.board.Lines {
		if id != "" {
			scope[l.Key] = id
		}
	}
	byID := map[string][]sample{}
	if minutes > 5 && a.opts.History {
		rows, e := a.db.Query("SELECT k,t,ms,rx FROM samples WHERE t>=? ORDER BY t LIMIT 4096", start)
		if e == nil {
			for rows.Next() {
				var k string
				r := sample{Sent: 3}
				if rows.Scan(&k, &r.Time, &r.MS, &r.Received) == nil && scope[k] != "" {
					id := scope[k]
					byID[id] = append(byID[id], r)
				}
			}
			rows.Close()
		}
	} else {
		byID = a.samples
	}
	bins := map[int64][]sample{}
	period := int64(10000)
	if minutes > 5 {
		period = 30000
	}
	if minutes > 360 {
		period = 300000
	}
	for _, rows := range byID {
		for _, r := range rows {
			if r.Time >= start && r.Time <= now {
				t := r.Time / period * period
				bins[t] = append(bins[t], r)
			}
		}
	}
	var overall []sample
	for _, rows := range bins {
		var r sample
		var values []float64
		for _, s := range rows {
			r.Time = max(r.Time, s.Time)
			r.Sent += s.Sent
			r.Received += s.Received
			if s.MS != nil {
				values = append(values, *s.MS)
			}
		}
		if n := len(values); n > 0 {
			sort.Float64s(values)
			m := (values[(n-1)/2] + values[n/2]) / 2
			r.MS = &m
		}
		overall = append(overall, r)
	}
	sort.Slice(overall, func(i, j int) bool { return overall[i].Time < overall[j].Time })
	for id, l := range a.board.Lines {
		if id != "" {
			labels[short(id)] = id
		}
		if !wanted[id] && len(traces) >= 256 {
			continue
		}
		var dots []dot
		if wanted[id] && minutes > 15 && a.opts.History {
			p := int64(30000)
			if minutes > 360 {
				p = 300000
			}
			rows, e := a.db.Query("SELECT t,d/ms,u/ms,n FROM flow WHERE k=? AND p=? AND t>=? ORDER BY t", l.Key, p, start)
			if e == nil {
				for rows.Next() {
					var r dot
					if rows.Scan(&r.T, &r.D, &r.U, &r.On) == nil {
						dots = append(dots, r)
					}
				}
				rows.Close()
			}
		}
		live := l.Live
		if !wanted[id] && len(live) > 75 {
			live = live[len(live)-75:]
		}
		for _, r := range live {
			if r.T >= start && (len(dots) == 0 || r.T > dots[len(dots)-1].T) {
				dots = append(dots, r)
			}
		}
		var probes []sample
		if id == "" {
			probes = overall
		} else if wanted[id] {
			probes = byID[id]
		}
		traces[id] = obj{"dots": dots, "probes": probes, "quality": distribution(map[string][]sample{id: a.samples[id]}, now)}
	}
	meta["board"] = obj{"minutes": minutes, "lines": traces, "labels": labels, "quality": distribution(a.samples, now)}
}
