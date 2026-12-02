package httpapi

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

const testProxySecret = "test-only-proxy-signing-key-1234567890"

func TestProxyClientSignatureMatchesFrontend(t *testing.T) {
	now := time.Unix(1700000000, 0)
	req := httptest.NewRequest(http.MethodPost, "/api/discovery/query", nil)
	req.RemoteAddr = "192.0.2.30:8000"
	req.Header.Set(proxyIPHeader, "192.0.2.15")
	req.Header.Set(proxyTimeHeader, strconv.FormatInt(now.Unix(), 10))
	req.Header.Set(proxyMACHeader, "71719ecc8550794db641e6ade45c7aae86f6d903be473a0d6e42ffb96c93ce92")
	if got := rateClient(req, testProxySecret, now); got != "192.0.2.15" {
		t.Fatalf("signed proxy client = %s", got)
	}
	if got := rateClient(req, testProxySecret, now.Add(time.Minute)); got != "192.0.2.30" {
		t.Fatalf("old signed proxy client = %s", got)
	}
	req.URL.Path = "/api/registry/register"
	if got := rateClient(req, testProxySecret, now); got != "192.0.2.30" {
		t.Fatalf("reused signature on another route = %s", got)
	}
}

func TestDiscoveryAndRegistryShareLimitPerConnectingClient(t *testing.T) {
	s := newTestServer(t)
	s.discoveryLimit.limit = 2
	handler := s.Handler()
	send := func(path, remote, forwarded string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader("{}"))
		req.RemoteAddr = remote
		req.Header.Set("X-Forwarded-For", forwarded)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}
	a := "192.0.2.15:1234"
	if rec := send("/api/discovery/query", a, ""); rec.Code == http.StatusTooManyRequests {
		t.Fatal("first discovery request was rate-limited")
	}
	if rec := send("/api/registry/register", a, ""); rec.Code == http.StatusTooManyRequests {
		t.Fatal("first registry request was rate-limited")
	}
	rec := send("/api/registry/register", "192.0.2.15:1235", "192.0.2.20")
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" ||
		decodeError(t, rec).Error != "rate_limited" {
		t.Fatalf("over limit = %d, %s", rec.Code, rec.Body)
	}
	if rec := send("/api/discovery/query", "192.0.2.16:1234", ""); rec.Code == http.StatusTooManyRequests {
		t.Fatal("different client was rate-limited")
	}
}

func TestRateLimitResetsAtWindowEnd(t *testing.T) {
	limiter := &rateLimiter{limit: 1, windows: make(map[string]rateWindowState)}
	now := time.Now()
	if first, second, reset := limiter.take("client", now), limiter.take("client", now), limiter.take("client", now.Add(rateWindow)); first != 0 || second <= 0 || reset != 0 {
		t.Fatalf("first = %v, second = %v, reset = %v", first, second, reset)
	}
}

func TestRateLimiterSeparatesSignedClientsBehindOneProxy(t *testing.T) {
	s := newTestServer(t)
	s.cfg.DiscoveryProxySecret = testProxySecret
	s.discoveryLimit.limit = 1
	handler := s.Handler()
	send := func(path, clientIP string, signed bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader("{}"))
		req.RemoteAddr = "192.0.2.30:8000"
		req.Header.Set(proxyIPHeader, clientIP)
		timestamp := strconv.FormatInt(time.Now().Unix(), 10)
		req.Header.Set(proxyTimeHeader, timestamp)
		if signed {
			mac := hmac.New(sha256.New, []byte(testProxySecret))
			_, _ = mac.Write([]byte(strings.Join([]string{timestamp, req.Method, path, clientIP}, "\n")))
			req.Header.Set(proxyMACHeader, hex.EncodeToString(mac.Sum(nil)))
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}
	discovery, register := "/api/discovery/query", "/api/registry/register"
	a, b := "192.0.2.15", "2001:db8::20"
	if rec := send(discovery, a, true); rec.Code == http.StatusTooManyRequests {
		t.Fatal("first signed client request was rate-limited")
	}
	rec := send(register, a, true)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("quota should be shared across routes: %d, %s", rec.Code, rec.Body)
	}
	if rec := send(discovery, b, true); rec.Code == http.StatusTooManyRequests {
		t.Fatal("second signed client incorrectly shared the first client's quota")
	}
	if rec := send(discovery, a, false); rec.Code == http.StatusTooManyRequests {
		t.Fatal("unsigned address should use the socket peer's separate quota")
	}
	if rec := send(discovery, "192.0.2.99", false); rec.Code != http.StatusTooManyRequests {
		t.Fatal("changing an unsigned address should not bypass the peer's quota")
	}
}
