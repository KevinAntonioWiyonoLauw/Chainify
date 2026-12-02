package httpapi

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"math"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"
)

const rateWindow = time.Minute
const maxRateClients = 4096
const proxyMaxClockSkew = 30

const (
	proxyIPHeader   = "X-Chainify-Client-IP"
	proxyTimeHeader = "X-Chainify-Proxy-Time"
	proxyMACHeader  = "X-Chainify-Proxy-Signature"
)

type rateWindowState struct {
	used  int
	until time.Time
}

type rateLimiter struct {
	mu      sync.Mutex
	windows map[string]rateWindowState
	limit   int
	sweepAt time.Time
}

func (l *rateLimiter) apply(s *Server, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		now := time.Now()
		retryAfter := l.take(rateClient(r, s.cfg.DiscoveryProxySecret, now), now)
		if retryAfter > 0 {
			w.Header().Set("Retry-After", strconv.Itoa(int(math.Ceil(retryAfter.Seconds()))))
			writeError(w, r, s.logger, http.StatusTooManyRequests, "rate_limited",
				"Terlalu banyak permintaan. Coba lagi setelah batas waktu.", "")
			return
		}
		next.ServeHTTP(w, r)
	}
}

func rateClient(r *http.Request, proxySecret string, now time.Time) string {
	if address, ok := signedProxyClient(r, proxySecret, now); ok {
		return address.Unmap().String()
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		if addr, err := netip.ParseAddr(host); err == nil {
			return addr.Unmap().WithZone("").String()
		}
	}
	return "unknown-client"
}

func signedProxyClient(r *http.Request, secret string, now time.Time) (netip.Addr, bool) {
	if len(secret) < 32 {
		return netip.Addr{}, false
	}
	ip := r.Header.Get(proxyIPHeader)
	address, err := netip.ParseAddr(ip)
	if err != nil || address.Zone() != "" {
		return netip.Addr{}, false
	}
	timestamp := r.Header.Get(proxyTimeHeader)
	seconds, err := strconv.ParseInt(timestamp, 10, 64)
	if err != nil || timestamp != strconv.FormatInt(seconds, 10) ||
		seconds < now.Unix()-proxyMaxClockSkew || seconds > now.Unix()+proxyMaxClockSkew {
		return netip.Addr{}, false
	}
	signature := r.Header.Get(proxyMACHeader)
	if len(signature) != sha256.Size*2 {
		return netip.Addr{}, false
	}
	presented, err := hex.DecodeString(signature)
	if err != nil {
		return netip.Addr{}, false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	// The Next.js proxy signs requests only on routes protected by this limiter.
	_, _ = mac.Write([]byte(strings.Join([]string{timestamp, r.Method, r.URL.Path, ip}, "\n")))
	return address, hmac.Equal(presented, mac.Sum(nil))
}

func (l *rateLimiter) take(client string, now time.Time) time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !now.Before(l.sweepAt) {
		for key, state := range l.windows {
			if !now.Before(state.until) {
				delete(l.windows, key)
			}
		}
		l.sweepAt = now.Add(rateWindow)
	}
	state, exists := l.windows[client]
	if !exists && len(l.windows) >= maxRateClients {
		return l.sweepAt.Sub(now)
	}
	if !now.Before(state.until) {
		state = rateWindowState{until: now.Add(rateWindow)}
	}
	if state.used >= l.limit {
		return state.until.Sub(now)
	}
	state.used++
	l.windows[client] = state
	return 0
}
