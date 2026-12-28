package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"io"
	"net"
	"net/netip"
	"strconv"
	"time"
)

const benchPort = 45174
const benchSize = 2 << 20
const benchMagic = "ISLET01!"

var mesh4 = netip.MustParsePrefix("100.64.0.0/10")

func endpoints(s snapshot, id string) (string, string, bool) {
	n := s.Nodes[id]
	if !s.Live || s.Status.Self == nil || n == nil || !n.Online || !n.InNetworkMap || n.ID == s.Owner {
		return "", "", false
	}
	local, peer := s.Status.Self.ip(), n.ip()
	l, _ := netip.ParseAddr(local)
	p, _ := netip.ParseAddr(peer)
	return local, peer, local != peer && mesh4.Contains(l) && mesh4.Contains(p)
}
func dialMesh(ctx context.Context, network, local, peer string, port int) (net.Conn, error) {
	ip := net.ParseIP(local)
	d := net.Dialer{Timeout: 4 * time.Second, LocalAddr: &net.TCPAddr{IP: ip}}
	if network == "udp4" {
		d.LocalAddr = &net.UDPAddr{IP: ip}
	}
	return d.DialContext(ctx, network, net.JoinHostPort(peer, strconv.Itoa(port)))
}
func streamTest(conn net.Conn) (float64, float64, error) {
	buf := make([]byte, benchSize)
	if _, err := rand.Read(buf); err != nil {
		return 0, 0, err
	}
	expected := sha256.Sum256(buf)
	if _, err := io.WriteString(conn, benchMagic); err != nil {
		return 0, 0, err
	}
	var ack [32]byte
	start := time.Now()
	if _, err := conn.Write(buf); err != nil {
		return 0, 0, err
	}
	if _, err := io.ReadFull(conn, ack[:]); err != nil || ack != expected {
		return 0, 0, errors.New("upload")
	}
	up := float64(benchSize) / time.Since(start).Seconds()
	start = time.Now()
	if _, err := io.ReadFull(conn, buf); err != nil || sha256.Sum256(buf) != expected {
		return 0, 0, errors.New("download")
	}
	return up, float64(benchSize) / time.Since(start).Seconds(), nil
}
func packetTest(ctx context.Context, c net.Conn) int {
	if !noFragment(c) {
		return -1
	}
	best := 0
	var answer [1300]byte
	for _, size := range []int{64, 512, 1000, 1200, 1252} {
		request := make([]byte, size)
		copy(request, benchMagic)
		for attempt := 0; attempt < 2; attempt++ {
			if ctx.Err() != nil {
				return best
			}
			if _, err := rand.Read(request[8:]); err != nil {
				return best
			}
			c.SetDeadline(time.Now().Add(850 * time.Millisecond))
			if _, err := c.Write(request); err != nil {
				continue
			}
			if n, err := c.Read(answer[:]); err == nil && bytes.Equal(answer[:n], request) {
				best = size + 28
				break
			}
		}
		if best < size+28 {
			break
		}
	}
	return best
}
func (a *agent) benchmark(ctx context.Context, q request) obj {
	a.Lock()
	s := a.s
	local, peer, ok := endpoints(s, q.Node)
	now := time.Now().UnixMilli()
	if !ok || q.Site != s.Site || q.Owner != s.Owner || a.locked || a.systemLocked || peer != q.IP {
		a.Unlock()
		return bad("scope")
	}
	if a.testing || now < a.benchAfter {
		a.Unlock()
		return obj{"v": 1, "code": "busy"}
	}
	a.testing = true
	gen := a.generation
	a.Unlock()
	defer func() { a.Lock(); a.testing = false; a.benchAfter = time.Now().UnixMilli() + 10000; a.Unlock() }()
	ctx, cancel := context.WithTimeout(ctx, 17*time.Second)
	defer cancel()
	valid := func() (snapshot, bool) {
		fresh, err := a.engine.read(ctx)
		l, p, ok := endpoints(fresh, q.Node)
		a.Lock()
		defer a.Unlock()
		return fresh, err == nil && ok && l == local && p == peer && fresh.Scope == s.Scope && gen == a.generation && !a.locked && !a.systemLocked
	}
	if _, ok := valid(); !ok {
		return bad("changed")
	}
	packets := make(chan int, 1)
	go func() {
		c, e := dialMesh(ctx, "udp4", local, peer, benchPort)
		if e != nil {
			packets <- 0
			return
		}
		defer c.Close()
		packets <- packetTest(ctx, c)
	}()
	result := obj{"v": 1, "code": "unavailable"}
	c, e := dialMesh(ctx, "tcp4", local, peer, benchPort)
	if e == nil {
		deadline, _ := ctx.Deadline()
		c.SetDeadline(deadline.Add(-2 * time.Second))
		up, down, err := streamTest(c)
		c.Close()
		if err == nil {
			result["code"] = "ok"
			result["up"] = up
			result["down"] = down
		} else {
			result["code"] = "incomplete"
		}
	}
	result["mtu"] = <-packets
	fresh, ok := valid()
	if !ok {
		return bad("changed")
	}
	result["path"] = fresh.Nodes[q.Node].path()
	result["time"] = time.Now().UnixMilli()
	return result
}

type portWatch struct {
	IP       string `json:"ip"`
	Port     int    `json:"port"`
	At       int64  `json:"at"`
	Code     string `json:"code"`
	Failures int    `json:"failures"`
	DNS      string `json:"dns"`
}

