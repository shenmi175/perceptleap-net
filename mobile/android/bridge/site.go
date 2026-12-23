// Copied into the pinned Android engine module at build time.
package libtailscale

import (
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
)

var hostFormat = regexp.MustCompile(`^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$`)

func VerifySite(raw, host, nonce, pin string) (string, error) {
	var envelope struct{ Payload, Signature, Key string }
	var site struct {
		Network, Identity, Nonce string
		Version                  int
		Enrolled                 bool
	}
	fail := errors.New("invalid site")
	if json.Unmarshal([]byte(raw), &envelope) != nil {
		return "", fail
	}
	enc := base64.StdEncoding
	der, err := enc.DecodeString(envelope.Key)
	if err != nil {
		return "", fail
	}
	public, err := x509.ParsePKIXPublicKey(der)
	key, ok := public.(ed25519.PublicKey)
	signature, errSig := enc.DecodeString(envelope.Signature)
	if err != nil || !ok || errSig != nil || !ed25519.Verify(key, []byte(envelope.Payload), signature) {
		return "", fail
	}
	digest := sha256.Sum256(der)
	fp := hex.EncodeToString(digest[:])
	if pin != "" && pin != fp {
		return "", fail
	}
	if json.Unmarshal([]byte(envelope.Payload), &site) != nil || site.Version != 1 || site.Nonce != nonce || site.Network != host || site.Identity == host {
		return "", fail
	}
	for _, h := range []string{host, site.Identity} {
		if len(h) > 253 || !hostFormat.MatchString(h) || strings.HasSuffix(h, ".example.com") {
			return "", fail
		}
	}
	if !site.Enrolled {
		return "", errors.New("first")
	}
	return fp, nil
}

func PairSeed() ([]byte, error) {
	_, key, err := ed25519.GenerateKey(nil)
	if err != nil {
		return nil, err
	}
	return key.Seed(), nil
}
func PairProof(seed []byte, payload string) (string, error) {
	if len(seed) != ed25519.SeedSize {
		return "", errors.New("invalid claim")
	}
	key := ed25519.NewKeyFromSeed(seed)
	pub, err := x509.MarshalPKIXPublicKey(key.Public())
	if err != nil {
		return "", err
	}
	b, err := json.Marshal(map[string]any{"pub": pub, "payload": payload, "signature": ed25519.Sign(key, []byte(payload))})
	return string(b), err
}

// VerifyUpdate authenticates the same release manifest used by the desktop.
func VerifyUpdate(raw, publicKey string) (string, error) {
	var envelope struct{ Payload, Signature []byte }
	fail := errors.New("untrusted release")
	der, err := base64.StdEncoding.DecodeString(publicKey)
	if err != nil || len(raw) > 16384 || json.Unmarshal([]byte(raw), &envelope) != nil {
		return "", fail
	}
	parsed, err := x509.ParsePKIXPublicKey(der)
	key, ok := parsed.(ed25519.PublicKey)
	if err != nil || !ok || !ed25519.Verify(key, envelope.Payload, envelope.Signature) {
		return "", fail
	}
	return string(envelope.Payload), nil
}
