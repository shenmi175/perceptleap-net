package main

import (
	"context"
	"encoding/json"
	"os"

	"os/signal"
	"path/filepath"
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
