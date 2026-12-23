package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	_ "modernc.org/sqlite"
	"regexp"
	"time"
)

type store struct{ *sql.DB }

const day = int64(86400000)

func openStore(file string) (store, error) {
	db, e := sql.Open("sqlite", file)
	if e != nil {
		return store{}, e
	}
	db.SetMaxOpenConns(1)
	// 64 MiB main + at most one rollback journal. No persistent WAL.
	_, e = db.Exec(`PRAGMA page_size=4096; PRAGMA max_page_count=16384; PRAGMA journal_mode=DELETE;
 PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY;
 CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT);
 CREATE TABLE IF NOT EXISTS samples(k TEXT,t INTEGER,ms REAL,rx INTEGER,path TEXT,PRIMARY KEY(k,t)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS events(scope TEXT,t INTEGER,label TEXT);
 CREATE TABLE IF NOT EXISTS stats(scope TEXT,period INTEGER,t INTEGER,down INTEGER,up INTEGER,received INTEGER,sent INTEGER,total REAL,PRIMARY KEY(scope,period,t)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS spans(k TEXT,start INTEGER,finish INTEGER,online INTEGER,PRIMARY KEY(k,start)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS flow(k TEXT,p INTEGER,t INTEGER,d REAL,u REAL,ms INTEGER,n INTEGER,PRIMARY KEY(k,p,t)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS flow_time ON flow(p,t);
 PRAGMA user_version=3;`)
	if e != nil {
		db.Close()
	}
	return store{db}, e
}
func (d store) get(k string, v any) bool {
	var s string
	return d.QueryRow("SELECT v FROM settings WHERE k=?", k).Scan(&s) == nil && json.Unmarshal([]byte(s), v) == nil
}
func (d store) set(k string, v any) error {
	b, e := json.Marshal(v)
	if e != nil {
		return e
	}
	_, e = d.Exec("INSERT OR REPLACE INTO settings VALUES(?,?)", k, string(b))
	return e
}
func (d store) clear() error {
	tx, e := d.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if _, e = tx.Exec("DELETE FROM flow; DELETE FROM spans; DELETE FROM samples; DELETE FROM events; DELETE FROM stats;"); e != nil {
		return e
	}
	return tx.Commit()
}
func (d store) prune(now int64, hours int) error {
	for _, q := range []struct {
		sql   string
		since int64
	}{
		{"DELETE FROM flow WHERE p=30000 AND t<=?", now - 6*3600000},
		{"DELETE FROM flow WHERE p=300000 AND t<=?", now - 7*day},
		{"DELETE FROM spans WHERE finish<=?", now - day},
		{"DELETE FROM samples WHERE t<=?", now - int64(hours)*3600000},
		{"DELETE FROM events WHERE t<=? AND label NOT LIKE '% 上线' AND label NOT LIKE '% 离线'", now - 14*day},
		{"DELETE FROM events WHERE t<=?", now - 30*day},
		{"DELETE FROM stats WHERE period=60000 AND t<=?", now - 7*day},
		{"DELETE FROM stats WHERE t<=?", now - 30*day},
	} {
		if _, e := d.Exec(q.sql, q.since); e != nil {
			return e
		}
	}
	_, e := d.Exec(`DELETE FROM flow WHERE (k,p,t) IN (SELECT k,p,t FROM flow ORDER BY t DESC LIMIT -1 OFFSET 180000);
 DELETE FROM samples WHERE (k,t) IN (SELECT k,t FROM samples ORDER BY t DESC LIMIT -1 OFFSET 4096);
 DELETE FROM spans WHERE (k,start) IN (SELECT k,start FROM spans ORDER BY finish DESC LIMIT -1 OFFSET 16000);
 DELETE FROM events WHERE rowid IN (SELECT rowid FROM events ORDER BY t DESC LIMIT -1 OFFSET 8192);
 DELETE FROM stats WHERE (scope,period,t) IN (SELECT scope,period,t FROM stats ORDER BY t DESC LIMIT -1 OFFSET 40000);`)
	return e
}

