package main

import (
	"os"
	"strings"
)

func defaultGateways(ipv4, ipv6 string) []string {
	var keys []string
	for _, line := range strings.Split(ipv4, "\n") {
		f := strings.Fields(line)
		if len(f) >= 8 && f[1] == "00000000" && f[7] == "00000000" && uplink(f[0]) {
			keys = append(keys, "4/"+f[0]+"/"+f[2]+"/"+f[6])
		}
	}
	zero := "00000000000000000000000000000000"
	for _, line := range strings.Split(ipv6, "\n") {
		f := strings.Fields(line)
		if len(f) >= 10 && f[0] == zero && f[1] == "00" && f[9] != "lo" && uplink(f[9]) {
			keys = append(keys, "6/"+f[9]+"/"+f[4]+"/"+f[5])
		}
	}
	return keys
}

func gatewayKeys() []string {
	v4, _ := os.ReadFile("/proc/net/route")
	v6, _ := os.ReadFile("/proc/net/ipv6_route")
	return defaultGateways(string(v4), string(v6))
}
