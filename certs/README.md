# Local development certificates

`chainify.crt` and `chainify.key` are **not committed** — see `.gitignore`. Generate
them on the machine that will run the stack:

```bash
bun scripts/gen-cert.ts                 # localhost + 127.0.0.1
bun scripts/gen-cert.ts 192.168.18.9    # optional: add a LAN address as an extra SAN
```

The certificate is self-signed but is a **CA as well** (`basicConstraints CA:TRUE`),
so the same file can be used two ways:

- as the server certificate presented by Next.js (`--experimental-https-cert`);
- as the trust anchor a client loads to accept that certificate.

## Why https for a local stack

`@inrupt/solid-client-authn-browser` signs DPoP proofs with `crypto.subtle`, and
browsers expose that only in a secure context: `https`, or plain `http` on
`localhost`. Running the app on https keeps one code path for the browser. Ports:

| port    | process                    | scheme | notes                                     |
| ------- | -------------------------- | ------ | ----------------------------------------- |
| `13000` | `next dev`                 | https  | terminates TLS itself                     |
| `13001` | `go run ./cmd/server`      | http   | internal only; the browser never calls it |

The app signs in to a public Solid provider, so there is no local provider origin to
certify. Only the web app (`13000`) presents this certificate.

## Subject alternative names

`scripts/gen-cert.ts` always includes `DNS:localhost` and `IP:127.0.0.1`, plus any
address you pass as an argument. That covers the default stack, which is pinned to
`https://localhost`.

## Trusting it in the browser

The browser must accept the certificate for the web origin (`13000`). On desktop,
importing `chainify.crt` into the OS root store is a one-time step requiring an
administrator prompt. Every subsequent regeneration invalidates that trust, so
re-import after each `gen-cert` run.
