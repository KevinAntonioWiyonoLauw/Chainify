# Chainify

Chainify is a federated business trust network for discovering and verifying businesses without moving ownership of their data into a central service. Each participant's Solid Pod is authoritative for its data: Chainify's web app and Go API provide identity resolution, connectivity, and technical checks, but keep no business catalog.

## Architecture

```text
Browser / Next.js web (https, port 13000)
  |-- same-origin /api/* and /healthz --> Go API (http, port 13001)
  |-- Solid-OIDC and authorized Pod I/O --> Solid Pods (public providers)
```

The Pod is the source of truth. The API holds no session tokens, Pod contents, or authoritative catalog.

## Prerequisites

- Bun 1.3 or newer (the project pins Bun 1.3.13) for dependency installation and local frontend development
- Node.js 22 for the frontend production build and runtime (provided by the production Docker image)
- Go 1.24 or newer
- Docker with Compose v2
- OpenSSL (used by `bun scripts/gen-cert.ts` to issue the local development certificate)
- GNU Make, using a POSIX-compatible shell
- A Solid Pod on a public provider (e.g. `https://solidcommunity.net/`, Inrupt PodSpaces)

## Why the local stack runs on https

`@inrupt/solid-client-authn-browser` signs DPoP proofs with `crypto.subtle`, and browsers expose that only in a secure context: `https`, or plain `http` on `localhost`. The web app therefore runs on https, served with the self-signed certificate in `certs/`, which each client must accept once.

## Signing in with a Solid provider

Chainify has no local Solid provider. The sign-in page offers public Solid providers
(`solidcommunity.net`, Inrupt PodSpaces, `solidweb.org`, `solidweb.me`) plus a free-text
issuer field. Chainify registers itself with the chosen provider through **dynamic client
registration** (RFC 7591): `frontend/src/lib/solid/session.ts` sends no `clientId`, so the
Inrupt authn library registers the app against the issuer and receives a client id the
provider can dereference from its own servers. Nothing has to be hosted where the provider
can reach a `localhost` document.

Two consequences for using a public Pod:

- **WAC is not available on every provider.** Inrupt PodSpaces uses ACP, not WAC, so the
  ACL-based sharing helpers in `frontend/src/lib/solid/resources.ts` report `unsupported`
  there. Reading and writing your own resources still works; peer-to-peer sharing via
  `.acl` does not.
- **The API accepts public provider hosts by default.** Every resolved address must be
  public unless the operator has explicitly trusted the host through an exact allowlist
  entry. Set `WEBID_ALLOW_ANY_PUBLIC_HOST=false` to require an allowlist match.

## Quick start

1. Generate the development certificate:

   ```sh
   bun scripts/gen-cert.ts
   ```

   It always covers `DNS:localhost` and `IP:127.0.0.1`. Passing an address as an argument adds it as an extra subject alternative name.

2. Copy `.env.example` to `.env`, and `frontend/.env.example` to `frontend/.env.local`. The defaults assume `https://localhost:13000` for the app.

3. Start the two processes, each in its own terminal:

   ```sh
   make backend   # terminal 1: Go API on 13001
   make dev-web   # terminal 2: Next.js on https://localhost:13000
   ```

   `make dev` starts both from one terminal and shuts them down on Ctrl-C, at the cost of interleaved output.

4. Open `https://localhost:13000`, accept the certificate warning, and sign in with your Solid provider account.

Run `make help` for all commands, including builds, tests, production-style Compose, and shutdown.

| Workflow | Frontend | Backend |
| --- | --- | --- |
| Local (`make dev`) | Bun source process with hot reload, https | Go source process |
| Docker (`make compose-dev`) | Dev image, bind-mounted source | Dev image, bind-mounted source |
| Production-style (`make compose-prod`) | Standalone Next.js image, non-root | Static Go binary in Alpine, non-root, read-only root |

## Ports

| Service | Host | Scheme | Notes |
| --- | --- | --- | --- |
| Next.js web | `13000` | https | terminates TLS itself via `--experimental-https` |
| Go API | `13001` | http | reached by the browser only through Next.js rewrites |

