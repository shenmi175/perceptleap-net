package main

import (
	"context"
	"strings"
	"testing"
	"time"
)

func dnsFixture(t *testing.T) *agent {
	a := fixture(t)
	a.engine.siteFile = "site.json"
	a.s = snap("owner")
	a.s.Prefs.CorpDNS = true
	a.s.Status.Health = []string{"open /etc/resolv.conf: no such file or directory"}
	a.opts.AutoDNS = true
	a.track(1000)
	return a
}
func TestHealthBackoff(t *testing.T) {
	a := dnsFixture(t)
	if a.diagnosis(1000)["phase"] != "checking" || a.plan(8999) != "" {
		t.Fatal("debounce")
	}
	for _, step := range []struct {
		now  int64
		want string
	}{{9000, "refresh"}, {10000, ""}, {24000, "refresh"}, {54000, "restart"}, {114000, "refresh"}} {
		a.track(step.now)
		if got := a.plan(step.now); got != step.want {
			t.Fatalf("%d got %s", step.now, got)
		}
	}
	b := newAgent(engine{}, a.db, a.dir)
	if b.restartAfter != 54000+1800000 {
		t.Fatal("restart budget lost")
	}
	a.s.Status.Health = nil
	a.track(115000)
	if !a.announced {
		t.Fatal("silenced before DNS retest")
	}
	a.dns = obj{"time": int64(116000), "code": "ok"}
	a.track(116000)
	if a.issue.Code != "" || !strings.Contains(a.events[0].Label, "已恢复") {
		t.Fatal("verified recovery not recorded")
	}
}
func TestHealthGuards(t *testing.T) {
	a := dnsFixture(t)
	a.track(9000)
	a.opts.AutoRecover = false
	if a.plan(9000) != "" {
		t.Fatal("disabled")
	}
	r := request{V: 1, Op: "repair", Owner: "wrong", Site: "test"}
	if a.handle(context.Background(), r)["error"] != "scope" {
		t.Fatal("scope")
	}
	r.Owner = "owner"
	if a.handle(context.Background(), r)["ok"] != true || a.plan(9000) != "refresh" {
		t.Fatal("manual")
	}
	if a.handle(context.Background(), r)["cooldown"] != true {
		t.Fatal("manual rate")
	}
	a.opts.AutoRecover = true
	a.locked = true
	if a.plan(200000) != "" {
		t.Fatal("locked")
	}
	a.locked = false
	a.s.Prefs.WantRunning = false
	if a.plan(200000) != "" {
		t.Fatal("user disconnected")
	}
	a.s.Prefs.WantRunning = true
	a.s.Status.Health = []string{"DNS servers unreachable"}
	if configFailure(a.s.Status) {
		t.Fatal("upstream failure must not restart service")
	}
	a.dns = obj{"code": "conflict"}
	a.track(210000)
	if a.plan(210000) != "" || a.issue.Code != "conflict" {
		t.Fatal("do not rewrite conflict")
	}
	a.observe(snap("another"), 220000)
	if a.issue.Code != "" || a.checkDNS || a.requested != "" {
		t.Fatal("identity changed")
	}
}
func TestWarningTypes(t *testing.T) {
	s := snap("1")
	for text, code := range map[string]string{"DERP offline": "relay", "firewall disabled": "firewall", "route missing": "route", "new warning": "engine", "DNS failed": "dns"} {
		s.Status.Health = []string{text}
		if classify(s, nil, 1000) != code {
			t.Fatal(text)
		}
	}
	s.Live = false
	s.Status.Health = []string{"network is down"}
	if classify(s, nil, 1000) != "offline" {
		t.Fatal("offline")
	}
	exp := time.UnixMilli(500)
	s.Status.Self.KeyExpiry = &exp
	if classify(s, nil, 1000) != "expired" {
		t.Fatal("expired")
	}
}
func TestTransientAndRestartVerification(t *testing.T) {
	a := dnsFixture(t)
	a.s.Status.Health = nil
	a.track(5000)
	if len(a.events) > 0 || a.issue.Code != "" {
		t.Fatal("transient")
	}
	a.pendingScope = a.s.Scope
	a.pendingUntil = 96000
	a.pendingCheck = true
	a.track(7000)
	if !a.checkDNS || len(a.events) > 0 {
		t.Fatal("must wait for lookup")
	}
	a.checkDNS = false
	a.dns = obj{"time": int64(8000), "code": "ok"}
	a.track(8000)
	if a.pendingScope != "" || !strings.Contains(a.events[0].Label, "验证通过") {
		t.Fatal("verified")
	}
}

func TestPublishedFamilies(t *testing.T) {
	ips := []string{"100.64.0.7", "fd7a:115c:a1e0::7"}
	for _, tc := range []struct {
		actual, published []string
		want              string
	}{
		{ips[:1], ips[:1], "ipv4"}, {ips[1:], ips[1:], "ipv6"}, {ips[:1], ips, "partial"}, {ips, ips, "ok"},
		{[]string{"127.0.0.1"}, ips, "conflict"}, {ips[:1], nil, "partial"},
	} {
		got := dnsMatch(ips, tc.actual, func() ([]string, error) { return tc.published, nil })
		if got != tc.want {
			t.Fatalf("got %s want %s", got, tc.want)
		}
	}
}
