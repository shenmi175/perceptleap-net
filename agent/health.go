package main

import (
	"context"
	"strings"
	"time"
)

// Only stable codes cross the desktop boundary. Never store raw engine warnings.
type incident struct {
	Code     string `json:"code"`
	Since    int64  `json:"since"`
	Attempts int    `json:"attempts"`
	Next     int64  `json:"next"`
	Action   string `json:"action,omitempty"`
}

func warning(lines []string) string {
	text := strings.ToLower(strings.Join(lines, " "))
	switch {
	case strings.Contains(text, "resolv.conf") && strings.Contains(text, "no such file"):
		return "resolver"
	case strings.Contains(text, "dns") || strings.Contains(text, "resolv.conf"):
		return "dns"
	case strings.Contains(text, "derp") || strings.Contains(text, "relay"):
		return "relay"
	case strings.Contains(text, "firewall") || strings.Contains(text, "netfilter"):
		return "firewall"
	case strings.Contains(text, "route"):
		return "route"
	case text != "":
		return "engine"
	}
	return ""
}
func running(s snapshot, t int64) bool {
	me := s.Status.Self
	return me != nil && s.Owner != "" && s.Status.BackendState == "Running" && s.Prefs.WantRunning && !s.Prefs.LoggedOut && (me.KeyExpiry == nil || me.KeyExpiry.IsZero() || me.KeyExpiry.UnixMilli() > t)
}
func dnsFault(code string) bool { return code == "dns" || code == "resolver" || code == "missing" }

// Upstream resolver timeouts and missing peer records alone are not evidence
// that the local service needs restarting.
func configFailure(s state) bool {
	for _, msg := range s.Health {
		text := strings.ToLower(msg)
		if strings.Contains(text, "resolv.conf") || strings.Contains(text, "dns") && (strings.Contains(text, "configur") || strings.Contains(text, "set dns") || strings.Contains(text, "nrpt")) {
			return true
		}
	}
	return false
}
func classify(s snapshot, dns any, now int64) string {
	if s.Status.Self == nil || !s.Prefs.WantRunning || s.Status.BackendState == "Stopped" {
		return ""
	}
	if !running(s, now) {
		if s.Status.BackendState == "Running" || s.Status.BackendState == "NeedsLogin" {
			return "expired"
		}
		return ""
	}
	if !s.Live {
		text := strings.ToLower(strings.Join(s.Status.Health, " "))
		if strings.Contains(text, "network is down") || strings.Contains(text, "no internet") {
			return "offline"
		}
		return "control"
	}
	if d, ok := dns.(obj); ok && s.Prefs.CorpDNS {
		switch d["code"] {
		case "conflict", "partial":
			return d["code"].(string)
		}
	}
	code := warning(s.Status.Health)
	if code != "" {
		return code
	}
	if d, ok := dns.(obj); ok && s.Prefs.CorpDNS && d["code"] == "missing" {
		return "missing"
	}
	return ""
}

