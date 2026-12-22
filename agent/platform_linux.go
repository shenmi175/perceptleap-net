package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func platform() error {
	uid := os.Getuid()
	socket := "/run/perceptleap-net/engine.sock"
	endpoint := fmt.Sprintf("/run/isletlink-agent-%d/v1.sock", uid)
	dir := fmt.Sprintf("/var/lib/isletlink-agent-%d", uid)
	e := engine{cli: "/opt/perceptleap-net/engine/tailscale", siteFile: "/etc/perceptleap-net/site.json"}
	nas := len(os.Args) > 1 && os.Args[1] == "container"
	if len(os.Args) > 1 && os.Args[1] == "container-status" {
		return printStatus("/tmp/isletlink/v1.sock")
	}
	if nas {
		socket = "/tmp/engine.sock"
		endpoint = "/tmp/isletlink/v1.sock"
		dir = "/state/isletlink"
		e.cli = "/usr/local/bin/tailscale"
		e.server = os.Getenv("CONTROL_URL")
	}
	if len(os.Args) > 1 && os.Args[1] == "status" {
		return printStatus(endpoint)
	}
	owner, _ := os.ReadFile("/var/lib/perceptleap-net-owner")
	if !nas && (uid == 0 || strings.TrimSpace(string(owner)) != fmt.Sprint(uid)) {
		return fmt.Errorf("use the designated operator account")
	}
	syscall.Umask(0077)
	if err := os.MkdirAll(filepath.Dir(endpoint), 0700); err != nil {
		return err
	}
	e.socket = socket
	e.fetch = localAPI(socket)
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()
	listener, err := unixListener(endpoint)
	if err != nil {
		return err
	}
	return serve(ctx, e, dir, listener, nas)
}
func unixListener(path string) (net.Listener, error) {
	if info, err := os.Lstat(path); err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			return nil, fmt.Errorf("occupied")
		}
		c, err := net.DialTimeout("unix", path, time.Second)
		if err == nil {
			c.Close()
			return nil, fmt.Errorf("already running")
		}
		os.Remove(path)
	}
	l, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	if err = os.Chmod(path, 0600); err != nil {
		l.Close()
		return nil, err
	}
	return l, nil
}
func localAPI(socket string) func(context.Context, string, any) error {
	client := http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return func(ctx context.Context, name string, dest any) error {
		req, err := http.NewRequestWithContext(ctx, "GET", "http://local-tailscaled.sock/localapi/v0/"+name, nil)
		if err != nil {
			return err
		}
		res, err := client.Do(req)
		if err != nil {
			return err
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			return fmt.Errorf("engine status %d", res.StatusCode)
		}
		return json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(dest)
	}
}
func resources(ctx context.Context) (string, bool) {
	var battery bool
	files, _ := filepath.Glob("/sys/class/power_supply/*/status")
	for _, f := range files {
		b, _ := os.ReadFile(f)
		if strings.TrimSpace(string(b)) == "Discharging" {
			battery = true
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/nmcli", "-t", "-f", "GENERAL.STATE,GENERAL.METERED", "device", "show")
	cmd.Env = append(os.Environ(), "LC_ALL=C")
	out, _ := cmd.Output()
	cost := "unknown"
	for _, block := range strings.Split(string(out), "GENERAL.STATE:100 ")[1:] {
		if strings.Contains(block, "GENERAL.METERED:yes") {
			return "metered", battery
		}
		if strings.Contains(block, "GENERAL.METERED:no") {
			cost = "free"
		}
	}
	return cost, battery
}
func connect(endpoint string) (net.Conn, error) {
	return net.DialTimeout("unix", endpoint, time.Second)
}

func watchLock(ctx context.Context) {
	for ctx.Err() == nil {
		c, cancel := context.WithTimeout(ctx, 3*time.Second)
		get := func(action, id, prop string) string {
			b, _ := exec.CommandContext(c, "/usr/bin/loginctl", action, id, "--property="+prop, "--value").Output()
			return strings.TrimSpace(string(b))
		}
		id := get("show-user", fmt.Sprint(os.Getuid()), "Display")
		if id != "" {
			switch get("show-session", id, "LockedHint") {
			case "yes":
				setLocked(true)
			case "no":
				setLocked(false)
			}
		} else {
			setLocked(false)
		}
		cancel()
		select {
		case <-ctx.Done():
			return
		case <-time.After(15 * time.Second):
		}
	}
}
