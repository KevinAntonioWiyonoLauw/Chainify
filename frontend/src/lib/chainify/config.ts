export interface ChainifyConfig {
  apiBaseUrl: string;
  appUrl: string;
}

/** Strip trailing slashes so URL joining stays predictable. */
function normalizeUrl(value: string): string {
  return value.replace(/\/+$/, "");
}

function readEnv(name: string, fallback: string): string {
  const value = process.env[name];
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return fallback;
}

/**
 * Resolved on every access rather than frozen at module evaluation.
 *
 * `NEXT_PUBLIC_*` values are inlined by the bundler, but a module that captured
 * them once can outlive a dev-server env reload and serve a stale origin to the
 * RSC payload while the HTML stays current. Reading lazily keeps both paths in
 * agreement after an env change.
 *
 * In the browser the app follows the origin actually in use, so opening the app
 * from a phone on the LAN (`https://192.168.18.9:13000`) still points API calls
 * at that same host instead of hard-coding `localhost`, which on a phone means
 * the phone itself.
 */
function browserOrigin(): string | null {
  if (typeof window === "undefined") return null;
  return window.location.origin;
}

/** Swaps the host of a configured URL for the browser's host, keeping its port. */
function alignHost(configured: string, origin: string): string {
  try {
    const next = new URL(configured);
    const here = new URL(origin);
    if (next.hostname === here.hostname) return configured;
    next.hostname = here.hostname;
    return next.toString();
  } catch {
    return configured;
  }
}

function resolveConfig(): ChainifyConfig {
  const apiBaseUrl = normalizeUrl(
    readEnv("NEXT_PUBLIC_API_BASE_URL", "http://localhost:13001"),
  );
  const appUrl = normalizeUrl(
    readEnv("NEXT_PUBLIC_APP_URL", "https://localhost:13000"),
  );

  const origin = browserOrigin();
  if (!origin) {
    // Server pass: no host to align to; the configured values are the answer.
    return { apiBaseUrl, appUrl };
  }

  return {
    apiBaseUrl: normalizeUrl(alignHost(apiBaseUrl, origin)),
    appUrl: normalizeUrl(origin),
  };
}

export const chainifyConfig: ChainifyConfig = {
  get apiBaseUrl() {
    return resolveConfig().apiBaseUrl;
  },
  get appUrl() {
    return resolveConfig().appUrl;
  },
};
