package identity

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"time"
)

// Guard implements the SSRF protection required before any user-supplied URL is fetched.
//
// The rule set, in order:
//  1. Only http and https are accepted.
//  2. Embedded credentials (user:pass@host) are rejected.
//  3. Only supported ports are accepted. The host must match the allowlist unless
//     public-host access is enabled.
//  4. Every resolved IP must be public unless the host is an exact allowlist entry
//     that the operator deliberately trusted.
//
// Redirects are re-validated per hop by the caller (see Resolver), so a public host
// cannot bounce the request into an internal network.
var (
	// ErrBlockedScheme means the URL used a scheme other than http/https.
	ErrBlockedScheme = errors.New("blocked: unsupported scheme")
	// ErrBlockedCredentials means the URL carried userinfo.
	ErrBlockedCredentials = errors.New("blocked: url must not contain credentials")
	// ErrBlockedHost means the host is not on the fetch allowlist.
	ErrBlockedHost = errors.New("blocked: host is not on the fetch allowlist")
	// ErrBlockedAddress means the host resolved to a non-public address.
	ErrBlockedAddress = errors.New("blocked: host resolves to a non-public address")
	// ErrBlockedPort means the port is outside the allowed set.
	ErrBlockedPort = errors.New("blocked: port is not allowed")
)

// Guard validates outbound URLs against the SSRF policy.
type Guard struct {
	allowlist          []string
	allowAnyPublicHost bool
	lookupIPAddr       func(context.Context, string) ([]net.IPAddr, error)
}

// NewGuard builds a Guard that only accepts hosts matched by the allowlist.
func NewGuard(allowlist []string) *Guard {
	return NewGuardWithOptions(allowlist, false)
}

// NewGuardWithOptions optionally accepts unlisted hosts that resolve only to public IPs.
// Patterns beginning with "." match a domain suffix. Other entries match a host or
// host:port exactly and preserve the operator's ability to trust an internal host.
func NewGuardWithOptions(allowlist []string, allowAnyPublicHost bool) *Guard {
	cleaned := make([]string, 0, len(allowlist))
	for _, entry := range allowlist {
		entry = strings.ToLower(strings.TrimSpace(entry))
		if entry != "" {
			cleaned = append(cleaned, entry)
		}
	}
	return &Guard{
		allowlist:          cleaned,
		allowAnyPublicHost: allowAnyPublicHost,
		lookupIPAddr:       net.DefaultResolver.LookupIPAddr,
	}
}

// NewTransport builds an http.Transport whose dialer re-applies the guard policy at
// connection time and pins the socket to an approved address.
//
// Pinning closes the DNS-rebinding gap: without it, a host that passes Check can answer
// the guard's lookup with a public address and the transport's lookup with 127.0.0.1.
// Every component that fetches user-supplied URLs should use this transport.
func (g *Guard) NewTransport(timeout time.Duration) *http.Transport {
	dialer := &net.Dialer{Timeout: timeout}
	return &http.Transport{
		MaxIdleConns:        32,
		MaxIdleConnsPerHost: 8,
		IdleConnTimeout:     60 * time.Second,
		TLSClientConfig:     tlsConfig(),
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, fmt.Errorf("dial %s: %w", addr, err)
			}
			ips, err := g.ResolveHost(ctx, host, port)
			if err != nil {
				return nil, err
			}
			var lastErr error
			for _, ip := range ips {
				conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
				if err == nil {
					return conn, nil
				}
				lastErr = err
			}
			if lastErr == nil {
				lastErr = fmt.Errorf("dial %s: no usable address", host)
			}
			return nil, lastErr
		},
	}
}

// tlsConfig returns the pool of CAs trusted for Pod fetches.
//
// A local dev provider serves https with a self-signed certificate. Go on Windows
// reads roots from the system store and ignores SSL_CERT_FILE, so the file named by
// CHAINIFY_EXTRA_CA_FILE is loaded explicitly. When the variable is unset the
// returned config uses the system pool, so production behaviour is unchanged.
func tlsConfig() *tls.Config {
	path := strings.TrimSpace(os.Getenv("CHAINIFY_EXTRA_CA_FILE"))
	if path == "" {
		return &tls.Config{MinVersion: tls.VersionTLS12}
	}

	pem, err := os.ReadFile(path)
	if err != nil {
		// Fail loud rather than silently falling back to the system pool: a silent
		// fallback looks like a provider outage instead of a misconfiguration.
		panic(fmt.Sprintf("CHAINIFY_EXTRA_CA_FILE %q: %v", path, err))
	}
	pool, err := x509.SystemCertPool()
	if err != nil || pool == nil {
		pool = x509.NewCertPool()
	}
	if !pool.AppendCertsFromPEM(pem) {
		panic(fmt.Sprintf("CHAINIFY_EXTRA_CA_FILE %q: no PEM certificates found", path))
	}
	return &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: pool}
}

