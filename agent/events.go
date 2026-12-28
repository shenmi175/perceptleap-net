package main

import (
	_ "embed"
	"encoding/json"
	"strings"
)

// Code and Params are the UI contract. Label is frozen v1 output so older
// desktop releases and downgraded Agents can still read the same history.
type event struct {
	At       int64             `json:"at"`
	Code     string            `json:"code,omitempty"`
	Params   map[string]string `json:"params,omitempty"`
	Severity string            `json:"severity,omitempty"`
	Label    string            `json:"event"`
}

//go:embed legacy-events.json
var legacyEventData []byte
var legacyText = func() map[string]string {
	var labels map[string]string
	if err := json.Unmarshal(legacyEventData, &labels); err != nil {
		panic(err)
	}
	return labels
}()

func legacyLabel(code string, params map[string]string) string {
	s := legacyText[code]
	for key, value := range params {
		if key == "from" || key == "to" {
			value = legacyText["path."+value]
		}
		s = strings.ReplaceAll(s, "{"+key+"}", value)
	}
	return s
}

func eventSeverity(code string) string {
	if strings.HasPrefix(code, "issue.") || strings.HasPrefix(code, "failed.") {
		return "error"
	}
	switch code {
	case "peer.unreachable", "peer.portFailed", "network.rebindFailed", "device.expiring", "dns.unverified":
		return "warning"
	}
	return "info"
}

// Keep the v1 table's three columns intact. The companion data is committed
// atomically. A v1 DELETE (including a clear after a downgrade) also removes it.
// The composite key survives SQLite rebuilding its internal row IDs.
func (d store) prepareEvents() error {
	_, err := d.Exec(`CREATE INDEX IF NOT EXISTS events_lookup ON events(scope,t,label);
    CREATE TABLE IF NOT EXISTS event_metadata(
      scope TEXT,t INTEGER,label TEXT,code TEXT NOT NULL,params TEXT NOT NULL,
      PRIMARY KEY(scope,t,label)) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS delete_event_metadata AFTER DELETE ON events
    WHEN NOT EXISTS (SELECT 1 FROM events WHERE scope=OLD.scope AND t=OLD.t AND label=OLD.label)
    BEGIN
      DELETE FROM event_metadata WHERE scope=OLD.scope AND t=OLD.t AND label=OLD.label;
    END;`)
	if err != nil {
		return err
	}
	// Backfill the only two v1 kinds that use a longer retention class.
	// Other historical labels are decoded by the desktop compatibility reader.
	for _, code := range []string{"peer.online", "peer.offline"} {
		parts := strings.Split(legacyText[code], "{peer}")
		_, err = d.Exec(`INSERT OR IGNORE INTO event_metadata(scope,t,label,code,params)
            SELECT scope,t,label,?,json_object('peer',substr(label,length(?)+1,8))
            FROM events WHERE label LIKE ? AND substr(label,length(?)+1,8) NOT GLOB '*[^0-9a-f]*'`,
			code, parts[0], parts[0]+"________"+parts[1], parts[0])
		if err != nil {
			return err
		}
	}
	return nil
}

func (d store) addEvent(scope string, row event) error {
	params, err := json.Marshal(row.Params)
	if err != nil {
		return err
	}
	tx, err := d.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("INSERT INTO events(scope,t,label) VALUES(?,?,?)", scope, row.At, row.Label); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT OR REPLACE INTO event_metadata(scope,t,label,code,params) VALUES(?,?,?,?,?)",
		scope, row.At, row.Label, row.Code, string(params)); err != nil {
		return err
	}
	return tx.Commit()
}

func (d store) events(scope string) []event {
	rows, err := d.Query(`SELECT e.t,e.label,coalesce(m.code,''),coalesce(m.params,'null')
        FROM events e LEFT JOIN event_metadata m USING(scope,t,label)
        WHERE e.scope=? ORDER BY e.t DESC,e.rowid DESC LIMIT 100`, scope)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var list []event
	for rows.Next() {
		var x event
		var raw string
		if rows.Scan(&x.At, &x.Label, &x.Code, &raw) != nil {
			continue
		}
		if x.Code != "" && json.Unmarshal([]byte(raw), &x.Params) == nil {
			x.Severity = eventSeverity(x.Code)
		} else {
			x.Code = ""
			x.Params = nil
		}
		list = append(list, x)
	}
	return list
}

func (a *agent) record(t int64, code string, values ...map[string]string) {
	var p map[string]string
	if len(values) > 0 {
		p = values[0]
	}
	entry := event{At: t, Code: code, Params: p, Severity: eventSeverity(code), Label: legacyLabel(code, p)}
	a.events = append([]event{entry}, a.events...)
	if len(a.events) > 32 {
		a.events = a.events[:32]
	}
	if a.opts.History && a.s.Owner != "" {
		a.check(a.db.addEvent(hash(a.s.Scope), entry))
	}
}

func updateStatus(result obj, code, version string) obj {
	result["code"] = code
	result["version"] = version
	result["message"] = legacyLabel(code, map[string]string{"version": version})
	return result
}