`WEB_PORT` and `API_PORT` in `.env` drive the host ports. Changing a host port means also changing the matching public URL: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_BASE_URL`, and `ALLOWED_ORIGINS`.

Browser API calls are same-origin. `frontend/next.config.ts` rewrites `/healthz` and `/api/*` to the Go API, so the https page never issues a mixed-content request and no CORS preflight is needed.

## Environment

`.env.example` documents every setting; `frontend/.env.example` covers the Next.js public values. Compose and the Make targets read the root `.env`. Public Next.js values are embedded in production images during `docker compose build`, not supplied at container startup.

| Variable | Default | Purpose |
| --- | --- | --- |
| `WEB_PORT` | `13000` | Host port for Next.js |
| `API_PORT` | `13001` | API listen port |
| `LAN_HOST` | `192.168.18.9` | Informational: the extra subject alternative name `make cert` requests |
| `ALLOWED_ORIGINS` | `https://localhost:13000` | Comma-separated browser origins allowed by API CORS |
| `WEBID_ALLOW_ANY_PUBLIC_HOST` | `true` | Allow unlisted hosts when all resolved addresses are public. Set to `false` to require an allowlist match |
| `WEBID_FETCH_ALLOWLIST` | Public provider suffixes | Exact hosts/host:ports or dot-prefixed domain suffixes for outbound WebID and Pod requests |
| `DISCOVERY_PARTICIPANTS` | *(empty)* | Comma-separated public index URLs merged with the participant registry for discovery |
| `DISCOVERY_MAX_PARTICIPANTS` | `24` | Maximum indexes read per discovery query, up to 256 |
| `DISCOVERY_RATE_LIMIT_PER_MINUTE` | `30` | Shared request limit for discovery and registration, per client IP |
| `DISCOVERY_PROXY_SECRET` | *(empty)* | Server-only signing secret, at least 32 bytes, shared by the frontend and API at runtime |
| `CHAINIFY_TRUST_PROXY_IP` | `false` | Set on the frontend when its ingress overwrites `X-Real-IP` |
| `REGISTRY_FILE` | `data/registry.json` | File containing registered public index URLs. Production Compose uses the persistent `registry` volume |
| `FETCH_TIMEOUT_MS` | `8000` | Outbound WebID/Pod request timeout |
| `MAX_PROFILE_BYTES` | `1048576` | Maximum profile document size |
| `LOG_LEVEL` | `info` | API log level: `debug`, `info`, or `error` |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:13001` | Rewrite target for same-origin `/api/*` calls |
| `NEXT_PUBLIC_APP_URL` | `https://localhost:13000` | Public web origin |

Set production origins, allowlist entries, and public URLs explicitly; do not use a wildcard CORS origin.

### Per-client rate limits on Railway

For a frontend reached through [Railway's public HTTP edge](https://docs.railway.com/networking/public-networking/specs-and-limits),
generate a secret with `openssl rand -hex 32` and set the same `DISCOVERY_PROXY_SECRET`
on the frontend and API services. Set `CHAINIFY_TRUST_PROXY_IP=true` on the frontend.
Use the public HTTP edge for frontend traffic and keep any private callers to that
frontend trusted. Use private networking for the frontend-to-API hop where possible.
Set the secret as a runtime variable and keep it out of `NEXT_PUBLIC_*` variables.
The Go API falls back to the socket address when it does not receive a valid signed
client IP. In that mode clients sharing a proxy also share its quota.

## Current limitations

- Server-side DPoP validation is not implemented. Authenticated Pod reads and writes run in the browser; the API handles identity resolution, federated discovery, and structural document checks without holding user sessions.
- Verification is structural. `/api/listing/verify` checks the document's shape and consistency, never real-world truth, and the verdict is capped at `warn` so a "verified" label cannot be produced.
- Evidence records are claims written by their owner. No signature is checked, no issuer registry exists, and issuers are never contacted.
- An RFQ is two copies, not one conversation. The thread lives in each party's own Pod; copying it to the counterparty's Pod is manual, and `cfy:delivery` records attempts rather than claiming delivery.
- Discovery is best-effort. Each participant index is read independently, up to 24 per query at concurrency 4; an unreachable peer is reported, not retried, and results are never cached.
- Sharing evidence uses the Pod's own ACL. When the Pod exposes no `.acl` resource, or the account does not control it, the UI reports that access was not granted instead of showing success.
- Pod connectivity is a point-in-time probe, not an availability history or service-level guarantee.

## Documentation

The Indonesian product, architecture, data-model, security, and implementation documents are in [`docs/`](docs/README.md). Certificate and port notes live in [`certs/README.md`](certs/README.md).