type sample struct {
	Time     int64    `json:"time"`
	MS       *float64 `json:"ms"`
	Received int      `json:"received"`
	Sent     int      `json:"sent"`
	IP       string   `json:"ip"`
	Route    string   `json:"route"`
}

func (d store) add(k string, s sample, path string) error {
	_, e := d.Exec("INSERT OR IGNORE INTO samples VALUES(?,?,?,?,?)", k, s.Time, s.MS, s.Received, path)
	return e
}
func (d store) summary(id, k string) map[string]any {
	var n, r, t int64
	var total float64
	d.QueryRow("SELECT count(*),coalesce(sum(rx),0),coalesce(sum(ms*rx),0),coalesce(max(t),0) FROM samples WHERE k=?", k).Scan(&n, &r, &total, &t)
	return map[string]any{"id": id, "count": n, "received": r, "average": total / float64(max(r, 1)), "time": t}
}
func (d store) aggregate(scope string, t, down, up int64, s sample) error {
	if down == 0 && up == 0 && s.Sent == 0 {
		return nil
	}
	total := 0.
	if s.MS != nil {
		total = *s.MS * float64(s.Received)
	}
	for _, p := range []int64{60000, 3600000} {
		_, e := d.Exec(`INSERT INTO stats VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(scope,period,t) DO UPDATE SET
 down=down+excluded.down,up=up+excluded.up,received=received+excluded.received,sent=sent+excluded.sent,total=total+excluded.total`, scope, p, t/p*p, down, up, s.Received, s.Sent, total)
		if e != nil {
			return e
		}
	}
	return nil
}
func (d store) report(scope string, now int64) []map[string]any {
	result := []map[string]any{}
	for _, days := range []int64{1, 7, 30} {
		period := 60000
		if days == 30 {
			period = 3600000
		}
		var down, up, received, sent int64
		var total float64
		d.QueryRow("SELECT coalesce(sum(down),0),coalesce(sum(up),0),coalesce(sum(received),0),coalesce(sum(sent),0),coalesce(sum(total),0) FROM stats WHERE scope=? AND period=? AND t>?", scope, period, now-days*day).Scan(&down, &up, &received, &sent, &total)
		result = append(result, map[string]any{"days": days, "down": down, "up": up, "sent": sent, "received": received, "average": total / float64(max(received, 1))})
	}
	return result
}

type event struct {
	At    int64  `json:"at"`
	Label string `json:"event"`
}

func (d store) events(scope string) []event {
	rows, e := d.Query("SELECT t,label FROM events WHERE scope=? ORDER BY t DESC,rowid DESC LIMIT 100", scope)
	if e != nil {
		return nil
	}
	defer rows.Close()
	var list []event
	for rows.Next() {
		var x event
		if rows.Scan(&x.At, &x.Label) == nil {
			list = append(list, x)
		}
	}
	return list
}

var digest = regexp.MustCompile("^[0-9a-f]{64}$")

func (d store) migrate(rows [][]json.RawMessage, hours int) error {
	if len(rows) > 4096 {
		return errors.New("size")
	}
	now := time.Now().UnixMilli()
	tx, e := d.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	for _, row := range rows {
		var key, path string
		var s sample
		if len(row) != 5 {
			return errors.New("fields")
		}
		for i, v := range []any{&key, &s.Time, &s.MS, &s.Received, &path} {
			if json.Unmarshal(row[i], v) != nil {
				return errors.New("type")
			}
		}
		if !digest.MatchString(key) || s.Time > now || s.Received < 0 || s.Received > 3 || s.MS != nil && (*s.MS < 0 || *s.MS > 60000) || (path != "direct" && path != "relay" && path != "unknown") {
			return fmt.Errorf("invalid history")
		}
		if s.Time <= now-int64(hours)*3600000 {
			continue
		}
		if _, e = tx.Exec("INSERT OR IGNORE INTO samples VALUES(?,?,?,?,?)", key, s.Time, s.MS, s.Received, path); e != nil {
			return e
		}
	}
	return tx.Commit()
}
