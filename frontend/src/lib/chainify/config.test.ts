import { afterEach, describe, expect, it, vi } from "vitest";
import { chainifyConfig } from "./config";

/**
 * The app origin follows the host the app was actually opened on, so a phone on the
 * LAN resolves its own origin instead of a hard-coded localhost.
 */
describe("chainifyConfig.appUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function configFor(origin: string) {
    vi.resetModules();
    vi.stubGlobal("window", { location: { origin } });
    const mod = await import("./config");
    return mod.chainifyConfig;
  }

  it("uses the origin the app was opened on", async () => {
    const config = await configFor("https://192.168.18.9:13000");
    expect(config.appUrl).toBe("https://192.168.18.9:13000");
  });

  it("falls back to the configured value on the server pass", () => {
    vi.unstubAllGlobals();
    expect(chainifyConfig.appUrl.length).toBeGreaterThan(0);
  });
});
