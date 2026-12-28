package libtailscale

import (
	"encoding/json"
	"errors"
	"net"
	"net/netip"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// The VPN process is excluded from its own tunnel. Resolve only against
// the embedded engine's current netmap, never the phone's uplink DNS.
type serviceDevice struct {
	ID, DNSName  string
	Online       bool
	InNetworkMap *bool
	TailscaleIPs []netip.Addr
}
type listedService struct {
	ID, Label, To, Proto, Path, Alias string
	Port                              int
	Addresses                         []netip.Addr
}
type serviceDNS struct {
	Proxied      bool
	ExtraRecords []struct{ Name, Type, Value string }
}
type serviceStatus struct {
	BackendState   string
	Self           serviceDevice
	Peer           map[string]serviceDevice
	CurrentTailnet struct {
		MagicDNSEnabled bool
		MagicDNSSuffix  string
	}
}
type serviceLink struct {
	ID, To, Label, Proto, Address string
	Online                        bool
}

var (
	catalogID    = regexp.MustCompile(`^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$`)
	catalogAlias = regexp.MustCompile(`^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$`)
	catalogPart  = regexp.MustCompile(`^[a-zA-Z0-9_~-][a-zA-Z0-9_.~-]*$`)
	meshV4       = netip.MustParsePrefix("100.64.0.0/10")
	meshV6       = netip.MustParsePrefix("fd7a:115c:a1e0::/48")
)

func meshAddress(a netip.Addr) bool {
	return a.Zone() == "" && (meshV4.Contains(a) || meshV6.Contains(a))
}

func serviceHost(s *serviceStatus, dns *serviceDNS, peer serviceDevice, alias string) string {
	suffix := strings.TrimSuffix(s.CurrentTailnet.MagicDNSSuffix, ".")
	if !s.CurrentTailnet.MagicDNSEnabled || !dns.Proxied || !hostFormat.MatchString(suffix) {
		return ""
	}
	target := strings.TrimSuffix(peer.DNSName, ".")
	if !strings.HasSuffix(target, "."+suffix) || len(target) > 253 || !hostFormat.MatchString(target) {
		return ""
	}
	matched := alias == ""
	if alias != "" {
		if !catalogAlias.MatchString(alias) {
			return ""
		}
		target = alias + "." + suffix
		if len(target) > 253 {
			return ""
		}
	}
	for _, n := range s.Peer {
		if strings.EqualFold(strings.TrimSuffix(n.DNSName, "."), target) && (alias != "" || n.ID != peer.ID) {
			return ""
		}
	}
	if strings.EqualFold(strings.TrimSuffix(s.Self.DNSName, "."), target) {
		return ""
	}
	for _, rr := range dns.ExtraRecords {
		if !strings.EqualFold(strings.TrimSuffix(rr.Name, "."), target) {
			continue
		}
		ip, err := netip.ParseAddr(rr.Value)
		if err != nil || !slices.Contains(peer.TailscaleIPs, ip) || rr.Type != "" && !(rr.Type == "A" && ip.Is4() || rr.Type == "AAAA" && ip.Is6()) {
			return ""
		}
		matched = true
	}
	if !matched {
		return ""
	}
	return target
}

func projectService(s *serviceStatus, dns *serviceDNS, v listedService, n serviceDevice) (serviceLink, bool) {
	var empty serviceLink
	if n.ID == "" || n.ID == s.Self.ID || n.InNetworkMap != nil && !*n.InNetworkMap ||
		len(n.TailscaleIPs) == 0 || len(v.Addresses) == 0 || v.Port < 1 || v.Port > 65535 || strings.TrimSpace(v.Label) == "" ||
		utf8.RuneCountInString(v.Label) > 40 || strings.IndexFunc(v.Label, func(ch rune) bool { return unicode.IsControl(ch) || unicode.Is(unicode.Cf, ch) }) >= 0 {
		return empty, false
	}
	for _, ip := range v.Addresses {
		if !meshAddress(ip) {
			return empty, false
		}
	}
	for _, ip := range n.TailscaleIPs {
		if !slices.Contains(v.Addresses, ip) || slices.Contains(s.Self.TailscaleIPs, ip) {
			return empty, false
		}
	}
	if v.Alias != "" && v.Proto != "https" {
		return empty, false
	}
	addr := net.JoinHostPort(n.TailscaleIPs[0].String(), strconv.Itoa(v.Port))
	switch v.Proto {
	case "https", "http":
		if v.Path == "" {
			v.Path = "/"
		}
		if !strings.HasPrefix(v.Path, "/") || len(v.Path) > 160 || strings.Contains(v.Path, "//") {
			return empty, false
		}
		for _, part := range strings.Split(v.Path, "/") {
			if part != "" && !catalogPart.MatchString(part) {
				return empty, false
			}
		}
		if v.Proto == "https" {
			host := serviceHost(s, dns, n, v.Alias)
			if host == "" {
				return empty, false
			}
			if v.Port != 443 {
				host = net.JoinHostPort(host, strconv.Itoa(v.Port))
			}
			addr = "https://" + host + v.Path
		} else {
			addr = "http://" + addr + v.Path
		}
	case "tcp", "udp":
		if v.Path != "" {
			return empty, false
		}
	default:
		return empty, false
	}
	return serviceLink{v.ID, v.To, v.Label, v.Proto, addr, n.Online}, true
}

// ProjectServices reconstructs destinations from an authorized directory
// and an independent local peer view. It never accepts a supplied URL.
func ProjectServices(raw, status, dnsConfig, reader string) (string, error) {
	var s serviceStatus
	var d serviceDNS
	var entries struct {
		OK    bool
		Items []listedService
	}
	if len(raw) > 131072 || json.Unmarshal([]byte(raw), &entries) != nil || !entries.OK || entries.Items == nil || len(entries.Items) > 128 ||
		json.Unmarshal([]byte(status), &s) != nil || json.Unmarshal([]byte(dnsConfig), &d) != nil ||
		s.BackendState != "Running" || reader == "" || s.Self.ID != reader || !s.Self.Online || len(s.Self.TailscaleIPs) == 0 {
		return "", errors.New("unavailable")
	}
	for _, ip := range s.Self.TailscaleIPs {
		if !meshAddress(ip) {
			return "", errors.New("unavailable")
		}
	}
	peers := map[string]serviceDevice{}
	for _, n := range s.Peer {
		if _, ok := peers[n.ID]; ok && n.ID != "" {
			return "", errors.New("ambiguous")
		}
		peers[n.ID] = n
	}
	seen := map[string]bool{}
	out := make([]serviceLink, 0, len(entries.Items))
	for _, v := range entries.Items {
		if !catalogID.MatchString(v.ID) || seen[v.ID] {
			return "", errors.New("ambiguous")
		}
		seen[v.ID] = true
		if item, ok := projectService(&s, &d, v, peers[v.To]); ok {
			out = append(out, item)
		}
	}
	b, err := json.Marshal(out)
	return string(b), err
}
