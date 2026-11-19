# Windows GNU Make may have no sh on PATH; prefer Git for Windows' POSIX shell.
# No PATH fallback is needed on Unix, where /bin/sh is always available.
ifeq ($(OS),Windows_NT)
SHELL := C:/Program Files/Git/bin/sh.exe
else
SHELL := /bin/sh
endif

# Skip Git's shell directory conversion for absolute POSIX paths on Windows.
ifeq ($(OS),Windows_NT)
export MSYS_NO_PATHCONV := 1
export MSYS2_ARG_CONV_EXCL := *
endif

# Optional .env values are exported to locally-run frontend/backend processes.
# Docker Compose loads the same root .env itself.
-include .env
export

COMPOSE_DEV = docker compose -f infra/docker-compose.dev.yml
COMPOSE_PROD = docker compose -f infra/docker-compose.prod.yml
API_PORT ?= 13001
WEB_PORT ?= 13000
# Solid-OIDC needs crypto.subtle, so the browser origin must be https once it is
# not localhost. LAN_HOST is the certificate's subject.
LAN_HOST ?= localhost
NEXT_PUBLIC_API_BASE_URL ?= http://localhost:$(API_PORT)
NEXT_PUBLIC_APP_URL ?= https://$(LAN_HOST):$(WEB_PORT)

.DEFAULT_GOAL := help

.PHONY: help install cert dev dev-web backend dev-backend backend-run build build-backend test test-backend test-web vet-backend lint compose-dev compose-dev-down compose-prod compose-prod-down compose-logs compose-ps clean

help: ## List available commands
	@grep -hE '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | sed -e 's/:.*## /|/' | awk -F '|' '{printf "%-20s %s\n", $$1, $$2}'

install: ## Install frontend dependencies with Bun
	cd frontend && bun install

cert: ## Regenerate certs/ for localhost plus LAN_HOST (needs OpenSSL)
	bun scripts/gen-cert.ts $(LAN_HOST)

# Run without Compose: Go and Bun as host processes. The app signs in to a public
# Solid provider, so no local provider is started.
dev: ## Run backend and frontend locally (Ctrl-C stops all)
	@$(MAKE) backend & \
	api_pid=$$!; \
	$(MAKE) dev-web & \
	web_pid=$$!; \
	trap 'kill $$api_pid $$web_pid 2>/dev/null' EXIT INT TERM; \
	wait $$web_pid

dev-web: ## Run Next.js locally with https on port $(WEB_PORT)
	cd frontend && PORT=$(WEB_PORT) bun run dev -- \
		--experimental-https \
		--experimental-https-key ../certs/chainify.key \
		--experimental-https-cert ../certs/chainify.crt

# backend is canonical: ./cmd/server includes the package and supports future Go files.
backend: ## Run the Go API package from source (canonical)
	cd backend && go run ./cmd/server

dev-backend: backend ## Alias for the canonical Go API command

backend-run: ## Run main.go directly (equivalent only while main.go has no sibling files)
	cd backend && go run ./cmd/server/main.go

build: ## Build both frontend and backend
	cd frontend && bun run build
	$(MAKE) build-backend

build-backend: ## Build a static Go binary at bin/chainify-api
	cd backend && CGO_ENABLED=0 go build -trimpath -o ../bin/chainify-api ./cmd/server

test: ## Run Go tests, frontend tests, and frontend lint
	$(MAKE) test-backend
	$(MAKE) test-web
	$(MAKE) lint

test-backend: ## Run all Go tests
	cd backend && go test ./...

test-web: ## Run the frontend unit tests
	cd frontend && bun run test

vet-backend: ## Vet and format-check the Go packages
	cd backend && go vet ./... && test -z "$$(gofmt -l .)"

lint: ## Lint the frontend
	cd frontend && bun run lint

compose-dev: ## Build and start the Docker development stack
	$(COMPOSE_DEV) up --build -d

compose-dev-down: ## Stop the Docker development stack
	$(COMPOSE_DEV) down

compose-prod: ## Build and start the production-style Docker stack
	$(COMPOSE_PROD) up --build -d

compose-prod-down: ## Stop the production-style Docker stack
	$(COMPOSE_PROD) down

compose-logs: ## Follow Docker development stack logs
	$(COMPOSE_DEV) logs -f

compose-ps: ## Show Docker development stack status
	$(COMPOSE_DEV) ps

clean: ## Remove frontend/.next, bin/, and frontend/node_modules
	rm -rf frontend/.next frontend/node_modules bin