func (a *agent) saveWatches() error {
	settings := map[string]portWatch{}
	for id, w := range a.watches {
		settings[id] = portWatch{IP: w.IP, Port: w.Port}
	}
	return a.db.set("ports/"+hash(a.s.Scope), settings)
}
func (a *agent) watch(q request) obj {
	s := a.s
	_, ip, ok := endpoints(s, q.Node)
	if a.locked || a.systemLocked || !ok || s.Owner != q.Owner || s.Site != q.Site || ip != q.IP || q.Port < 0 || q.Port > 65535 {
		return bad("scope")
	}
	old, exists := a.watches[q.Node]
	if !exists && len(a.watches) >= 8 {
		// Don't strand slots after a peer is removed or re-enrolled.
		for id, w := range a.watches {
			if n := s.Nodes[id]; n == nil || n.ip() != w.IP {
				delete(a.watches, id)
			}
		}
	}
	if !exists && len(a.watches) >= 8 {
		return obj{"v": 1, "code": "limit"}
	}
	if q.Port == 0 {
		delete(a.watches, q.Node)
	} else {
		a.watches[q.Node] = portWatch{IP: ip, Port: q.Port}
	}
	if a.saveWatches() != nil {
		if exists {
			a.watches[q.Node] = old
		} else {
			delete(a.watches, q.Node)
		}
		return bad("storage")
	}
	a.changed()
	select {
	case a.wake <- struct{}{}:
	default:
	}
	return obj{"v": 1, "ok": true}
}
func (a *agent) checkPorts(ctx context.Context, now int64) {
	s := a.s
	for id, w := range a.watches {
		if _, ip, ok := endpoints(s, id); !ok || ip != w.IP {
			a.watches[id] = portWatch{Port: w.Port, IP: w.IP}
		}
	}
	if !s.Live || a.locked || a.systemLocked || a.portBusy {
		return
	}
	interval := int64(60000)
	if a.slow {
		interval = 300000
	}
	for id, w := range a.watches {
		local, peer, ok := endpoints(s, id)
		if !ok || peer != w.IP || w.Port < 1 || w.Port > 65535 {
			continue
		}
		if w.At > 0 && now >= w.At && now-w.At < interval {
			continue
		}
		gen := a.generation
		a.portBusy = true
		a.workers.Add(1)
		go func() {
			defer a.workers.Done()
			c, cancel := context.WithTimeout(ctx, 7*time.Second)
			defer cancel()
			code := "failed"
			conn, err := dialMesh(c, "tcp4", local, peer, w.Port)
			if err == nil {
				conn.Close()
				code = "connected"
			} else if e, ok := err.(net.Error); ok && e.Timeout() {
				code = "timeout"
			}
			dns := "disabled"
			n := s.Nodes[id]
			if s.Prefs.CorpDNS {
				check := s
				check.Status.Self = n
				dns = diagnosePeer(c, check)
			}
			a.Lock()
			defer a.Unlock()
			a.portBusy = false
			_, ip, active := endpoints(a.s, id)
			if !active || ip != peer || a.generation != gen || a.watches[id] != w || a.s.Scope != s.Scope || a.locked || a.systemLocked {
				return
			}
			w.At = time.Now().UnixMilli()
			w.Code = code
			w.DNS = dns
			if code == "connected" {
				if w.Failures >= 2 {
					a.record(w.At, "peer.portRecovered", map[string]string{"peer": short(id), "port": strconv.Itoa(w.Port)})
				}
				w.Failures = 0
			} else {
				w.Failures++
				if w.Failures == 2 {
					a.record(w.At, "peer.portFailed", map[string]string{"peer": short(id), "port": strconv.Itoa(w.Port)})
				}
			}
			a.watches[id] = w
			a.changed()
		}()
		return
	}
}

func (a *agent) resetWatchEvidence() {
	for id, w := range a.watches {
		a.watches[id] = portWatch{IP: w.IP, Port: w.Port}
	}
}

// Rebind once after an interface transition even if the control view still says
// "online". This also runs without a user session. It only refreshes the
// engine's local sockets. Active tests stay suspended while locked. Never
// issue up, reset credentials or restart for one failed peer.
func (a *agent) linkDue(now int64) bool {
	if a.linkCheck == 0 || now < a.linkCheck {
		return false
	}
	due := a.linkCheck
	a.linkCheck = 0
	return now-due < 30000 && now >= a.rebindAfter && now-a.lastRecovery >= 30000 && a.opts.AutoRecover && !a.noUplink && running(a.s, now) && (a.s.Live || meshAddress(a.s.Status.Self.ip())) && !a.continuity.recent(now)
}
func (a *agent) recoverLink(ctx context.Context, now int64) {
	a.Lock()
	if !a.linkDue(now) {
		a.Unlock()
		return
	}
	gen, scope := a.generation, a.s.Scope
	a.rebindAfter = now + 60000
	a.Unlock()
	c, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	fresh, err := a.engine.read(c)
	a.Lock()
	valid := err == nil && running(fresh, now) && fresh.Scope == scope && a.generation == gen && a.opts.AutoRecover && !a.noUplink && (fresh.Live || meshAddress(fresh.Status.Self.ip())) && !a.continuity.recent(now)
	a.Unlock()
	if !valid {
		return
	}
	err = a.engine.command(c, "debug", "rebind").Run()
	a.Lock()
	defer a.Unlock()
	if a.s.Scope != scope || a.generation != gen {
		return
	}
	if err == nil {
		a.record(now, "network.rebound")
		a.recoveries++
		a.lastRecovery = now
		a.lastDNS = 0
		a.resetWatchEvidence()
	} else {
		a.record(now, "network.rebindFailed")
	}
	a.changed()
}
