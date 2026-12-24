package main

import (
	"context"
	"net"
	"os"
	"testing"
	"time"
)

func TestCheckScope(t *testing.T) {
	a := fixture(t)
	s := snap("1")
	s.Status.Self.TailscaleIPs = []string{"100.64.0.1"}
	now := time.Now().UnixMilli()
	a.observe(s, now)
	q := request{V: 1, Op: "watchPort", Node: "2", IP: "100.64.0.2", Site: s.Site, Owner: "1", Port: 443}
	if a.watch(q)["ok"] != true {
		t.Fatal("watch")
	}
	q.IP = "100.64.0.3"
	if a.watch(q)["error"] == nil || a.benchmark(context.Background(), q)["error"] == nil {
		t.Fatal("address changed")
	}
	a.clearForTestScope(t, s, now)
	a.opts.AutoRecover = true
	a.linkCheck = now
	if !a.linkDue(now) || a.linkDue(now) {
		t.Fatal("one rebind")
	}
	a.linkCheck = now
	a.s.Prefs.WantRunning = false
	if a.linkDue(now) {
		t.Fatal("intentional stop")
	}
}
func (a *agent) clearForTestScope(t *testing.T, s snapshot, now int64) {
	a.observe(snap("9"), now)
	if len(a.watches) > 0 {
		t.Fatal("leaked across identities")
	}
	a.observe(s, now)
	if a.watches["2"].Port != 443 {
		t.Fatal("lost subscription")
	}
}

func TestLabTransport(t *testing.T) {
	target := os.Getenv("ISLET_LAB_SERVER")
	if target == "" {
		t.Skip("native lab only")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	dial := func(proto string) net.Conn {
		c, err := dialMesh(ctx, proto, "100.64.0.1", target, benchPort)
		if err != nil {
			t.Fatal(err)
		}
		c.SetDeadline(time.Now().Add(14 * time.Second))
		t.Cleanup(func() { c.Close() })
		return c
	}
	up, down, err := streamTest(dial("tcp4"))
	if err != nil || up <= 0 || down <= 0 {
		t.Fatal(up, down, err)
	}
	if n := packetTest(ctx, dial("udp4")); n != 1280 {
		t.Fatal(n)
	}
	t.Log("verified two directions and 1280-byte IPv4")
}
