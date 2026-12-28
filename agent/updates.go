package main

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

//go:embed update-public.pem
var key []byte

const releases = "https://github.com/shenmi175/perceptleap-net/releases/"

type asset struct {
	Size   int64
	SHA256 string
}
type manifest struct {
	Name, Version string
	Assets        map[string]asset
}

var validVersion = regexp.MustCompile(`^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$`)

func newer(v string) bool {
	if !validVersion.MatchString(v) {
		return false
	}
	for i, a := range strings.Split(version, ".") {
		x, _ := strconv.Atoi(a)
		y, _ := strconv.Atoi(strings.Split(v, ".")[i])
		if x != y {
			return y > x
		}
	}
	return false
}
func verify(b []byte, file string) (manifest, error) {
	var m manifest
	var data struct{ Payload, Signature []byte }
	block, _ := pem.Decode(key)
	if block == nil {
		return m, errors.New("key")
	}
	k, err := x509.ParsePKIXPublicKey(block.Bytes)
	pub, ok := k.(ed25519.PublicKey)
	if err != nil || !ok || json.Unmarshal(b, &data) != nil || !ed25519.Verify(pub, data.Payload, data.Signature) || json.Unmarshal(data.Payload, &m) != nil {
		return m, errors.New("signature")
	}
	a := m.Assets[file]
	if m.Name != "perceptleap-net" || !validVersion.MatchString(m.Version) || !digest.MatchString(a.SHA256) || a.Size <= 0 || a.Size > 850<<20 {
		return m, errors.New("asset")
	}
	return m, nil
}
func trusted(u *url.URL) bool {
	return u.Scheme == "https" && u.User == nil && u.Port() == "" && (strings.HasPrefix(u.String(), releases) || u.Host == "release-assets.githubusercontent.com" || u.Host == "objects.githubusercontent.com")
}
func fetch(ctx context.Context, target string, w io.Writer, limit int64) error {
	for _, proxy := range []bool{false, true} {
		tr := http.DefaultTransport.(*http.Transport).Clone()
		tr.ResponseHeaderTimeout = 6 * time.Second
		if !proxy {
			tr.Proxy = nil
		} else {
			tr.ResponseHeaderTimeout = 18 * time.Second
		}
		c := http.Client{Transport: tr, CheckRedirect: func(r *http.Request, prior []*http.Request) error {
			if len(prior) > 6 || !trusted(r.URL) {
				return http.ErrUseLastResponse
			}
			return nil
		}}
		req, err := http.NewRequestWithContext(ctx, "GET", target, nil)
		if err != nil || !trusted(req.URL) {
			return errors.New("url")
		}
		if proxy {
			u, _ := http.ProxyFromEnvironment(req)
			if u == nil {
				break
			}
		}
		res, err := c.Do(req)
		if err != nil {
			tr.CloseIdleConnections()
			var cert *tls.CertificateVerificationError
			if errors.As(err, &cert) || ctx.Err() != nil {
				return err
			}
			continue
		}
		if res.StatusCode != 200 {
			res.Body.Close()
			tr.CloseIdleConnections()
			if res.StatusCode >= 502 && res.StatusCode <= 504 {
				continue
			}
			return errors.New("http")
		}
		n, err := io.Copy(w, io.LimitReader(res.Body, limit+1))
		res.Body.Close()
		tr.CloseIdleConnections()
		if n > limit {
			return errors.New("size")
		}
		return err
	}
	return errors.New("network")
}

type updater struct {
	busy        bool
	next        int64
	info        obj
	cancel      context.CancelFunc
	initialized bool
}

func (u *updater) stop() {
	if u.cancel != nil {
		u.cancel()
	}
}
func (u *updater) configure(a *agent) {
	u.stop()
	u.info = nil
	u.initialized = true
	u.next = 0
	if !a.opts.AutoDownload {
		os.Remove(filepath.Join(a.dir, "update.bin"))
	}
	a.db.set("next", 0)
}
func (a *agent) updateTick(ctx context.Context, t int64) {
	u := &a.updates
	if !u.initialized {
		u.initialized = true
		a.db.get("next", &u.next)
		os.Remove(filepath.Join(a.dir, "update.part"))
		if a.opts.AutoCheck && u.next > t && u.next <= t+day {
			var m obj
			if a.db.get("release", &m) {
				u.info = m
			}
		} else {
			u.next = 0
		}
	}
	if !a.opts.AutoCheck || a.slow || a.systemLocked || a.locked || a.cost != "free" && a.opts.AutoDownload {
		u.stop()
		return
	}
	if u.busy || u.next > t {
		return
	}
	u.busy = true
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	u.cancel = cancel
	auto := a.opts.AutoDownload
	u.info = updateStatus(obj{"busy": true}, "update.checking", "")
	a.workers.Add(1)
	go func() {
		defer a.workers.Done()
		defer cancel()
		result, err := download(ctx, a.dir, auto)
		a.Lock()
		defer a.Unlock()
		u.busy = false
		u.cancel = nil
		if !a.opts.AutoCheck {
			return
		}
		if err != nil || ctx.Err() != nil {
			u.info = updateStatus(obj{}, "update.failed", "")
			u.next = t + 3600000
			return
		}
		u.next = t + day
		u.info = result
		a.db.set("release", result)
		a.db.set("next", u.next)
	}()
}
func download(ctx context.Context, dir string, auto bool) (obj, error) {
	file := "perceptleap-net_amd64.deb"
	if runtime.GOOS == "windows" {
		file = "PerceptLeap-Net-Setup-x64.exe"
	}
	var raw strings.Builder
	c, cancel := context.WithTimeout(ctx, 40*time.Second)
	defer cancel()
	if e := fetch(c, releases+"latest/download/update.json", &raw, 16384); e != nil {
		return nil, e
	}
	m, e := verify([]byte(raw.String()), file)
	if e != nil {
		return nil, e
	}
	result := updateStatus(obj{"manifest": raw.String(), "ready": false}, "update.checked", m.Version)
	if !newer(m.Version) {
		os.Remove(filepath.Join(dir, "update.bin"))
		return result, nil
	}
	updateStatus(result, "update.available", m.Version)
	if !auto {
		return result, nil
	}
	dest := filepath.Join(dir, "update.bin")
	part := filepath.Join(dir, "update.part")
	os.Remove(part)
	f, e := os.OpenFile(part, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return nil, e
	}
	defer os.Remove(part)
	asset := m.Assets[file]
	h := sha256.New()
	e = fetch(ctx, releases+"download/v"+m.Version+"/"+file, io.MultiWriter(f, h), asset.Size)
	info, err := f.Stat()
	closeErr := f.Close()
	if e != nil || err != nil || closeErr != nil || info.Size() != asset.Size || fmt.Sprintf("%x", h.Sum(nil)) != asset.SHA256 || ctx.Err() != nil {
		return nil, errors.New("invalid update")
	}
	if err = os.Rename(part, dest); err != nil {
		return nil, err
	}
	result["ready"] = true
	updateStatus(result, "update.ready", m.Version)
	return result, nil
}
