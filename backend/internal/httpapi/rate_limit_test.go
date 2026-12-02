package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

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
