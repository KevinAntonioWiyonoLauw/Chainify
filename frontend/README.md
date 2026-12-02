# Chainify — web app (Next.js)

The Chainify web frontend. It renders the UI, runs Solid-OIDC sign-in in the browser
(DPoP via `@inrupt/solid-client-authn-browser`), reads and writes the user's Pod directly,
and proxies `/api/*` and `/healthz` to the Go API so every browser call stays same-origin.

Live: <https://chainify-production.up.railway.app>

## Local development

Run the whole stack from the repository root (the frontend is served over https so
`crypto.subtle` is available for DPoP):

```bash
# from the repo root
make dev-web     # Next.js on https://localhost:13000 (needs certs/, see ../certs/README.md)
```

Or run Next.js on its own once the API is up:

```bash
bun install
bun run dev      # http://localhost:3000 unless you pass the https flags
```

Copy `frontend/.env.example` to `frontend/.env.local` first. `NEXT_PUBLIC_API_BASE_URL`
and `NEXT_PUBLIC_APP_URL` are the two values the browser bundle reads.

## Scripts

| Command | Purpose |
| --- | --- |
| `bun run dev` | Next.js dev server |
| `bun run build` | Production build (standalone output) |
| `bun run start` | Serve the production build |
| `bun run test` | Unit tests (Vitest) |
| `bun run lint` | ESLint |

Before committing, `bunx tsc --noEmit`, `bunx eslint`, and `bun run test` must pass.

## How requests are wired

- `src/app/api/[...rest]/route.ts` proxies `/api/*` to `NEXT_PUBLIC_API_BASE_URL`, adding
  signed client-IP headers for the rate-limited routes when `DISCOVERY_PROXY_SECRET` is set.
- `next.config.ts` rewrites `/healthz` to the API the same way.
- The browser never calls the API origin directly, so there is no CORS preflight and no
  mixed-content request.

## Deployment

Built from `frontend/Dockerfile` (`prod` target: Node 22, Next.js standalone, non-root).
Railway builds this service from the `frontend/` directory. `NEXT_PUBLIC_*` values are
baked in at build time, so changing them requires a rebuild. See the repository root
`README.md` → *Live deployment (Railway)* for the exact variables.
