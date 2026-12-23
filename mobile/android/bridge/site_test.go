package libtailscale

import (
	"crypto/ed25519"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"os"
	"testing"
)

func TestSite(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(nil)
	der, _ := x509.MarshalPKIXPublicKey(pub)
	body := `{"version":1,"network":"net.test.org","identity":"auth.test.org","nonce":"challenge","enrolled":true}`
	raw, _ := json.Marshal(map[string]any{"payload": body, "key": der, "signature": ed25519.Sign(priv, []byte(body))})
	pin, err := VerifySite(string(raw), "net.test.org", "challenge", "")
	if err != nil || len(pin) != 64 {
		t.Fatal("initial enrollment")
	}
	for _, c := range [][]string{{"net.test.org", "replay", pin}, {"fake.test.org", "challenge", pin}, {"net.test.org", "challenge", "wrong"}} {
		if _, err := VerifySite(string(raw), c[0], c[1], c[2]); err == nil {
			t.Fatal("accepted mismatch")
		}
	}
}
func TestClaim(t *testing.T) {
	seed, _ := PairSeed()
	raw, err := PairProof(seed, "test")
	var body struct {
		Pub, Signature []byte
		Payload        string
	}
	if err != nil || json.Unmarshal([]byte(raw), &body) != nil || body.Payload != "test" {
		t.Fatal("bad proof")
	}
	pub, err := x509.ParsePKIXPublicKey(body.Pub)
	if err != nil || !ed25519.Verify(pub.(ed25519.PublicKey), []byte("test"), body.Signature) {
		t.Fatal("invalid signature")
	}
}
func TestLive(t *testing.T) {
	path := os.Getenv("DISCOVERY_JSON")
	if path == "" {
		t.Skip()
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := VerifySite(string(raw), os.Getenv("SITE_HOST"), os.Getenv("SITE_NONCE"), ""); err != nil {
		t.Fatal(err)
	}
}

func TestRelease(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(nil)
	der, _ := x509.MarshalPKIXPublicKey(pub)
	key := base64.StdEncoding.EncodeToString(der)
	for _, body := range []string{"release", "wrong"} {
		raw, _ := json.Marshal(map[string]any{"payload": []byte(body), "signature": ed25519.Sign(priv, []byte("release"))})
		v, e := VerifyUpdate(string(raw), key)
		if (body == "release") != (e == nil && v == body) {
			t.Fatal("manifest verification")
		}
	}
}
