package api

import (
	"maps"
	"net/netip"
	"strings"
)

// sharedAddresses is carrier-grade NAT space, which overlay networks also use.
// It is not public, and netip does not count it as private.
var sharedAddresses = netip.MustParsePrefix("100.64.0.0/10")

// withoutPrivateHost leaves the host out of an event's attributes when it names
// somewhere only the server's own network can reach. A public host stays, since
// it is what the owner would add to the image allowlist.
func withoutPrivateHost(attrs map[string]string) map[string]string {
	host, ok := attrs["host"]
	if !ok || !privateHost(host) {
		return attrs
	}
	kept := maps.Clone(attrs)
	delete(kept, "host")

	return kept
}

func privateHost(host string) bool {
	// A trailing dot names the same place, for an address as much as a name.
	host = strings.TrimSuffix(host, ".")
	if ip, err := netip.ParseAddr(host); err == nil {
		ip = ip.Unmap()

		return !ip.IsGlobalUnicast() || ip.IsPrivate() || sharedAddresses.Contains(ip)
	}
	name := strings.ToLower(host)
	for _, suffix := range []string{".local", ".localhost", ".internal", ".lan", ".home.arpa"} {
		if strings.HasSuffix(name, suffix) {
			return true
		}
	}

	return !strings.Contains(name, ".")
}