// Check validates raw and returns the parsed URL. It performs DNS resolution, so callers
// should treat it as a network call.
func (g *Guard) Check(ctx context.Context, raw string) (*url.URL, error) {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return nil, fmt.Errorf("parse url: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return nil, ErrBlockedScheme
	}
	if parsed.User != nil {
		return nil, ErrBlockedCredentials
	}

	hostname := parsed.Hostname()
	port := parsed.Port()
	if port == "" {
		if parsed.Scheme == "https" {
			port = "443"
		} else {
			port = "80"
		}
	}
	explicit, err := g.checkHost(hostname, port)
	if err != nil {
		return nil, err
	}

	// An explicitly allowlisted host is trusted to live where the operator put it, so a
	// deliberately named internal host stays reachable without weakening the public path.
	if explicit {
		return parsed, nil
	}
	if _, err := g.resolveAddresses(ctx, hostname, false); err != nil {
		return nil, err
	}
	return parsed, nil
}

// AllowAddress reports whether ip may be contacted for host:port under this policy.
func (g *Guard) AllowAddress(hostname, port string, ip net.IP) bool {
	explicit, err := g.checkHost(hostname, port)
	return err == nil && (explicit || !isNonPublic(ip))
}

// ResolveHost performs the lookup used by the transport and fails if any address
// violates the policy, including when a fresh DNS answer differs from Check's.
func (g *Guard) ResolveHost(ctx context.Context, hostname, port string) ([]net.IP, error) {
	explicit, err := g.checkHost(hostname, port)
	if err != nil {
		return nil, err
	}
	return g.resolveAddresses(ctx, hostname, explicit)
}

func (g *Guard) checkHost(hostname, port string) (explicit bool, err error) {
	if hostname == "" {
		return false, ErrBlockedHost
	}
	if !allowedPort(port) {
		return false, ErrBlockedPort
	}
	explicit, suffix := g.match(strings.ToLower(hostname), port)
	if !explicit && !suffix && !g.allowAnyPublicHost {
		return false, ErrBlockedHost
	}
	return explicit, nil
}

func (g *Guard) resolveAddresses(ctx context.Context, hostname string, explicit bool) ([]net.IP, error) {
	addrs, err := g.lookupIPAddr(ctx, hostname)
	if err != nil {
		return nil, fmt.Errorf("resolve %s: %w", hostname, err)
	}
	if len(addrs) == 0 {
		return nil, fmt.Errorf("%w: no addresses for %s", ErrBlockedAddress, hostname)
	}
	out := make([]net.IP, 0, len(addrs))
	for _, addr := range addrs {
		if !explicit && isNonPublic(addr.IP) {
			return nil, fmt.Errorf("%w (%s)", ErrBlockedAddress, addr.IP)
		}
		out = append(out, addr.IP)
	}
	return out, nil
}

// match reports whether host:port is explicitly allowlisted, and whether host matches a
// domain-suffix pattern.
func (g *Guard) match(hostname, port string) (explicit, suffix bool) {
	withPort := hostname + ":" + port
	for _, entry := range g.allowlist {
		if strings.HasPrefix(entry, ".") {
			if hostname == entry[1:] || strings.HasSuffix(hostname, entry) {
				suffix = true
			}
			continue
		}
		if entry == withPort || entry == hostname {
			explicit = true
		}
	}
	return explicit, suffix
}

func allowedPort(port string) bool {
	switch port {
	case "80", "443", "3000", "3001", "8080", "8443", "13000", "13001", "13002":
		return true
	default:
		return false
	}
}

// These special-purpose prefixes need separate checks because Go's IsGlobalUnicast
// includes addresses that are reserved, translated, or intended for internal networks.
var nonPublicPrefixes = [...]netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001::/23"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("3fff::/20"),
}

var ipv6GlobalUnicast = netip.MustParsePrefix("2000::/3")

// isNonPublic reports whether ip may only be reached through an exact allowlist entry.
func isNonPublic(ip net.IP) bool {
	addr, valid := netip.AddrFromSlice(ip)
	if !valid {
		return true
	}
	addr = addr.Unmap()
	if !addr.IsGlobalUnicast() || addr.IsPrivate() {
		return true
	}
	if addr.Is6() && !ipv6GlobalUnicast.Contains(addr) {
		return true
	}
	for _, prefix := range nonPublicPrefixes {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}
