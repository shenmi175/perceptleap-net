package main

import (
	"context"
	"testing"
)

func TestBoardRatesRetentionScope(t *testing.T) {
	a := fixture(t)
	now := int64(1800000000000)
	for i := 0; i <= 18; i++ {
		s := snap("one")
		s.Nodes["2"].RxBytes = int64(i) * 8000
		s.Nodes["2"].TxBytes = int64(i) * 4000
		a.observe(s, now+int64(i)*4000)
	}
	now += 72000
	a.focus = focus{Visible: true, Dashboard: true, Until: now + 15000}
	a.board.Minutes = 60
	a.board.Compare = []string{"2"}
	meta := obj{}
	a.dashboard(meta, now)
	lines := meta["board"].(obj)["lines"].(obj)
	for _, id := range []string{"", "2"} {
		dots := lines[id].(obj)["dots"].([]dot)
		if len(dots) < 2 || dots[0].D != 2000 || dots[0].U != 1000 {
			t.Fatalf("bad rates: %+v", dots)
		}
	}
	var count int
	check := func(p int, want int) {
		t.Helper()
		if e := a.db.QueryRow("SELECT COUNT(*) FROM flow WHERE p=?", p).Scan(&count); e != nil || count != want {
			t.Fatalf("%d rows=%d want %d %v", p, count, want, e)
		}
	}
	check(30000, 4)
	check(300000, 2)
	a.db.prune(now+7*3600000, 24)
	check(30000, 0)
	check(300000, 2)
	s := snap("other")
	a.observe(s, now+4000)
	if len(a.board.Lines["2"].Live) != 1 || a.board.Lines["2"].Live[0].D >= 0 {
		t.Fatal("cross-account leak")
	}
	a.db.clear()
	check(300000, 0)
}
func TestBoardDistribution(t *testing.T) {
	v := []float64{10, 14, 120}
	r := distribution(map[string][]sample{"a": {{Time: 1, Sent: 3, Received: 3, MS: &v[0]}, {Time: 2, Sent: 3, Received: 2, MS: &v[1]}}, "b": {{Time: 2, Sent: 3, Received: 3, MS: &v[2]}}}, 3)
	if r["jitter"] != 4. || r["p95"] != 120. || r["median"] != 14. || r["count"] != 2 || r["sent"] != 9 {
		t.Fatal(r)
	}
	if _, ok := distribution(nil, 2)["loss"]; ok {
		t.Fatal("missing shown as zero loss")
	}
}
func TestBoardContext(t *testing.T) {
	a := fixture(t)
	a.observe(snap("1"), 1800000000000)
	q := request{V: 1, Site: "test", Owner: "1", Op: "context", Minutes: 60, Compare: []string{"2", "3", "4", "5"}}
	if a.handle(context.Background(), q)["error"] != "compare" {
		t.Fatal("compare")
	}
	q.Compare = nil
	q.Minutes = 123
	if a.handle(context.Background(), q)["error"] != "range" {
		t.Fatal("range")
	}
}
