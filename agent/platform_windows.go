package main

import (
	"context"
	"encoding/json"
	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"golang.org/x/sys/windows/svc"

	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const pipe = `\\.\pipe\IsletLink.Agent.v1`

func backgroundCommand(ctx context.Context, name string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	return cmd
}

type service struct{}

func platform() error {
	if len(os.Args) > 1 && os.Args[1] == "status" {
		return printStatus(pipe)
	}
	return svc.Run("IsletLinkAgent", service{})
}
func (service) Execute(_ []string, in <-chan svc.ChangeRequest, out chan<- svc.Status) (bool, uint32) {
	out <- svc.Status{State: svc.StartPending}
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\PerceptLeapNet`, registry.QUERY_VALUE)
	if err != nil {
		return false, 1
	}
	sid, _, err := key.GetStringValue("AgentOwner")
	key.Close()
	if err != nil {
		return false, 2
	}
	owner, err := windows.StringToSid(sid)
	if err != nil {
		return false, 3
	}
	listener, err := winio.ListenPipe(pipe, &winio.PipeConfig{SecurityDescriptor: "D:P(D;;GA;;;NU)(A;;GA;;;SY)(A;;GRGW;;;" + owner.String() + ")"})
	if err != nil {
		return false, 4
	}
	exe, _ := os.Executable()
	root := filepath.Dir(exe)
	e := engine{cli: filepath.Join(root, "tailscale.exe"), siteFile: filepath.Join(root, "site.json")}
	e.fetch = func(ctx context.Context, kind string, v any) error {
		args := []string{"status", "--json"}
		if kind == "prefs" {
			args = []string{"debug", "prefs"}
		}
		b, err := e.command(ctx, args...).Output()
		if err != nil {
			return err
		}
		return json.Unmarshal(b, v)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- serve(ctx, e, filepath.Join(root, "agent-state"), listener, false) }()
	running := svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown | svc.AcceptSessionChange | svc.AcceptPowerEvent}
	out <- running
	for {
		select {
		case err := <-done:
			if err != nil {
				return false, 5
			}
			return false, 0
		case r := <-in:
			switch r.Cmd {
			case svc.Stop, svc.Shutdown:
				out <- svc.Status{State: svc.StopPending}
				cancel()
				<-done
				return false, 0
			case svc.PowerEvent:
				// PBT_APMRESUMEAUTOMATIC and PBT_APMRESUMESUSPEND.
				if r.EventType == 18 || r.EventType == 7 {
					resumeEngine()
				}
			case svc.SessionChange:
				if r.EventType == 7 || r.EventType == 8 {
					setLocked(r.EventType == 7)
				}
			case svc.Interrogate:
				out <- running
			}
		}
	}
}
func resources(ctx context.Context) (string, bool) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	exe := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	b, _ := backgroundCommand(ctx, exe, "-NoProfile", "-NonInteractive", "-Command", `Add-Type -AssemblyName System.Windows.Forms;[Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus.ToString();[Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]::GetInternetConnectionProfile().GetConnectionCost().NetworkCostType.ToString()`).Output()
	text := string(b)
	cost := "unknown"
	if strings.Contains(text, "Unrestricted") {
		cost = "free"
	} else if strings.Contains(text, "Fixed") || strings.Contains(text, "Variable") {
		cost = "metered"
	}
	return cost, strings.Contains(text, "Offline")
}
func connect(endpoint string) (net.Conn, error) {
	d := time.Second
	return winio.DialPipe(endpoint, &d)
}
func watchLock(context.Context) {} // SCM supplies session change notifications.

func resolverReady() bool {
	manager, err := windows.OpenSCManager(nil, nil, windows.SC_MANAGER_CONNECT)
	if err != nil {
		return false
	}
	defer windows.CloseServiceHandle(manager)
	name, _ := windows.UTF16PtrFromString("Dnscache")
	handle, err := windows.OpenService(manager, name, windows.SERVICE_QUERY_STATUS)
	if err != nil {
		return false
	}
	defer windows.CloseServiceHandle(handle)
	var state windows.SERVICE_STATUS
	return windows.QueryServiceStatus(handle, &state) == nil && state.CurrentState == windows.SERVICE_RUNNING
}

// Restart only the bundled service. Never change adapter DNS or reset the host network.
func restartDNS(ctx context.Context) error {
	exe := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	self, err := os.Executable()
	if err != nil {
		return err
	}
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Services\Tailscale`, registry.QUERY_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	image, _, err := key.GetStringValue("ImagePath")
	if err != nil || !strings.EqualFold(image, `"`+filepath.Join(filepath.Dir(self), "tailscaled.exe")+`"`) {
		return os.ErrPermission
	}
	return backgroundCommand(ctx, exe, "-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'
 if ((Get-Service Dnscache).Status -ne 'Running') { exit 1 }
 if ((Get-Service Tailscale).Status -ne 'Running') { exit 1 }
 Restart-Service -Name Tailscale`).Run()
}

func noFragment(c net.Conn) bool {
	raw, e := c.(*net.UDPConn).SyscallConn()
	if e != nil {
		return false
	}
	var err error
	// IP_DONTFRAGMENT on Winsock.
	return raw.Control(func(fd uintptr) { err = windows.SetsockoptInt(windows.Handle(fd), windows.IPPROTO_IP, 14, 1) }) == nil && err == nil
}
