package httpapi

import (
	"math"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"sync"
	"time"
)

const rateWindow = time.Minute
const maxRateClients = 4096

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
		retryAfter := l.take(rateClient(r), time.Now())
		if retryAfter > 0 {
			w.Header().Set("Retry-After", strconv.Itoa(int(math.Ceil(retryAfter.Seconds()))))
			writeError(w, r, s.logger, http.StatusTooManyRequests, "rate_limited",
				"Terlalu banyak permintaan. Coba lagi setelah batas waktu.", "")
			return
		}
		next.ServeHTTP(w, r)
	}
}

func rateClient(r *http.Request) string {
	// A direct client can set arbitrary forwarding headers. Key the limit by the socket peer.
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		if addr, err := netip.ParseAddr(host); err == nil {
			return addr.Unmap().WithZone("").String()
		}
	}
	return "unknown-client"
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
