package main

import (
	"strings"
	"testing"
)

func TestIdlePaths(t *testing.T) {
	a := fixture(t)
	now := int64(1800000000000)
	step := func(owner, path string) {
		s := snap(owner)
		n := s.Nodes["2"]
		switch path {
		case "direct":
			n.CurAddr = "example"
			n.Active = true
		case "relay":
			n.Active = true
			n.Relay = "test"
		case "offline":
			n.Online = false
		case "changed":
			n.TailscaleIPs = []string{"100.64.0.3"}
		case "idle":
			n.Relay = "test"
		}
		a.observe(s, now)
		now += 4000
	}
	step("one", "direct")
	for i := 0; i < 12; i++ {
		step("one", "idle")
		if a.routes["2"].Path != "direct" {
			t.Fatal("lost route")
		}
		step("one", "direct")
	}
	if len(a.events) != 1 || len(a.db.events(hash(a.s.Scope))) != 1 {
		t.Fatal(a.events)
	}
	step("one", "idle")
	step("one", "relay")
	if len(a.events) != 2 || !strings.HasSuffix(a.events[0].Label, "直连 → 中继") {
		t.Fatal(a.events)
	}
	step("one", "idle")
	step("one", "relay")
	step("one", "direct")
	if len(a.events) != 3 || !strings.HasSuffix(a.events[0].Label, "中继 → 直连") {
		t.Fatal(a.events)
	}
	for _, path := range []string{"offline", "changed"} {
		step("one", path)
		if len(a.routes) != 0 {
			t.Fatal("peer evidence survived", path)
		}
		step("one", "direct")
	}
	step("other", "idle")
	if len(a.routes) != 0 {
		t.Fatal("identity changed")
	}
}
func TestProbeConfirmation(t *testing.T) {
	a := fixture(t)
	s := snap("1")
	now := int64(1800000000000)
	a.observe(s, now)
	r := sample{Time: now, Sent: 3, IP: s.Nodes["2"].ip()}
	a.last["2"] = now
	a.saveProbe("2", r)
	if a.health(now) != "connected" || a.next(now+14000) != nil || a.next(now+15000) == nil || len(a.events) != 1 {
		t.Fatal("first miss", a.events)
	}
	a.locked = true
	if a.next(now+15000) != nil {
		t.Fatal("locked retry")
	}
	a.locked = false
	r.Time += 16000
	a.saveProbe("2", r)
	if a.health(r.Time) != "degraded" || len(a.events) != 2 || a.next(r.Time+15000) != nil {
		t.Fatal("confirmation", a.events)
	}
	r.Time += 16000
	a.saveProbe("2", r)
	if len(a.events) != 2 {
		t.Fatal("duplicate", a.events)
	}
	r.Time += 16000
	ms := 2.
	r.MS = &ms
	r.Received = 3
	a.saveProbe("2", r)
	if a.health(r.Time) != "connected" || len(a.events) != 3 {
		t.Fatal("recovery", a.events)
	}
}
