import { createHmac } from "node:crypto";
import { isIP } from "node:net";

const PROTECTED_PATHS = new Set(["/api/discovery/query", "/api/registry/register"]);

export function rateLimitProxyHeaders(
  request: Request,
  apiPath: string,
  secret: string,
  trustIngress: boolean,
  now: number = Date.now(),
): Record<string, string> {
  if (!trustIngress || request.method !== "POST" || !PROTECTED_PATHS.has(apiPath) ||
      Buffer.byteLength(secret) < 32) return {};

  // Enable only behind an ingress that overwrites X-Real-IP, such as Railway's public edge.
  const ip = request.headers.get("x-real-ip")?.trim();
  if (!ip || ip.includes("%") || !isIP(ip)) return {};

  const timestamp = String(Math.floor(now / 1000));
  const payload = [timestamp, request.method, apiPath, ip].join("\n");
  return {
    "X-Chainify-Client-IP": ip,
    "X-Chainify-Proxy-Time": timestamp,
    "X-Chainify-Proxy-Signature": createHmac("sha256", secret).update(payload).digest("hex"),
  };
}
