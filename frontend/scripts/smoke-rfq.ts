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
  const aclWrites: { url: string; body: string }[] = [];
  let evidenceAcl: "writable" | "unavailable" | "no-control" = "writable";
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
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Location, Link" };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: {
        ...headers, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, PATCH, OPTIONS",
      } });
      return;
    }
    if (request.method() === "HEAD" && fixture.documents.has(request.url())) {
      await route.fulfill({
        status: 200,
        headers: {
          ...headers,
          ...(evidenceAcl === "unavailable" ? {} : { Link: `<${request.url()}.acl>; rel="acl"` }),
        },
      });
      return;
    }
    if (request.method() === "HEAD" && fixture.containers.has(request.url())) {
      await route.fulfill({ status: 200, headers });
      return;
    }
    if (request.url().endsWith(".jsonld.acl")) {
      if (request.method() === "GET" && evidenceAcl === "writable") {
        const target = request.url().slice(0, -4);
        await route.fulfill({
          headers: { ...headers, "Content-Type": "text/turtle" },
          body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization;
  acl:agent <${buyer}>;
  acl:accessTo <${target}>;
  acl:mode acl:Read, acl:Write, acl:Control.`,
        });
      } else if (request.method() === "PATCH" || request.method() === "PUT") {
        aclWrites.push({ url: request.url(), body: request.postData() ?? "" });
        await route.fulfill({ status: 204, headers });
      } else {
        await route.fulfill({ status: 403, headers });
      }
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
  console.log("Discovery, detail, read-only prefill, and RFQ delivery passed in Chromium.");

  await page.getByRole("link", { name: "Detail", exact: true }).click();
  await page.waitForURL("**/rfq/*");
  const threadUrl = page.url();
  const sharedPath = "https://buyer.example/chainify/evidence/";
  for (const [policy, expected] of [
    ["writable", "Akses dibagikan."],
    ["unavailable", "Pod ini tidak menyediakan .acl resource."],
    ["no-control", "akun Anda tidak memegang kendali ACL"],
  ] as const) {
    evidenceAcl = policy;
    await page.goto(threadUrl);
    await page.getByRole("link", { name: "Buat bukti transaksi" }).click();
    await page.getByText(`Lawan transaksi: ${seller}`).waitFor();
    const previouslySaved = new Set(fixture.documents.keys());
    const writesBefore = aclWrites.length;
    await page.getByRole("button", { name: "Bagikan ke lawan transaksi" }).click();
    await page.getByText(expected).waitFor();
    const evidence = [...fixture.documents].find(([key]) => key.startsWith(sharedPath) && !previouslySaved.has(key));
    assert(evidence, `expected evidence to be saved for ${policy}`);
    assert.deepEqual(JSON.parse(evidence[1])["cfy:references"], [seller]);
    if (policy === "writable") {
      assert.equal(aclWrites.length, writesBefore + 1);
      const write = aclWrites.at(-1);
      assert(write);
      assert.equal(write.url, `${evidence[0]}.acl`);
      assert(write.body.includes(`<${seller}>`), "the grant must use the full seller WebID");
    } else {
      assert.equal(aclWrites.length, writesBefore);
    }
  }
  assert.deepEqual(exceptions, []);
  console.log("RFQ evidence sharing passed with writable, unavailable, and denied ACLs.");
} finally {
  await browser.close();
}
