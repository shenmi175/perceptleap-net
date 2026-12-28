package main

import (
	"path/filepath"
	"testing"
)

func TestEventStorageUpgradeAndRollback(t *testing.T) {
	file := filepath.Join(t.TempDir(), "events.db")
	d, err := openStore(file)
	if err != nil {
		t.Fatal(err)
	}
	// Simulate a v1 writer both before and after the upgrade.
	old := "INSERT INTO events VALUES(?,?,?)"
	for _, label := range []string{"节点 0123abcd 上线", "节点 0123abcd 离线", "legacy unknown"} {
		if _, err := d.Exec(old, "a", 1, label); err != nil {
			t.Fatal(err)
		}
	}
	d.Close()
	d, err = openStore(file)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	for _, row := range []event{
		{At: 2, Code: "peer.online", Label: "Device 0123abcd online", Params: map[string]string{"peer": "0123abcd"}},
		{At: 2, Code: "issue.dns", Label: "different text"},
		{At: 3, Code: "network.changed", Label: "节点 0123abcd 上线"},
	} {
		if err := d.addEvent("a", row); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := d.Exec(old, "b", 2, "Device 0123abcd online"); err != nil {
		t.Fatal(err)
	}
	if rows := d.events("b"); len(rows) != 1 || rows[0].Code != "" {
		t.Fatal(rows)
	}
	if rows := d.events("a"); len(rows) != 6 || rows[1].Severity != "error" || rows[2].Params["peer"] != "0123abcd" || rows[3].Label != "legacy unknown" {
		t.Fatal(rows)
	}
	if err := d.prune(15*day, 24); err != nil {
		t.Fatal(err)
	}
	rows := d.events("a")
	if len(rows) != 3 || rows[0].Code != "peer.online" || rows[1].Code != "peer.offline" || rows[2].Code != "peer.online" || len(d.events("b")) != 0 {
		t.Fatal(rows)
	}
	if err := d.prune(31*day, 24); err != nil || len(d.events("a")) != 0 {
		t.Fatal(err)
	}
	var n int
	if d.QueryRow("SELECT count(*) FROM event_metadata").Scan(&n) != nil || n != 0 {
		t.Fatal(n)
	}
}

func TestEventCodesAndCleanup(t *testing.T) {
	a := fixture(t)
	a.s = snap("a")
	p := map[string]string{"peer": short("device id"), "from": "relay", "to": "direct"}
	a.record(10, "peer.pathChanged", p)
	a.record(10, "peer.pathChanged", p)
	a.record(12, "peer.unreachable", map[string]string{"peer": short("device id")})
	rows := a.db.events(hash(a.s.Scope))
	if len(rows) != 3 || rows[0].Severity != "warning" || rows[1].Params["from"] != "relay" || rows[1].Params["peer"] != short("device id") {
		t.Fatal(rows)
	}
	if _, err := a.db.Exec("DELETE FROM events WHERE rowid=(SELECT min(rowid) FROM events)"); err != nil {
		t.Fatal(err)
	}
	if rows = a.db.events(hash(a.s.Scope)); len(rows) != 2 || rows[1].Code != "peer.pathChanged" {
		t.Fatal(rows)
	}
	if err := a.db.clear(); err != nil {
		t.Fatal(err)
	}
	var n int
	if a.db.QueryRow("SELECT count(*) FROM event_metadata").Scan(&n) != nil || n != 0 {
		t.Fatal(n)
	}
}

func TestMetadataFailureRollsBackOnlyItsEvent(t *testing.T) {
	d := fixture(t).db
	// A metadata write can fail after the legacy insert, e.g. the history store
	// has reached its page limit. Isolate the fault to one of the new rows.
	if _, err := d.Exec(`CREATE TRIGGER fail_metadata BEFORE INSERT ON event_metadata
        WHEN NEW.t = 3 BEGIN SELECT RAISE(ABORT,'metadata write failed'); END;`); err != nil {
		t.Fatal(err)
	}
	const count = 12
	type result struct {
		at  int64
		err error
	}
	done := make(chan result, count)
	for i := int64(1); i <= count; i++ {
		go func(at int64) {
			done <- result{at, d.addEvent("one", event{At: at, Code: "network.online", Label: legacyLabel("network.online", nil)})}
		}(i)
	}
	for i := 0; i < count; i++ {
		result := <-done
		if (result.at == 3) != (result.err != nil) {
			t.Errorf("event %d failed=%v", result.at, result.err)
		}
	}
	rows := d.events("one")
	if len(rows) != count-1 {
		t.Fatal(len(rows))
	}
	for _, row := range rows {
		if row.At == 3 || row.Code != "network.online" {
			t.Fatal(row)
		}
	}
	var metadata int
	if err := d.QueryRow("SELECT count(*) FROM event_metadata WHERE scope='one'").Scan(&metadata); err != nil || metadata != count-1 {
		t.Fatal(metadata, err)
	}
}
