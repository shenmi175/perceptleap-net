package main

// An idle peer is still online. Keep evidence separate from its current path.
// Map lifetime is one active local network session, keyed by peer ID and IP.
type routeEvidence struct {
	IP   string `json:"ip"`
	Path string `json:"path"`
}

func (a *agent) observePaths(s snapshot, now int64) {
	if !s.Live {
		a.routes = nil
		return
	}
	next := make(map[string]routeEvidence)
	for id, n := range s.Nodes {
		if !n.Online || n.ip() == "" {
			continue
		}
		previous := a.routes[id]
		if previous.IP != n.ip() {
			previous = routeEvidence{}
		}
		path := n.path()
		if path == "unknown" {
			if previous.Path != "" {
				next[id] = previous
			}
			continue
		}
		if previous.Path != "" && previous.Path != path {
			a.record(now, "peer.pathChanged", map[string]string{"peer": short(id), "from": previous.Path, "to": path})
		}
		next[id] = routeEvidence{n.ip(), path}
	}
	// Replace the map; IPC may still be encoding the previous snapshot.
	a.routes = next
}

func failures(rows []sample, now int64) int {
	n := 0
	for i := len(rows) - 1; i >= 0; i-- {
		r := rows[i]
		if r.Time > now || now-r.Time > 300000 || r.Sent == 0 || r.Received > 0 {
			break
		}
		n++
	}
	return n
}

func (a *agent) saveProbe(id string, r sample) {
	rows := append(a.samples[id], r)
	if len(rows) > 30 {
		rows = rows[len(rows)-30:]
	}
	a.samples[id] = rows
	if failures(rows, r.Time) == 2 {
		a.record(r.Time, "peer.unreachable", map[string]string{"peer": short(id)})
	} else if r.Received > 0 && failures(rows[:len(rows)-1], r.Time) >= 2 {
		a.record(r.Time, "peer.recovered", map[string]string{"peer": short(id)})
	}
	a.changed()
}
