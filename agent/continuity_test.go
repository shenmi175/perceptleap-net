package main

import (
	"context"
	"testing"
	"time"
)

func privateState(received int64, live bool) snapshot {
	s := snap("1")
	s.Live = live
	s.Status.Self.Online = live
	s.Status.Self.TailscaleIPs = []string{"100.64.0.1"}
	s.Nodes["2"].RxBytes = received
	return s
}

func TestControlOutagePreservesTrafficNotAuthority(t *testing.T) {
	a := fixture(t)
	a.opts.Smart = true
	a.opts.Targets = "all"
	a.opts.Interval = "60"
	a.observe(privateState(10, true), 100000)
	for i := int64(1); i <= 5; i++ {
		s := privateState(10+4000*i, false)
		now := 100000 + i*4000
		if i == 4 {
			a.systemLocked = true
		}
		a.observe(s, now)
		a.track(now)
		if a.next(now) != nil || a.plan(now) != "" {
			t.Fatal("must not start active tests or rebind during working transfer")
		}
		if _, _, ok := endpoints(s, "2"); ok {
			t.Fatal("stale map accepted for benchmark")
		}
		h := a.handle(context.Background(), request{V: 1, Op: "health"})
		status := a.continuityStatus(now)
		if h["live"] != false || status["receiving"] != true || status["syncedAt"] != int64(100000) {
			t.Fatal(h)
		}
	}
	if a.issue.Code != "control" || a.issue.Action != "preserve" || a.issue.Attempts != 0 {
		t.Fatal(a.issue)
	}
	if len(a.traffic) != 6 || *a.traffic[5].Down != 1000 || a.rates["2"]["down"] != float64(1000) {
		t.Fatal(a.traffic)
	}
	a.systemLocked = false
	a.observe(privateState(20010, false), 142000)
	if a.continuity.recent(142000) || a.plan(142000) != "" {
		t.Fatal("old data reported as current or forced repair")
	}
	a.observe(privateState(20010, true), 146000)
	a.track(146000)
	if a.issue.Code != "" || a.next(146000) == nil {
		t.Fatal("control did not recover")
	}
}
func TestOnlyMatchedInboundCountersAreEvidence(t *testing.T) {
	for _, change := range []func(*snapshot){
		func(s *snapshot) { s.Status.Self.TailscaleIPs = []string{"100.64.0.9"} },
		func(s *snapshot) { s.Nodes["2"].TailscaleIPs = []string{"100.64.0.4"} },
		func(s *snapshot) { s.Nodes["2"].InNetworkMap = false },
		func(s *snapshot) { s.Nodes["2"].UserID = 222 },
		func(s *snapshot) { s.Nodes["2"].RxBytes = 9 },
		func(s *snapshot) { s.Nodes["2"].TxBytes = 50; s.Nodes["2"].RxBytes = 10 },
		func(s *snapshot) { s.Scope = "other" },
		func(s *snapshot) { s.Prefs.WantRunning = false },
		func(s *snapshot) { s.Prefs.LoggedOut = true },
		func(s *snapshot) { exp := time.UnixMilli(10); s.Nodes["2"].KeyExpiry = &exp },
		func(s *snapshot) { exp := time.UnixMilli(10); s.Status.Self.KeyExpiry = &exp },
	} {
		s := privateState(11, false)
		change(&s)
		var c continuity
		c.update(privateState(10, true), s, 10000, 14000)
		if c.recent(14000) {
			t.Fatal("invalid flow accepted")
		}
	}
}
func TestRecoveryWithoutForegroundNeverOverridesStop(t *testing.T) {
	a := fixture(t)
	a.systemLocked = true
	a.observe(privateState(0, false), 100000)
	a.linkCheck = 103000
	if !a.linkDue(104000) || a.linkDue(104000) {
		t.Fatal("single trusted socket refresh expected after switch")
	}
	if a.next(104000) != nil {
		t.Fatal("locked active test")
	}
	a.noUplink = true
	a.linkCheck = 104000
	if a.linkDue(104000) {
		t.Fatal("no uplink")
	}
	a.noUplink = false
	a.opts.AutoRecover = false
	a.linkCheck = 104000
	if a.linkDue(104000) {
		t.Fatal("disabled")
	}
	a.opts.AutoRecover = true
	a.linkCheck = 104000
	s := privateState(123, false)
	s.Prefs.WantRunning = false
	a.observe(s, 105000)
	if len(a.traffic) != 0 || a.linkDue(106000) || a.continuity.recent(106000) {
		t.Fatal("explicit stop")
	}
}
