package main

import (
	"fmt"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Use IP Helper directly, without spawning a console process on every sample.
func gatewayKeys() []string {
	size := uint32(15 * 1024)
	for attempts := 0; attempts < 3 && size > 0 && size <= 4<<20; attempts++ {
		b := make([]byte, size)
		first := (*windows.IpAdapterAddresses)(unsafe.Pointer(&b[0]))
		err := windows.GetAdaptersAddresses(windows.AF_UNSPEC, windows.GAA_FLAG_INCLUDE_GATEWAYS, 0, first, &size)
		if err == windows.ERROR_BUFFER_OVERFLOW {
			continue
		}
		if err != nil {
			break
		}
		var out []string
		for a := first; a != nil; a = a.Next {
			if a.OperStatus != windows.IfOperStatusUp || !uplink(windows.UTF16PtrToString(a.FriendlyName)) {
				continue
			}
			for g := a.FirstGatewayAddress; g != nil; g = g.Next {
				if g.Address.Sockaddr == nil {
					continue
				}
				ip := g.Address.IP()
				if ip != nil && !ip.IsUnspecified() && !meshAddress(ip.String()) {
					out = append(out, fmt.Sprintf("%d/%s/%d/%d", a.Luid, ip, a.Ipv4Metric, a.Ipv6Metric))
				}
			}
		}
		return out
	}
	return nil
}
