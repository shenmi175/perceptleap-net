package main

import (
	"context"
	"testing"
	"time"
)

func TestObservationGaps(t *testing.T) {
	a := fixture(t)
	now := time.Now().UnixMilli()
	s := snap("1")
	for _, offset := range []int64{0, 4000, 28000, 32000} {
		a.observe(s, now+offset)
	}
	off := snap("1")
	off.Nodes["2"].Online = false
	a.observe(off, now+36000)
	a.observe(off, now+40000)
	result := a.timeline(off.Nodes["2"], now+40000)
	if result["observed"] != int64(12000) || result["online"] != int64(8000) {
		t.Fatal(result)
	}
	if e := a.db.clear(); e != nil {
		t.Fatal(e)
	}
	if a.timeline(s.Nodes["2"], now+40000)["observed"] != int64(0) {
		t.Fatal("history retained")
	}
}
func TestDashboardLeaseAndHistory(t *testing.T) {
	a := fixture(t)
	now := time.Now().UnixMilli()
	s := snap("1")
	a.observe(s, now)
	a.focus = focus{Overview: "2", Manual: true, Visible: true, Until: now + 15000}
	if n := a.next(now); n == nil || n.ID != "2" {
		t.Fatal("manual while smart off")
	}
	a.last["2"] = now
	if a.next(now+9000) != nil || a.next(now+10000) == nil || a.next(now+15001) != nil {
		t.Fatal("interval/expiry")
	}
	ms := 12.0
	r := sample{MS: &ms, Sent: 3, Received: 2, Time: now}
	if err := a.db.add(s.key(s.Nodes["2"]), r, "relay"); err != nil {
		t.Fatal(err)
	}
	a.db.aggregate(hash(s.Scope), now, 44, 17, r)
	m := obj{}
	a.insights(m, now)
	history := m["trends"].(obj)
	if len(history["traffic"].([][]int64)) != 1 || len(history["quality"].([]sample)) != 1 {
		t.Fatal(history)
	}
	if a.health(now) != "connected" {
		t.Fatal("relay alone should not warn")
	}
	a.samples["2"] = []sample{r, r}
	if a.health(now) != "degraded" {
		t.Fatal("sustained loss")
	}
	if a.health(now+300001) != "connected" {
		t.Fatal("expired observations")
	}
}
func TestRevisionSignal(t *testing.T) {
	a := fixture(t)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	done := make(chan obj, 1)
	go func() { done <- a.handle(ctx, request{V: 1, Op: "wait"}) }()
	a.Lock()
	a.changed()
	a.Unlock()
	if (<-done)["revision"] != uint64(1) {
		t.Fatal("missed update")
	}
}
