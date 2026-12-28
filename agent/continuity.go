package main

import (
	"fmt"
	"net"
	"net/netip"
	"sort"
	"strings"
)

// A control session and data already travelling over WireGuard can have
// different lifetimes. This state is evidence only. Never use it to allow
// a new probe, claim an online peer or authorize a management request.
const trafficWindow = 20000

var mesh6 = netip.MustParsePrefix("fd7a:115c:a1e0::/48")

func meshAddress(ip string) bool {
	a, err := netip.ParseAddr(ip)
	return err == nil && a.Zone() == "" && (mesh4.Contains(a) || mesh6.Contains(a))
}

type continuity struct {
	syncedAt   int64
	receivedAt int64
	evidence   map[string]int64
}

func (c *continuity) recent(at int64) bool {
	return c.receivedAt > 0 && c.receivedAt <= at && at-c.receivedAt <= trafficWindow
}

func (c *continuity) update(old, s snapshot, at, now int64) {
	if !running(s, now) || !running(old, at) || old.Scope != s.Scope || at > now || old.Status.Self == nil ||
		old.Status.Self.ip() != s.Status.Self.ip() || !meshAddress(s.Status.Self.ip()) {
		*c = continuity{}
		if s.Live {
			c.syncedAt = now
		}
		return
	}
	if s.Live {
		c.syncedAt = now
	}
	current := map[string]int64{}
	c.receivedAt = 0
	for id, n := range s.Nodes {
		prev := old.Nodes[id]
		if prev == nil || !prev.InNetworkMap || !n.InNetworkMap || !meshAddress(n.ip()) || prev.ip() != n.ip() ||
			n.ip() == s.Status.Self.ip() || n.KeyExpiry != nil && !n.KeyExpiry.IsZero() && n.KeyExpiry.UnixMilli() <= now ||
			prev.UserID != n.UserID || n.RxBytes < prev.RxBytes {
			continue
		}
		seen := c.evidence[id]
		if now > at && now-at <= 12000 && n.RxBytes > prev.RxBytes {
			seen = now
		}
		if seen > 0 && now >= seen && now-seen <= trafficWindow {
			current[id] = seen
			c.receivedAt = max(c.receivedAt, seen)
		}
	}
	c.evidence = current
}

func (a *agent) continuityStatus(now int64) obj {
	c := a.continuity
	return obj{"syncedAt": c.syncedAt, "receivedAt": c.receivedAt, "receiving": running(a.s, now) && c.recent(now)}
}

// Ignore the mesh itself, transient Docker bridges and host-local virtual
// interfaces. A DHCP gateway change with an unchanged address still matters.
// No route, address, adapter ID, SSID or interface name is stored on disk.
func uplink(name string) bool {
	lower := strings.ToLower(name)
	for _, prefix := range []string{"tailscale", "islet0", "veth", "docker", "br-", "virbr", "cni", "flannel", "podman", "vboxnet"} {
		if strings.HasPrefix(lower, prefix) {
			return false
		}
	}
	return true
}
func linkDigest(parts []string) string {
	sort.Strings(parts)
	return hash(strings.Join(parts, "\n"))
}
func linkSignature() (string, bool) {
	interfaces, err := net.Interfaces()
	if err != nil {
		return "", false
	}
	parts := gatewayKeys()
	for _, device := range interfaces {
		if device.Flags&net.FlagUp == 0 || device.Flags&net.FlagLoopback != 0 || !uplink(device.Name) {
			continue
		}
		addresses, e := device.Addrs()
		if e != nil {
			return "", false
		}
		for _, address := range addresses {
			p, e := netip.ParsePrefix(address.String())
			if e != nil || !p.Addr().IsGlobalUnicast() {
				continue
			}
			parts = append(parts, fmt.Sprintf("%d/%s/%s", device.Index, device.Name, p))
		}
	}
	return linkDigest(parts), len(parts) > 0
}
