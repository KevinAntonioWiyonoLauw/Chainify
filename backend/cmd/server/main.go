// Command server runs the Chainify API service.
//
// Phase 1 role: resolve a WebID into its Pod storage location and issuer, report health,
// and probe Pod reachability. It holds no session tokens and no Pod contents, so a
// compromise of this process does not expose any owner's private data.
package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/chainify/backend/internal/config"
	"github.com/chainify/backend/internal/httpapi"
	"github.com/chainify/backend/internal/identity"
	"github.com/chainify/backend/internal/logging"
	"github.com/chainify/backend/internal/pod"
	"github.com/chainify/backend/internal/registry"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "chainify-api: %v\n", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}

	logger := logging.New(os.Stdout, cfg.LogLevel)
	logger.Info("starting chainify-api",
		"addr", cfg.Addr,
		"origins", cfg.AllowedOrigins,
		"fetchAllowlist", cfg.FetchAllowlist,
		"allowAnyPublicHost", cfg.AllowAnyPublicHost,
	)

	guard := identity.NewGuardWithOptions(cfg.FetchAllowlist, cfg.AllowAnyPublicHost)
	resolver := identity.NewResolver(guard, cfg.MaxProfileBytes, cfg.FetchTimeout)
	prober := pod.NewProber(guard, cfg.FetchTimeout)

	participants, err := registry.Load(cfg.RegistryFile)
	if err != nil {
		return fmt.Errorf("load participant registry: %w", err)
	}
	server := httpapi.New(cfg, logger, resolver, prober, participants)

	httpServer := &http.Server{
		Addr:              cfg.Addr,
		Handler:           server.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       90 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}

	// Shut down on SIGINT/SIGTERM so `docker compose down` and Ctrl-C stay clean.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		logger.Info("listening", "addr", cfg.Addr)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case err := <-errCh:
		return fmt.Errorf("serve: %w", err)
	case <-ctx.Done():
		logger.Info("shutdown requested")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		return fmt.Errorf("shutdown: %w", err)
	}
	logger.Info("stopped cleanly")
	return nil
}