func (a *agent) track(now int64) {
	code := classify(a.s, a.dns, now)
	if a.pendingScope != "" && a.s.Scope != "" {
		if now > a.pendingUntil || a.s.Scope != a.pendingScope || !a.s.Prefs.WantRunning || !a.s.Prefs.CorpDNS {
			a.pendingScope = ""
		} else if a.s.Live && code == "" && a.issue.Code == "" {
			if a.pendingCheck {
				d, _ := a.dns.(obj)
				checked, _ := d["time"].(int64)
				if checked < a.pendingUntil-90000 {
					if !a.resolving {
						a.checkDNS = true
					}
					return
				}
				if matched(d["code"]) {
					a.record(now, "dns.verified")
				}
			} else {
				a.record(now, "dns.cleared")
			}
			a.pendingScope = ""
		}
	}
	x := &a.issue
	if x.Code != code || x.Since > now {
		if a.announced && code == "" && a.s.Live && (dnsFault(x.Code) || x.Code == "conflict" || x.Code == "partial") {
			if !a.s.Prefs.CorpDNS {
				a.announced = false
			} else if a.opts.AutoDNS || a.checkDNS || a.resolving {
				d, _ := a.dns.(obj)
				checked, _ := d["time"].(int64)
				if checked < x.Since || a.checkDNS || a.resolving {
					if !a.resolving {
						a.lastDNS = 0
					}
					return
				}
				if !matched(d["code"]) {
					a.announced = false
				}
			} else {
				a.record(now, "dns.unverified")
				a.pendingScope = ""
				a.announced = false
			}
		}
		if a.announced && code == "" && a.s.Live {
			a.record(now, "resolved."+x.Code)
			if dnsFault(x.Code) {
				a.pendingScope = ""
			}
		}
		*x = incident{Code: code, Since: now}
		a.announced = false
	}
	if code != "" && !a.announced && (now-x.Since >= 8000 || code == "expired" || code == "conflict") {
		a.announced = true
		a.record(now, "issue."+code)
	}
}
func (a *agent) diagnosis(now int64) obj {
	x := a.issue
	phase := "clear"
	if x.Code != "" {
		phase = "checking"
		if a.announced {
			phase = "limited"
			if x.Attempts > 0 && x.Action != "preserve" && now-x.Since < 45000 && x.Action != "failed" && a.opts.AutoRecover {
				phase = "repairing"
			}
		}
	}
	relay, peer := "unknown", "unknown"
	if a.s.Live {
		for id, n := range a.s.Nodes {
			if n.path() == "relay" {
				relay = "active"
			}
			if n.Online {
				q := quality(a.samples[id], now)
				if q["state"] == "unanswered" {
					peer = "unanswered"
				} else if q["state"] == "unconfirmed" && peer != "unanswered" {
					peer = "unconfirmed"
				} else if q["state"] != "unknown" && peer == "unknown" {
					peer = "answered"
				}
			}
		}
		if warning(a.s.Status.Health) == "relay" {
			relay = "limited"
		}
	}
	return obj{"continuity": a.continuityStatus(now), "resolverAt": a.resolverAt, "resolverOK": a.resolverOK, "phase": phase, "issue": x, "relay": relay, "peer": peer, "auto": a.opts.AutoRecover, "dnsAuto": a.opts.AutoDNS, "checking": a.checkDNS || a.resolving, "restartAfter": a.restartAfter}
}
func (a *agent) requestCheck(now int64, repair bool) obj {
	if a.locked || a.systemLocked || !running(a.s, now) {
		return bad("inactive")
	}
	if now < a.manualAfter {
		return obj{"v": 1, "cooldown": true}
	}
	a.manualAfter = now + 10000
	a.checkDNS = a.s.Live && a.s.Prefs.CorpDNS
	if repair && a.announced {
		a.requested = a.issue.Code
	}
	select {
	case a.wake <- struct{}{}:
	default:
	}
	return obj{"v": 1, "ok": true}
}
func (a *agent) dnsInterval(s snapshot) int64 {
	if a.issue.Code != "" || len(s.Status.Health) > 0 {
		return 15000
	}
	return 300000
}
func (a *agent) scheduleDNS(ctx context.Context, s snapshot, now int64) {
	if !s.Live || !s.Prefs.CorpDNS {
		a.dns = nil
		a.checkDNS = false
		a.lastDNS = 0
		return
	}
	interval := a.dnsInterval(s)
	if a.resolving || a.systemLocked || a.locked || !a.checkDNS && (!a.opts.AutoDNS || a.lastDNS > 0 && now >= a.lastDNS && now-a.lastDNS < interval) {
		return
	}
	a.checkDNS = false
	a.resolving = true
	a.lastDNS = now
	gen := a.generation
	a.workers.Add(1)
	go func() {
		defer a.workers.Done()
		c, cancel := context.WithTimeout(ctx, 4*time.Second)
		defer cancel()
		code := diagnose(c, s)
		a.Lock()
		defer a.Unlock()
		a.resolving = false
		if gen != a.generation || !a.s.Live || !a.s.Prefs.CorpDNS || a.s.Scope != s.Scope || a.lastDNS != now {
			return
		}
		t := time.Now().UnixMilli()
		a.dns = obj{"code": code, "time": t}
		a.track(t)
		a.changed()
	}()
}
func (a *agent) plan(t int64) string {
	x := &a.issue
	manual := a.requested == x.Code && x.Code != ""
	a.requested = ""
	if !a.announced || classify(a.s, a.dns, t) != x.Code || !running(a.s, t) || a.systemLocked || a.locked || !manual && (!a.opts.AutoRecover || t < x.Next) {
		return ""
	}
	action := ""
	switch x.Code {
	case "control", "offline", "relay":
		// Server unavailability is not permission to disturb a working path.
		// The tunnel retries controller connections itself. After receiving data
		// during a control outage leave it alone until a new local link event.
		if !manual {
			if a.noUplink || t < a.rebindAfter || a.linkCheck != 0 {
				return ""
			}
			if x.Code == "control" && (x.Action == "preserve" || a.continuity.recent(t) && a.continuity.receivedAt >= x.Since) {
				if x.Action != "preserve" {
					a.record(t, "network.preserved")
				}
				x.Action = "preserve"
				x.Next = 0
				return ""
			}
			if x.Code == "relay" && a.continuity.recent(t) {
				return ""
			}
		}
		action = "rebind"
	case "resolver", "dns", "missing":
		if !a.s.Prefs.CorpDNS || a.engine.siteFile == "" || (!manual && !a.opts.AutoDNS && x.Code == "missing") {
			return ""
		}
		action = "refresh"
		// Never disrupt a working tunnel just because a hostname lookup failed.
		if x.Attempts >= 2 && t-x.Since >= 30000 && t >= a.restartAfter && configFailure(a.s.Status) && resolverReady() {
			if a.db.set("dns-restart-after", t+1800000) == nil {
				a.restartAfter = t + 1800000
				action = "restart"
			}
		}
	default:
		return ""
	}
	x.Next = t + min(int64(15000)<<min(x.Attempts, 5), int64(300000))
	x.Attempts++
	x.Action = action
	return action
}
func (a *agent) repair(ctx context.Context, s snapshot, t int64) {
	a.Lock()
	manual := a.requested != ""
	action := a.plan(t)
	code := a.issue.Code
	gen := a.generation
	a.Unlock()
	if action == "" {
		return
	}
	c, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	fresh, err := a.engine.read(c)
	a.Lock()
	valid := err == nil && gen == a.generation && fresh.Scope == s.Scope && running(fresh, t) && !a.locked && !a.systemLocked && classify(fresh, a.dns, t) == code
	if dnsFault(code) {
		valid = valid && fresh.Prefs.CorpDNS && fresh.Live && (action != "restart" || configFailure(fresh.Status))
	}
	if !manual && !a.opts.AutoRecover {
		valid = false
	}
	a.Unlock()
	if !valid {
		return
	}
	switch action {
	case "rebind":
		err = a.engine.command(c, "debug", "rebind").Run()
	case "refresh":
		err = a.engine.command(c, "debug", "force-netmap-update").Run()
	case "restart":
		err = restartDNS(c)
	}
	a.Lock()
	defer a.Unlock()
	if gen != a.generation || a.s.Scope != s.Scope || a.issue.Code != code {
		return
	}

	if err != nil {
		a.issue.Action = "failed"
		a.record(t, "failed."+action)
	} else {
		a.lastRecovery = t
		a.recoveries++
		a.record(t, "repair."+action)
	}
	if dnsFault(code) {
		a.lastDNS = 0
		a.checkDNS = manual || a.opts.AutoDNS
		if action == "restart" && err == nil {
			a.pendingScope = s.Scope
			a.pendingUntil = t + 90000
			a.pendingCheck = a.checkDNS
		}
	}
	a.changed()
}
