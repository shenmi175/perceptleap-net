package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type node struct {
	ID, HostName, DNSName, OS, Version, CurAddr, Relay string
	KeyExpiry, LastSeen                                *time.Time
	UserID                                             int64
	TailscaleIPs, Tags                                 []string
	InNetworkMap, Online, Active                       bool
	RxBytes, TxBytes                                   int64
}
type user struct{ LoginName, DisplayName string }
type state struct {
	BackendState   string
	Self           *node
	Peer           map[string]*node
	User           map[string]user
	Health         []string
	CurrentTailnet *struct {
		MagicDNSEnabled bool
		MagicDNSSuffix  string
	}
	MagicDNSSuffix string
}
type prefs struct {
	ControlURL                                   string
	WantRunning, ForceDaemon, CorpDNS, LoggedOut bool
	Config                                       *struct{ NodeID string }
}
type snapshot struct {
	Status             state
	Prefs              prefs
	Site, Owner, Scope string
	Nodes              map[string]*node `json:"-"`
	Live               bool
}
type engine struct {
	socket, cli, siteFile, server string
	fetch                         func(context.Context, string, any) error
}

func hash(v string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(v))) }
func encode(v any) string  { b, _ := json.Marshal(v); return string(b) }
func (n *node) ip() string {
	var ip string
	for _, a := range n.TailscaleIPs {
		v, e := netip.ParseAddr(a)
		if e != nil || v.Zone() != "" || v.IsLoopback() || v.IsUnspecified() || v.IsMulticast() {
			continue
		}
		if v.Is4() {
			return v.String()
		}
		if ip == "" {
			ip = v.String()
		}
	}
	return ip
}
func (n *node) path() string {
	if n.Online {
		if n.CurAddr != "" {
			return "direct"
		}
		if n.Active && n.Relay != "" {
			return "relay"
		}
	}
	return "unknown"
}
func (s snapshot) key(n *node) string { return hash(encode([]string{s.Scope, n.ID, n.ip()})) }

var stale = regexp.MustCompile("(?i)not connected to.*control|unable to connect to.*control|not in sync|network is down|no internet")

func (e engine) read(ctx context.Context) (snapshot, error) {
	var s snapshot
	server := e.server
	if server == "" {
		b, err := os.ReadFile(e.siteFile)
		var v struct{ Network string }
		if err != nil || json.Unmarshal(bytes.TrimPrefix(b, []byte{239, 187, 191}), &v) != nil || v.Network == "" {
			return s, errors.New("site")
		}
		server = "https://" + v.Network
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := e.fetch(ctx, "prefs", &s.Prefs); err != nil {
		return snapshot{}, err
	}
	if err := e.fetch(ctx, "status", &s.Status); err != nil {
		return snapshot{}, err
	}
	if strings.TrimRight(s.Prefs.ControlURL, "/") != server {
		return snapshot{}, errors.New("different network")
	}
	s.Site = hash(server)[:24]
	me := s.Status.Self
	if me == nil {
		return s, nil
	}
	s.Owner = me.ID
	u := s.Status.User[strconv.FormatInt(me.UserID, 10)]
	account := u.LoginName
	if account == "" {
		account = u.DisplayName
	}
	s.Scope = encode([]string{s.Site, s.Owner, account})
	s.Live = s.Owner != "" && s.Prefs.WantRunning && s.Status.BackendState == "Running" && me.Online && !stale.MatchString(strings.Join(s.Status.Health, " "))
	s.Nodes = map[string]*node{}
	for _, n := range s.Status.Peer {
		if n == nil || !n.InNetworkMap || n.ID == "" || n.ID == s.Owner {
			continue
		}
		if _, ok := s.Nodes[n.ID]; ok {
			return snapshot{}, errors.New("ambiguous device")
		}
		s.Nodes[n.ID] = n
	}
	return s, nil
}
func (e engine) command(ctx context.Context, args ...string) *exec.Cmd {
	if e.socket != "" {
		args = append([]string{"--socket=" + e.socket}, args...)
	}
	c := exec.CommandContext(ctx, e.cli, args...)
	c.Env = append(os.Environ(), "TS_NO_LOGS_NO_SUPPORT=true")
	return c
}

var latency = regexp.MustCompile("(?m)^pong from .*? in <?([0-9.]+)(ns|µs|us|ms|s)\\s*$")

func (e engine) probe(ctx context.Context, s snapshot, n *node) (sample, error) {
	ip := n.ip()
	result := sample{IP: ip, Sent: 3, Route: map[string]string{"relay": "中继", "direct": "直连"}[n.path()]}
	var total float64
	for i := 0; i <= 3; i++ {
		fresh, err := e.read(ctx)
		target := fresh.Nodes[n.ID]
		if err != nil || !fresh.Live || fresh.Scope != s.Scope || target == nil || !target.Online || target.ip() != ip || ip == "" || ip == fresh.Status.Self.ip() {
			return sample{}, errors.New("changed")
		}
		if i == 3 {
			break
		}
		out, _ := e.command(ctx, "ping", "--c=1", "--timeout=2s", ip).CombinedOutput()
		if m := latency.FindStringSubmatch(string(out)); m != nil {
			v, err := strconv.ParseFloat(m[1], 64)
			if err != nil {
				return sample{}, err
			}
			total += v * map[string]float64{"ns": 1e-6, "µs": .001, "us": .001, "ms": 1, "s": 1000}[m[2]]
			result.Received++
		} else if !bytes.Contains(out, []byte("timed out")) && !bytes.Contains(out, []byte("timeout")) && !bytes.Contains(out, []byte("no reply")) {
			return sample{}, errors.New("probe")
		}
	}
	if result.Received > 0 {
		total /= float64(result.Received)
		result.MS = &total
	}
	result.Time = time.Now().UnixMilli()
	return result, nil
}
func diagnose(ctx context.Context, s snapshot) string {
	name := strings.TrimSuffix(s.Status.Self.DNSName, ".")
	tail := s.Status.CurrentTailnet
	if !s.Prefs.CorpDNS || tail == nil || !tail.MagicDNSEnabled || tail.MagicDNSSuffix == "" || !strings.HasSuffix(name, "."+tail.MagicDNSSuffix) {
		return "disabled"
	}
	ips, err := net.DefaultResolver.LookupHost(ctx, name+".")
	if err != nil || len(ips) == 0 {
		return "missing"
	}
	expected := map[string]bool{}
	for _, ip := range s.Status.Self.TailscaleIPs {
		expected[ip] = true
	}
	for _, ip := range ips {
		if !expected[ip] {
			return "conflict"
		}
		delete(expected, ip)
	}
	if len(expected) > 0 {
		return "partial"
	}
	return "ok"
}
