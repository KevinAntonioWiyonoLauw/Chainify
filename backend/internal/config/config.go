// Package config loads the Chainify API service configuration from the environment.
//
// The service holds no session tokens, Pod data, or business catalog. The optional
// proxy signing key is loaded at startup and is never returned in API responses.
package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

const DefaultDiscoveryMaxParticipants = 24
const DefaultDiscoveryRateLimit = 30

// Config is the resolved runtime configuration for the API service.
type Config struct {
	// Addr is the listen address, e.g. ":8080".
	Addr string

	// AllowedOrigins is the browser origin allowlist for CORS. Never "*" in production.
	AllowedOrigins []string

	// FetchAllowlist holds host patterns the WebID resolver may reach.
	// Entries beginning with "." match as a domain suffix (".solidcommunity.net").
	// Any other entry must match host, or host:port, exactly ("css:3000").
	FetchAllowlist []string

	// AllowAnyPublicHost permits unlisted hosts that resolve only to public addresses.
	AllowAnyPublicHost bool

	// FetchTimeout bounds a single outbound WebID fetch.
	FetchTimeout time.Duration

	// MaxProfileBytes caps how much of a remote profile document is read.
	MaxProfileBytes int64

	// DiscoveryParticipants is the node's default participant directory: the public
	// index URLs that /api/discovery/query reads when the caller names none. It holds
	// only addresses, never listings, so the node still keeps no business catalog.
	DiscoveryParticipants    []string
	DiscoveryMaxParticipants int
	DiscoveryRateLimit       int
	DiscoveryProxySecret     string

	// RegistryFile stores only public index addresses.
	RegistryFile string

	// LogLevel is "debug", "info", or "error".
	LogLevel string
}

// Load reads configuration from the environment and validates it.
func Load() (Config, error) {
	allowAnyPublicHost, err := strconv.ParseBool(envOr("WEBID_ALLOW_ANY_PUBLIC_HOST", "true"))
	if err != nil {
		return Config{}, fmt.Errorf("WEBID_ALLOW_ANY_PUBLIC_HOST must be a boolean: %w", err)
	}

	cfg := Config{
		Addr:               ":" + envOr("API_PORT", "13001"),
		AllowedOrigins:     splitList(envOr("ALLOWED_ORIGINS", "http://localhost:13000")),
		FetchAllowlist:     splitList(envOr("WEBID_FETCH_ALLOWLIST", ".solidcommunity.net,.inrupt.net,.solidweb.org,.solidweb.me,.inrupt.com")),
		AllowAnyPublicHost: allowAnyPublicHost,
		FetchTimeout:       time.Duration(envInt("FETCH_TIMEOUT_MS", 8000)) * time.Millisecond,
		MaxProfileBytes:    int64(envInt("MAX_PROFILE_BYTES", 1<<20)),

		DiscoveryParticipants:    splitList(os.Getenv("DISCOVERY_PARTICIPANTS")),
		DiscoveryMaxParticipants: envInt("DISCOVERY_MAX_PARTICIPANTS", DefaultDiscoveryMaxParticipants),
		DiscoveryRateLimit:       envInt("DISCOVERY_RATE_LIMIT_PER_MINUTE", DefaultDiscoveryRateLimit),
		DiscoveryProxySecret:     strings.TrimSpace(os.Getenv("DISCOVERY_PROXY_SECRET")),
		RegistryFile:             envOr("REGISTRY_FILE", "data/registry.json"),

		LogLevel: strings.ToLower(envOr("LOG_LEVEL", "info")),
	}

	if len(cfg.AllowedOrigins) == 0 {
		return Config{}, fmt.Errorf("ALLOWED_ORIGINS must list at least one origin")
	}
	for _, origin := range cfg.AllowedOrigins {
		if origin == "*" {
			return Config{}, fmt.Errorf("ALLOWED_ORIGINS must not be '*': the API reflects credentials-bearing origins")
		}
	}
	if len(cfg.FetchAllowlist) == 0 {
		return Config{}, fmt.Errorf("WEBID_FETCH_ALLOWLIST must list at least one host pattern")
	}
	if raw, set := os.LookupEnv("REGISTRY_FILE"); set && strings.TrimSpace(raw) == "" {
		return Config{}, fmt.Errorf("REGISTRY_FILE must not be empty")
	}
	if cfg.FetchTimeout <= 0 {
		return Config{}, fmt.Errorf("FETCH_TIMEOUT_MS must be positive")
	}
	if cfg.MaxProfileBytes <= 0 {
		return Config{}, fmt.Errorf("MAX_PROFILE_BYTES must be positive")
	}
	if cfg.DiscoveryMaxParticipants < 1 || cfg.DiscoveryMaxParticipants > 256 {
		return Config{}, fmt.Errorf("DISCOVERY_MAX_PARTICIPANTS must be between 1 and 256")
	}
	if cfg.DiscoveryRateLimit < 1 {
		return Config{}, fmt.Errorf("DISCOVERY_RATE_LIMIT_PER_MINUTE must be positive")
	}
	if cfg.DiscoveryProxySecret != "" && len(cfg.DiscoveryProxySecret) < 32 {
		return Config{}, fmt.Errorf("DISCOVERY_PROXY_SECRET must be at least 32 bytes")
	}
	return cfg, nil
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	return n
}

func splitList(raw string) []string {
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}
