import { describe, expect, it } from "vitest";
import { rateLimitProxyHeaders } from "./proxy-rate-limit";

const secret = "test-only-proxy-signing-key-1234567890";
const path = "/api/discovery/query";

function request(ip: string, method = "POST") {
  return new Request(`https://example.test${path}`, {
    method, headers: { "X-Real-IP": ip, "X-Chainify-Proxy-Signature": "caller-value" },
  });
}

describe("rate limit proxy headers", () => {
  it("signs the ingress IP, request and timestamp using the backend's wire format", () => {
    expect(rateLimitProxyHeaders(request("192.0.2.15"), path, secret, true, 1_700_000_000_000))
      .toEqual({
        "X-Chainify-Client-IP": "192.0.2.15",
        "X-Chainify-Proxy-Time": "1700000000",
        "X-Chainify-Proxy-Signature": "71719ecc8550794db641e6ade45c7aae86f6d903be473a0d6e42ffb96c93ce92",
      });
  });

  it("signs only valid single addresses on protected POSTs with explicit ingress trust", () => {
    expect(rateLimitProxyHeaders(request("192.0.2.15"), path, secret, false)).toEqual({});
    expect(rateLimitProxyHeaders(request("192.0.2.15"), path, "", true)).toEqual({});
    expect(rateLimitProxyHeaders(request("192.0.2.15, 192.0.2.30"), path, secret, true)).toEqual({});
    expect(rateLimitProxyHeaders(request("fe80::2%en0"), path, secret, true)).toEqual({});
    expect(rateLimitProxyHeaders(request("192.0.2.15", "GET"), path, secret, true)).toEqual({});
    expect(rateLimitProxyHeaders(request("192.0.2.15"), "/api/meta", secret, true)).toEqual({});
  });
});
