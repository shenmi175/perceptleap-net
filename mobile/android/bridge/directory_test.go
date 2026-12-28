package libtailscale

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPrivateDirectory(t *testing.T) {
	const item = `{"ok":true,"items":[{"id":"31415926-5358-9793-2384-626433832795","to":"16","label":"NAS","proto":"https","port":443,"path":"/app/","addresses":["100.64.0.12","fd7a:115c:a1e0::c"]}]}`
	const state = `{"BackendState":"Running","Self":{"ID":"11","Online":true,"TailscaleIPs":["100.64.0.1"]},"CurrentTailnet":{"MagicDNSEnabled":true,"MagicDNSSuffix":"mesh.test.org"},"Peer":{"key":{"ID":"16","Online":true,"DNSName":"nas.mesh.test.org.","TailscaleIPs":["100.64.0.12","fd7a:115c:a1e0::c"]}}}`
	const dns = `{"Proxied":true,"ExtraRecords":[{"Name":"photos.mesh.test.org","Type":"A","Value":"100.64.0.12"}]}`
	alias := strings.Replace(item, `"path"`, `"alias":"photos","path"`, 1)
	check := func(raw, st, dc, addr string) {
		t.Helper()
		links, err := ProjectServices(raw, st, dc, "11")
		if addr == "" {
			if err == nil && links != "[]" {
				t.Fatalf("unexpected link %s", links)
			}
			return
		}
		var got []serviceLink
		if err != nil || json.Unmarshal([]byte(links), &got) != nil || len(got) != 1 || got[0].Address != addr || !got[0].Online || got[0].To != "16" {
			t.Fatalf("bad directory %s, %v", links, err)
		}
	}
	check(item, state, dns, "https://nas.mesh.test.org/app/")
	check(alias, state, dns, "https://photos.mesh.test.org/app/")
	check(alias, state, `{"Proxied":true}`, "")
	check(alias, state, strings.Replace(dns, "100.64.0.12", "192.0.2.1", 1), "")
	check(alias, state, strings.Replace(dns, "photos.", "nas.", 1), "")
	check(item, state, strings.Replace(dns, "true", "false", 1), "")
	for _, pair := range [][2]string{{"100.64.0.12", "100.64.0.1"}, {"100.64.0.12", "192.0.2.5"}, {"https", "file"}, {"NAS", "bad\u202elabel"}, {"/app/", "/../"}, {"443", "65536"}, {"/app/", "//outside/"}, {"/app/", "/%2F"}} {
		check(strings.Replace(item, pair[0], pair[1], 1), state, dns, "")
	}
	for _, pair := range [][2]string{{"Running", "Starting"}, {"100.64.0.12", "100.64.0.5"}, {"11", "12"}, {"true", "false"}, {"nas.mesh.test.org", "nas.example.org"}, {`"ID":"16"`, `"ID":"16","InNetworkMap":false`}} {
		check(item, strings.Replace(state, pair[0], pair[1], 1), dns, "")
	}
	check(strings.Replace(strings.Replace(item, "https", "udp", 1), "/app/", "", 1), state, dns, "100.64.0.12:443")
}

// Only synthetic test peers from the isolated NAS lab are used.
func TestDirectoryLab(t *testing.T) {
	dir := os.Getenv("ISLET_MOBILE_FIXTURE")
	if dir == "" {
		t.Skip("requires disposable NAS lab")
	}
	read := func(name string) string {
		raw, err := os.ReadFile(filepath.Join(dir, name+".json"))
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	domain := os.Getenv("ISLET_LAB_DOMAIN")
	status, dns := read("status"), read("dns")
	var s serviceStatus
	if err := json.Unmarshal([]byte(status), &s); err != nil {
		t.Fatal(err)
	}
	for _, peer := range s.Peer {
		if !strings.HasPrefix(peer.DNSName, "nas.") {
			continue
		}
		item := listedService{ID: "fe26cdc5-ab13-4b27-8a49-a78a86f29239", To: peer.ID, Label: "NAS", Proto: "https", Port: 443, Path: "/objects/lab", Addresses: peer.TailscaleIPs}
		if domain != strings.TrimSuffix(peer.DNSName, ".") {
			item.Alias = strings.Split(domain, ".")[0]
		}
		raw, _ := json.Marshal(map[string]any{"ok": true, "items": []listedService{item}})
		if os.Getenv("ISLET_MANAGED_NAS") == "1" {
			raw = []byte(read("mobile-catalog"))
		}
		projected, err := ProjectServices(string(raw), status, dns, s.Self.ID)
		if err != nil || !strings.Contains(projected, "https://"+domain+"/objects/lab") {
			t.Fatalf("link rejected: %s %v, dns=%s", projected, err, dns)
		}
		return
	}
	t.Fatal("missing NAS")
}
