import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";
import { createPodFixture } from "../src/lib/solid/__fixtures__/pod";

const baseUrl = process.env.CHAINIFY_TEST_URL ?? "https://localhost:13000";
const buyer = "https://buyer.example/profile/card#me";
const seller = "https://seller.example/profile/card#me";
const index = "https://seller.example/chainify/public/index.jsonld";
const url = "https://seller.example/chainify/listings/kopi.jsonld";
const entry = { title: "Kopi QA", url, kind: "listing", quantity: "10", unit: "kg", participant: index };
const browser = await chromium.launch();
const exceptions: string[] = [];

function capture(page: Page) {
  page.on("pageerror", (error) => exceptions.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource:")) {
      exceptions.push(message.text());
    }
  });
}

try {
  const publicContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const diagnostics = await publicContext.newPage();
  capture(diagnostics);
  await diagnostics.goto(`${baseUrl}/diagnostics`);
  await diagnostics.getByText("chainify-api", { exact: true }).waitFor();
  await publicContext.close();
  console.log("Diagnostics displayed the live node health.");

  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const fixture = createPodFixture();
  await context.addInitScript((webId) => {
    let current: Window["__chainifySession"];
    Object.defineProperty(window, "__chainifySession", {
      configurable: true,
      get: () => current,
      set: (value: Window["__chainifySession"]) => {
        current = value;
        if (!value) return;
        const session = value.getSession();
        Object.assign(session.info, { webId, isLoggedIn: true });
        Object.assign(session, { fetch: window.fetch.bind(window) });
      },
    });
  }, buyer);

  await context.route("**/api/meta", (route) => route.fulfill({ json: { discoveryDirectory: [index] } }));
  await context.route("**/api/discovery/query", (route) => route.fulfill({
    json: {
      entries: [entry], peers: [{ participant: index, indexUrl: index, webId: seller, displayName: "Toko QA", reachable: true, entries: [entry] }],
      notes: [], total: 1, queriedAt: new Date().toISOString(),
    },
  }));
  await context.route("**/api/listing/document?*", async (route) => {
    const requested = new URL(route.request().url());
    assert.equal(requested.searchParams.get("url"), url);
    assert.equal(requested.searchParams.get("indexUrl"), index);
    await route.fulfill({ json: { ...entry, webId: seller, name: entry.title, publisherName: "Toko QA" } });
  });
  await context.route("**/api/identity/resolve?*", async (route) => {
    const webId = new URL(route.request().url()).searchParams.get("webid");
    await route.fulfill({ json: { webId, storage: [webId === buyer ? "https://buyer.example/" : "https://seller.example/"] } });
  });
  await context.route(/https:\/\/(buyer|seller)\.example\//, async (route) => {
    const request = route.request();
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Location" };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: {
        ...headers, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
      } });
      return;
    }
    const response = await fixture.fetch(request.url(), {
      method: request.method(), body: request.postData(), headers: request.headers(),
    });
    await route.fulfill({ status: response.status, body: await response.text(),
      headers: { ...headers, ...Object.fromEntries(response.headers) } });
  });

  const page = await context.newPage();
  capture(page);
  await page.goto(`${baseUrl}/discover`);
  await page.getByRole("link", { name: entry.title }).click();
  await page.getByRole("heading", { name: entry.title }).waitFor();
  await page.getByRole("link", { name: "Tanya penjual" }).click();
  const send = page.getByRole("button", { name: "Kirim ke penjual" });
  await send.waitFor();
  assert.equal(await page.getByLabel("WebID lawan bicara").count(), 0);
  assert.equal(await page.getByLabel("URL listing").count(), 0);
  await send.click();
  await page.getByText("RFQ diterima di inbox penjual.").waitFor();
  assert(fixture.requests.some((request) => request.method === "POST" && request.url === "https://seller.example/chainify/inbox/"));
  assert.deepEqual(exceptions, []);
  console.log("Discovery, detail, read-only prefill, and RFQ delivery passed in Chromium.");
} finally {
  await browser.close();
}
