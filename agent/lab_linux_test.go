package main

import (
	"context"
	"encoding/json"
	"os"

	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"testing"
	"time"
)

func TestLab(t *testing.T) {
	dir := os.Getenv("ISLET_LAB")
	if dir == "" {
		t.Skip()
	}
	e := engine{server: "https://net.example.com", cli: filepath.Join(dir, "cli")}
	e.fetch = func(ctx context.Context, name string, dest any) error {
		data, err := os.ReadFile(filepath.Join(dir, name+".json"))
		if err != nil {
			return err
		}
		return json.Unmarshal(data, dest)
	}
	l, err := unixListener(filepath.Join(dir, "test-agent.sock"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM)
	defer cancel()
	if err = serve(ctx, e, dir, l, false); err != nil {
		t.Fatal(err)
	}
}
func TestLinuxInstalled(t *testing.T) {
	if os.Getenv("ISLET_READ_LIVE") != "yes" {
		t.Skip()
	}
	e := engine{siteFile: "/etc/perceptleap-net/site.json", fetch: localAPI("/run/perceptleap-net/engine.sock")}
	s, err := e.read(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if s.Owner == "" || !s.Live {
		t.Fatal("not live")
	}
	t.Log("Live read only", len(s.Nodes))
}

func TestRecoveryRechecksIntent(t *testing.T) {
	a := fixture(t)
	cli := filepath.Join(t.TempDir(), "cli")
	if err := os.WriteFile(cli, []byte("#!/bin/sh\ntest \"$1 $2\" = \"debug rebind\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	want := true
	a.engine = engine{cli: cli, server: "https://demo.test", fetch: func(ctx context.Context, name string, dest any) error {
		if name == "prefs" {
			return json.Unmarshal([]byte(encode(prefs{ControlURL: "https://demo.test", WantRunning: want})), dest)
		}
		return json.Unmarshal([]byte(`{"BackendState":"Running","Self":{"ID":"1","Online":false}}`), dest)
	}}
	ctx := context.Background()
	s, err := a.engine.read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	a.observe(s, 1000)
	check := func(t int64) { a.s = s; a.track(t); a.repair(ctx, s, t) }
	check(1000)
	check(8999)
	if a.issue.Next != 0 {
		t.Fatal("before grace")
	}
	check(9000)
	if a.issue.Next != 24000 || a.events[0].Label != "已请求重新绑定网络接口" {
		t.Fatal("first retry")
	}
	count := len(a.events)
	check(23999)
	if count != len(a.events) {
		t.Fatal("too soon")
	}
	want = false
	check(24000)
	if len(a.events) != count || a.issue.Next != 54000 {
		t.Fatal("ignored stop or backoff")
	}
	s.Prefs.WantRunning = false
	check(24001)
	if a.issue.Next != 0 || a.issue.Attempts != 0 {
		t.Fatal("reset")
	}
}

func TestLiveResolver(t *testing.T) {
	if os.Getenv("ISLET_DNS_LIVE") != "yes" {
		t.Skip()
	}
	e := engine{siteFile: "/etc/perceptleap-net/site.json", fetch: localAPI("/run/perceptleap-net/engine.sock")}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	s, err := e.read(ctx)
	if err != nil || !s.Live {
		t.Fatal("network unavailable")
	}
	code := diagnose(ctx, s)
	t.Log(code)
	if !matched(code) {
		t.Fatal("DNS mismatch")
	}
}

// Requires explicit target identity and address. Uses a temporary store only.
func TestLiveTransport(t *testing.T) {
	id, ip := os.Getenv("ISLET_CHECK_NODE"), os.Getenv("ISLET_CHECK_IPV4")
	if id == "" || ip == "" {
		t.Skip()
	}
	ctx := context.Background()
	a := fixture(t)
	a.engine = engine{siteFile: "/etc/perceptleap-net/site.json", fetch: localAPI("/run/perceptleap-net/engine.sock")}
	s, err := a.engine.read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	a.observe(s, time.Now().UnixMilli())
	q := request{V: 1, Op: "benchmark", Owner: s.Owner, Site: s.Site, Node: id, IP: ip}
	if raw := os.Getenv("ISLET_CHECK_PORT"); raw != "" {
		port, err := strconv.Atoi(raw)
		if err != nil || port < 1 || port > 65535 {
			t.Fatal("port")
		}
		watch := q
		watch.Op = "watchPort"
		watch.Port = port
		if a.handle(ctx, watch)["ok"] != true {
			t.Fatal("watch rejected")
		}
		a.Lock()
		a.checkPorts(ctx, time.Now().UnixMilli())
		a.Unlock()
		a.workers.Wait()
		w := a.watches[id]
		t.Log("watched TCP", w.Port, w.Code, "DNS", w.DNS)
		if w.Code != "connected" {
			t.Fail()
		}
	}
	r := a.handle(ctx, q)
	t.Log(r)
	if r["code"] != "ok" || r["mtu"] != 1280 {
		t.Fail()
	}
}

func TestResumeRebind(t *testing.T) {
	a := fixture(t)
	dir := t.TempDir()
	cli := filepath.Join(dir, "cli")
	if err := os.WriteFile(cli, []byte("#!/bin/sh\ntest \"$1 $2\" = \"debug rebind\" || exit 1\ntouch \"$0.called\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	want := true
	a.engine = engine{cli: cli, server: "https://test.example", fetch: func(_ context.Context, k string, v any) error {
		if k == "prefs" {
			return json.Unmarshal([]byte(encode(prefs{WantRunning: want, ControlURL: "https://test.example"})), v)
		}
		return json.Unmarshal([]byte(`{"Self":{"ID":"1","Online":true},"BackendState":"Running"}`), v)
	}}
	ctx := context.Background()
	s, err := a.engine.read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	a.observe(s, 90000)
	a.linkCheck = 93000
	a.recoverLink(ctx, 92999)
	want = false
	a.recoverLink(ctx, 93000)
	if _, err := os.Stat(cli + ".called"); !os.IsNotExist(err) {
		t.Fatal("manual disconnect overridden")
	}
	want = true
	a.linkCheck = 160000
	a.recoverLink(ctx, 160000)
	if a.recoveries != 1 {
		t.Fatal("rebind failed")
	}
	a.linkCheck = 170000
	a.recoverLink(ctx, 170000)
	if a.recoveries != 1 {
		t.Fatal("missing cooldown")
	}
}

func TestGatewayChangeWithoutIPChange(t *testing.T) {
	a := "eth0 00000000 0101020A 0003 0 0 77 00000000 0 0 0"
	b := "eth0 00000000 0201020A 0003 0 0 77 00000000 0 0 0"
	local := "\nveth123 00000000 0401020A 0003 0 0 4 00000000 0 0 0\neth0 00111111 0101020A 0003 0 0 77 00FFFFFF 0 0 0"
	v6 := "00000000000000000000000000000000 00 00000000000000000000000000000000 00 fe800000000000000000000000000001 00000001 00000000 00000000 00000003 wlan0"
	f := func(v4, v6 string) string { return linkDigest(defaultGateways(v4, v6)) }
	if f(a, "") == f(b, "") || f(a, "") == f(a, v6) || f(a+local, v6) != f(a, v6) || linkDigest([]string{"a", "b"}) != linkDigest([]string{"b", "a"}) {
		t.Fatal("route signature")
	}
	for _, virtual := range []string{"docker0", "tailscale0", "islet0", "br-123", "veth999"} {
		if uplink(virtual) {
			t.Fatal(virtual)
		}
	}
}
