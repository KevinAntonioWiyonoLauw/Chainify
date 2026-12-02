package identity

import (
	"context"
	"errors"
	"net"
	"testing"
	"time"
)

// testGuard uses an allowlist that contains only exact hosts and domain suffixes, so no
// test case performs real network I/O against an unowned host.
func testGuard() *Guard {
	return NewGuard([]string{
		"css", "css:3000", "localhost", "localhost:3000",
		"127.0.0.1", "127.0.0.1:3000",
		".solidcommunity.net",
	})
}

func TestCheckRejectsNonHTTPSchemes(t *testing.T) {
	g := testGuard()
	for _, raw := range []string{
		"file:///etc/passwd",
		"ftp://localhost/pod",
		"gopher://localhost/",
		"javascript:alert(1)",
	} {
		if _, err := g.Check(context.Background(), raw); !errors.Is(err, ErrBlockedScheme) {
			t.Errorf("Check(%q) err = %v, want ErrBlockedScheme", raw, err)
		}
	}
}

func TestCheckRejectsUserinfo(t *testing.T) {
	g := testGuard()
	_, err := g.Check(context.Background(), "http://user:secret@localhost:3000/profile/card#me")
	if !errors.Is(err, ErrBlockedCredentials) {
		t.Fatalf("err = %v, want ErrBlockedCredentials", err)
	}
}

func TestCheckRejectsHostsOutsideAllowlist(t *testing.T) {
	g := testGuard()
	for _, raw := range []string{
		"http://169.254.169.254/latest/meta-data/",
		"http://internal-service:8080/admin",
		"http://example.com/profile/card#me",
	} {
		if _, err := g.Check(context.Background(), raw); !errors.Is(err, ErrBlockedHost) {
			t.Errorf("Check(%q) err = %v, want ErrBlockedHost", raw, err)
		}
	}
}

func TestPublicHostPolicyAppliesToCheckAndDialResolution(t *testing.T) {
	tests := []struct {
		name        string
		allowPublic bool
		host        string
		port        string
		addresses   []string
		wantErr     error
	}{
		{"unlisted public host", true, "provider.example", "443", []string{"8.8.8.8", "2606:4700::1111"}, nil},
		{"unlisted host in strict mode", false, "provider.example", "443", []string{"8.8.8.8"}, ErrBlockedHost},
		{"private IP", true, "provider.example", "443", []string{"10.0.0.5"}, ErrBlockedAddress},
		{"loopback IP", true, "provider.example", "443", []string{"127.0.0.1"}, ErrBlockedAddress},
		{"link-local IP", true, "provider.example", "443", []string{"169.254.1.1"}, ErrBlockedAddress},
		{"carrier-grade NAT IP", true, "provider.example", "443", []string{"100.64.0.1"}, ErrBlockedAddress},
		{"mixed DNS answer", true, "provider.example", "443", []string{"8.8.8.8", "fd00::1"}, ErrBlockedAddress},
		{"IPv4-mapped loopback", true, "provider.example", "443", []string{"::ffff:127.0.0.1"}, ErrBlockedAddress},
		{"empty DNS answer", true, "provider.example", "443", nil, ErrBlockedAddress},
		{"suffix in strict mode", false, "pod.solidcommunity.net", "443", []string{"8.8.8.8"}, nil},
		{"suffix with internal IP", true, "pod.solidcommunity.net", "443", []string{"127.0.0.1"}, ErrBlockedAddress},
		{"exact internal host", true, "local-pod.example", "443", []string{"127.0.0.1"}, nil},
		{"disallowed port", true, "provider.example", "6379", []string{"8.8.8.8"}, ErrBlockedPort},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			g := NewGuardWithOptions([]string{".solidcommunity.net", "local-pod.example:443"}, tt.allowPublic)
			var addresses []net.IPAddr
			for _, address := range tt.addresses {
				addresses = append(addresses, net.IPAddr{IP: net.ParseIP(address)})
			}
			g.lookupIPAddr = func(_ context.Context, host string) ([]net.IPAddr, error) {
				if errors.Is(tt.wantErr, ErrBlockedHost) || errors.Is(tt.wantErr, ErrBlockedPort) {
					t.Fatalf("DNS lookup for rejected host or port: %s", host)
				}
				return addresses, nil
			}

			ctx := context.Background()
			raw := "https://" + net.JoinHostPort(tt.host, tt.port) + "/profile/card#me"
			if _, err := g.Check(ctx, raw); !errors.Is(err, tt.wantErr) {
				t.Errorf("Check(%q) error = %v, want %v", raw, err, tt.wantErr)
			}
			ips, err := g.ResolveHost(ctx, tt.host, tt.port)
			if !errors.Is(err, tt.wantErr) {
				t.Errorf("ResolveHost(%q, %q) error = %v, want %v", tt.host, tt.port, err, tt.wantErr)
			}
			if tt.wantErr != nil && len(ips) != 0 {
				t.Errorf("ResolveHost returned dial addresses for a rejected host: %v", ips)
			}
			if tt.wantErr == nil && len(ips) != len(addresses) {
				t.Errorf("ResolveHost returned %d addresses, want %d", len(ips), len(addresses))
			}
			if len(addresses) == 1 {
				if got := g.AllowAddress(tt.host, tt.port, addresses[0].IP); got != (tt.wantErr == nil) {
					t.Errorf("AllowAddress = %v, want %v", got, tt.wantErr == nil)
				}
			}
		})
	}
}

