package main

import (
	"context"
	"encoding/json"
	"net/url"

	"path/filepath"
	"strings"
	"testing"
	"time"
)

func fixture(t *testing.T) *agent {
	dir := t.TempDir()
	d, e := openStore(filepath.Join(dir, "test.db"))
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { d.Close() })
	a := newAgent(engine{}, d, dir)
	a.opts.History = true
	return a
}
func snap(id string) snapshot {
	n := &node{ID: "2", Online: true, InNetworkMap: true, TailscaleIPs: []string{"100.64.0.2"}}
	return snapshot{Site: "test", Owner: id, Scope: encode([]string{"test", id, "user"}), Live: true, Status: state{BackendState: "Running", Self: &node{ID: id, Online: true}}, Prefs: prefs{WantRunning: true}, Nodes: map[string]*node{"2": n}}
}
func TestPolicyScope(t *testing.T) {
	a := fixture(t)
	s := snap("1")
	now := time.Now().UnixMilli()
	a.observe(s, now)
	if a.next(now) != nil {
		t.Fatal("opt in")
	}
	a.opts.Smart = true
	if a.next(now) != nil {
		t.Fatal("unselected")
	}
	a.pins = []string{"2"}
	if a.next(now) == nil {
		t.Fatal("pin")
	}
	a.last["2"] = now - 16000
	a.focus = focus{Visible: true, Overview: "2", Until: now + 100}
	if a.next(now) == nil {
		t.Fatal("focus")
	}
	a.slow = true
	if a.next(now) != nil {
		t.Fatal("battery")
	}
	a.locked = true
	if a.next(now+day) != nil {
		t.Fatal("lock")
	}
	a.locked = false
	a.observe(snap("other"), now+12000)
	if len(a.pins) != 0 || a.next(now+day) != nil {
		t.Fatal("wrong identity")
	}
}
func TestLifecycle(t *testing.T) {
	a := fixture(t)
	s := snap("1")
	now := time.Now().UnixMilli()
	s.Status.Self.Online = false
	s.Live = false
	if !running(s, now) {
		t.Fatal()
	}
	a.observe(s, now)
	a.track(now)
	a.repair(context.Background(), s, now)
	if a.issue.Next != 0 {
		t.Fatal("must wait")
	}
	s.Prefs.WantRunning = false
	if running(s, now) {
		t.Fatal("stopped")
	}
	s.Prefs.WantRunning = true
	expiry := time.Now().Add(-time.Hour)
	s.Status.Self.KeyExpiry = &expiry
	if running(s, now) {
		t.Fatal("expired")
	}
	s.Status.Self.KeyExpiry = nil
	s.Status.BackendState = "NeedsLogin"
	if running(s, now) {
		t.Fatal("login")
	}
}
func TestTrafficAndRetention(t *testing.T) {
	a := fixture(t)
	now := time.Now().UnixMilli()
	a.observe(snap("1"), now-5000)
	s := snap("1")
	s.Nodes["2"].RxBytes = 200
	s.Nodes["2"].CurAddr = "direct"
	a.observe(s, now)
	if *a.traffic[1].Down != 40 || len(a.events) != 1 {
		t.Fatal("rates or events")
	}
	k := hash(s.Scope)
	if a.db.report(k, now)[0]["down"].(int64) != 200 {
		t.Fatal("stats")
	}
	if e := a.db.prune(now+8*day, 24); e != nil {
		t.Fatal(e)
	}
	if a.db.report(k, now+8*day)[2]["down"].(int64) != 200 {
		t.Fatal("hourly retention")
	}
	a.db.prune(now+31*day, 24)
	if a.db.report(k, now+31*day)[2]["down"].(int64) != 0 || len(a.db.events(k)) != 0 {
		t.Fatal("expiry")
	}
}
func TestMigrationAndIPC(t *testing.T) {
	a := fixture(t)
	s := snap("1")
	now := time.Now().UnixMilli()
	a.observe(s, now)
	k := s.key(s.Nodes["2"])
	var rows [][]json.RawMessage
	json.Unmarshal([]byte(encode([]any{[]any{k, now - 1000, 12, 3, "relay"}})), &rows)
	run := func(q request) obj { return a.handle(context.Background(), q) }
	for i := 0; i < 2; i++ {
		if run(request{V: 1, Op: "configure", Rows: rows, Policy: &a.opts})["ok"] != true {
			t.Fatal("migration")
		}
	}
	if a.db.summary("2", k)["count"].(int64) != 1 {
		t.Fatal("duplicates")
	}
	for _, q := range []request{{V: 2, Op: "health"}, {V: 1, Op: "exec"}, {V: 1, Op: "probe", Site: "other"}, {V: 1, Op: "context", Owner: "other"}, {V: 1, Op: "configure", Policy: &options{}}} {
		if run(q)["error"] == nil {
			t.Fatal("accepted invalid request")
		}
	}
	pins := []string{"2"}
	if run(request{V: 1, Op: "context", Site: "test", Owner: "1", Pins: &pins})["ok"] != true {
		t.Fatal()
	}
	a.reset()
	a.s = snapshot{}
	a.observe(s, now)
	if len(a.pins) != 1 {
		t.Fatal("pin persistence")
	}
	p := a.opts
	p.History = false
	run(request{V: 1, Op: "configure", Policy: &p})
	sizes := run(request{V: 1, Op: "storageDetails", Owner: s.Owner, Site: s.Site})["sizes"].(map[string]int64)
	if sizes["flow"] == 0 || sizes["samples"] == 0 {
		t.Fatal(sizes)
	}
	restarted := newAgent(a.engine, a.db, a.dir)
	if restarted.opts.History || restarted.db.summary("2", k)["count"].(int64) != 1 {
		t.Fatal("pause lost data")
	}
	if run(request{V: 1, Op: "clearHistory", Owner: "other", Site: s.Site})["error"] == nil {
		t.Fatal("scope")
	}
	if run(request{V: 1, Op: "clearHistory", Owner: s.Owner, Site: s.Site})["ok"] != true || a.db.summary("2", k)["count"].(int64) != 0 {
		t.Fatal("clear")
	}
	if len(a.pins) != 1 {
		t.Fatal("lost pins")
	}
	if run(request{V: 1, Op: "snapshot"})["meta"].(obj)["storage"] == nil {
		t.Fatal("storage")
	}
	var pages int
	a.db.QueryRow("pragma max_page_count").Scan(&pages)
	if pages != 16384 {
		t.Fatal(pages)
	}
}
func TestUpdateBoundary(t *testing.T) {
	for _, v := range []string{"0.1.0", version, "1.2.invalid", "9999999.1.0"} {
		if newer(v) {
			t.Fatal(v)
		}
	}
	if !newer("0.25.1") {
		t.Fatal()
	}
	if _, e := verify([]byte("{}"), "test"); e == nil {
		t.Fatal("unsigned")
	}
	for _, raw := range []string{"https://github.com/other", "http://github.com", "https://example.org"} {
		u, _ := url.Parse(raw)
		if trusted(u) {
			t.Fatal(raw)
		}
	}
}
func TestNoSensitiveIPC(t *testing.T) {
	e := engine{server: "https://demo.test", fetch: func(_ context.Context, name string, dest any) error {
		raw := `{"ControlURL":"https://demo.test","WantRunning":true,"Config":{"PrivateNodeKey":"secret"}}`
		if name == "status" {
			raw = `{"BackendState":"Running","AuthURL":"secret","Self":{"ID":"1","Online":true},"Peer":{"a":{"ID":"2","Online":true,"InNetworkMap":true}}}`
		}
		return json.Unmarshal([]byte(raw), dest)
	}}
	s, err := e.read(context.Background())
	if err != nil || !s.Live || strings.Contains(encode(s), "secret") {
		t.Fatal("projection")
	}
	e.server = "https://wrong.test"
	if _, err = e.read(context.Background()); err == nil {
		t.Fatal("controller mismatch")
	}
}

func TestEventWindowsAndScope(t *testing.T) {
	a := fixture(t)
	now := time.Now().UnixMilli()
	s := snap("1")
	a.observe(s, now)
	s2 := snap("1")
	s2.Nodes["2"].Online = false
	a.observe(s2, now+1)
	key := hash(s.Scope)
	if len(a.db.events(key)) != 2 {
		t.Fatal("missing event")
	}
	a.observe(snap("3"), now+2)
	if a.handle(context.Background(), request{V: 1, Op: "events", Site: "test", Owner: "1"})["error"] != "scope" {
		t.Fatal("wrong scope")
	}
	if e := a.db.prune(now+15*day, 24); e != nil {
		t.Fatal(e)
	}
	rows := a.db.events(key)
	if len(rows) != 1 || !strings.HasSuffix(rows[0].Label, " 离线") {
		t.Fatal(rows)
	}
	if e := a.db.prune(now+31*day, 24); e != nil || len(a.db.events(key)) != 0 {
		t.Fatal("expiry")
	}
}