func TestCheckRejectsDisallowedPorts(t *testing.T) {
	g := NewGuard([]string{"localhost"})
	_, err := g.Check(context.Background(), "http://localhost:6379/")
	if !errors.Is(err, ErrBlockedPort) {
		t.Fatalf("err = %v, want ErrBlockedPort", err)
	}
}

func TestCheckAcceptsExplicitLocalProvider(t *testing.T) {
	g := testGuard()
	u, err := g.Check(context.Background(), "http://localhost:3000/alice/profile/card#me")
	if err != nil {
		t.Fatalf("Check returned error for an explicitly allowlisted host: %v", err)
	}
	if u.Host != "localhost:3000" {
		t.Fatalf("host = %q, want localhost:3000", u.Host)
	}
}

func TestCheckMatchesDomainSuffixes(t *testing.T) {
	g := testGuard()
	explicit, suffix := g.match("pod.solidcommunity.net", "443")
	if explicit || !suffix {
		t.Fatalf("match = (%v, %v), want (false, true) for a subdomain", explicit, suffix)
	}

	explicit, suffix = g.match("solidcommunity.net", "443")
	if explicit || !suffix {
		t.Fatalf("match = (%v, %v), want the apex to match its own suffix", explicit, suffix)
	}

	if _, suffix = g.match("evilsolidcommunity.net", "443"); suffix {
		t.Fatal("suffix matched a domain that only shares a string ending")
	}
}

func TestIsNonPublicCoversInternalRanges(t *testing.T) {
	blocked := []string{
		"127.0.0.1", "10.0.0.5", "172.16.0.5", "192.168.1.5",
		"169.254.169.254", "0.0.0.0", "100.64.0.1", "224.0.0.1",
		"198.18.0.1", "192.0.2.1", "255.255.255.255",
		"::1", "fe80::1", "fd00::1", "2001:db8::1", "64:ff9b:1::1",
	}
	for _, raw := range blocked {
		ip := net.ParseIP(raw)
		if ip == nil {
			t.Fatalf("invalid test IP %q", raw)
		}
		if !isNonPublic(ip) {
			t.Errorf("isNonPublic(%s) = false, want true", raw)
		}
	}

	if isNonPublic(net.ParseIP("8.8.8.8")) {
		t.Error("isNonPublic(8.8.8.8) = true, want false for a public address")
	}
	if isNonPublic(net.ParseIP("100.128.0.1")) {
		t.Error("100.128.0.1 is outside the CGNAT range and must not be blocked")
	}
}

func TestAllowAddressTrustsOnlyExactHosts(t *testing.T) {
	g := testGuard()
	// An exact host is operator configuration, so a private address is permitted.
	if !g.AllowAddress("localhost", "3000", net.ParseIP("127.0.0.1")) {
		t.Fatal("AllowAddress rejected an explicitly allowlisted host")
	}
	// A suffix match must never be allowed to rebind to loopback.
	if g.AllowAddress("pod.solidcommunity.net", "443", net.ParseIP("127.0.0.1")) {
		t.Fatal("AllowAddress allowed a suffix host to rebind to loopback")
	}
	if !g.AllowAddress("pod.solidcommunity.net", "443", net.ParseIP("8.8.8.8")) {
		t.Fatal("AllowAddress rejected a public address for a suffix host")
	}
}

func TestResolveHostAcceptsExplicitLocalProvider(t *testing.T) {
	g := testGuard()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	// localhost is explicitly allowlisted, so this is the positive control: the resolver
	// returns addresses and the transport may dial them.
	ips, err := g.ResolveHost(ctx, "localhost", "3000")
	if err != nil {
		t.Fatalf("ResolveHost(localhost) error = %v", err)
	}
	if len(ips) == 0 {
		t.Fatal("ResolveHost(localhost) returned no addresses")
	}
}

func TestNewTransportPinsTheDialerToThePolicy(t *testing.T) {
	g := testGuard()
	transport := g.NewTransport(500 * time.Millisecond)
	if transport == nil || transport.DialContext == nil {
		t.Fatal("NewTransport did not install a policy-aware DialContext")
	}
	// A host outside the allowlist must fail before any connection is attempted.
	_, err := transport.DialContext(context.Background(), "tcp", "internal-service:8080")
	if !errors.Is(err, ErrBlockedHost) {
		t.Fatalf("DialContext error = %v, want ErrBlockedHost", err)
	}
}
