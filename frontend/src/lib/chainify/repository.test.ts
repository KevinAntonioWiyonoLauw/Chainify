import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPodFixture } from "@/lib/solid/__fixtures__/pod";
import { makeResourcePublic, openInboxForAppend } from "@/lib/solid/resources";
import { getSession } from "@/lib/solid/session";
import { registerParticipant, resolveIdentity } from "./api";
import { claimInboxEntry, deleteRequirement, deliverRfq, listRequirements, listRfq, openShop, parsePublicIndex, preparePod, publishIndex, saveRequirement, saveRfq, saveRfqDrafts, type RequirementInput } from "./repository";
import { negotiationTotals } from "./negotiation";
import { podPaths } from "./vocab";

vi.mock("@/lib/solid/session", () => ({ getSession: vi.fn() }));
vi.mock("./api", () => ({ registerParticipant: vi.fn(), resolveIdentity: vi.fn() }));
vi.mock("@/lib/solid/resources", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/solid/resources")>(),
  makeResourcePublic: vi.fn(),
  openInboxForAppend: vi.fn(),
}));

const buyer = { storage: "https://buyer.example/", webId: "https://buyer.example/profile/card#me" };
const seller = { storage: "https://seller.example/", webId: "https://seller.example/profile/card#me" };
const buyerPaths = podPaths(buyer.storage);
const sellerPaths = podPaths(seller.storage);

let pod: ReturnType<typeof createPodFixture>;

beforeEach(() => {
  pod = createPodFixture();
  vi.mocked(getSession).mockReturnValue({ fetch: pod.fetch } as ReturnType<typeof getSession>);
  vi.mocked(makeResourcePublic).mockReset();
  vi.mocked(openInboxForAppend).mockReset();
  vi.mocked(registerParticipant).mockReset();
  vi.mocked(resolveIdentity).mockReset();
  vi.mocked(resolveIdentity).mockResolvedValue({
    webId: seller.webId, storage: [seller.storage], resolvedAt: "", sourceContentType: "text/turtle",
  });
});

describe("open shop", () => {
  const profile = {
    name: "Koperasi Kopi", sector: "", description: "", location: "",
    email: "", phone: "", website: "", discoverable: false, updatedAt: "",
  };

  it("writes the discoverable profile and index before it registers and opens the inbox", async () => {
    const order: string[] = [];
    vi.mocked(makeResourcePublic).mockImplementationOnce(async (url) => {
      expect(pod.documents.get(sellerPaths.profile)).toContain('"discoverable"');
      expect(pod.documents.get(url)).toContain(profile.name);
      order.push("publish");
      return "created";
    });
    vi.mocked(registerParticipant).mockImplementationOnce(async (url) => {
      order.push("register");
      return { indexUrl: url, registered: true, alreadyPresent: false };
    });
    vi.mocked(openInboxForAppend).mockImplementationOnce(async () => {
      order.push("inbox");
      throw new Error("Inbox failed");
    });

    await expect(openShop(seller, profile)).resolves.toMatchObject({
      profile: { status: "ok" },
      index: { status: "ok", value: { publicRead: "created", registered: true } },
      inbox: { status: "error", message: "Inbox failed" },
    });
    expect(order).toEqual(["publish", "register", "inbox"]);
    expect(pod.documents.has(sellerPaths.publicIndex)).toBe(true);
  });

  it("preserves ACL statuses when ACL changes are unavailable", async () => {
    vi.mocked(makeResourcePublic).mockResolvedValueOnce("unsupported");
    vi.mocked(openInboxForAppend).mockResolvedValueOnce("no-control");
    await expect(openShop(seller, profile)).resolves.toMatchObject({
      index: { status: "ok", value: { publicRead: "unsupported", registered: false } },
      inbox: { status: "ok", value: "no-control" },
    });
    expect(registerParticipant).not.toHaveBeenCalled();
  });
});

it("publishes only discoverable demands and omits target price from the public index", async () => {
  const input: RequirementInput = {
    title: "Kopi", category: "Bahan baku pangan", description: "Spesifikasi privat",
    quantity: "8", unit: "kg", targetPrice: "998877", currency: "IDR",
    location: "Gayo", neededBy: "", visibility: "discoverable",
  };
  const publicItem = await saveRequirement(seller, input);
  const privateItem = await saveRequirement(seller, { ...input, title: "Rahasia", visibility: "private" });
  expect((await listRequirements(seller)).requirements).toHaveLength(2);
  vi.mocked(makeResourcePublic).mockResolvedValue("already-present");
  vi.mocked(registerParticipant).mockResolvedValue({ indexUrl: sellerPaths.publicIndex, registered: true, alreadyPresent: false });
  await expect(publishIndex(seller)).resolves.toMatchObject({ registered: true, entries: 1 });
  const raw = pod.documents.get(sellerPaths.publicIndex) ?? "";
  expect(parsePublicIndex(raw).entries).toEqual([
    { url: publicItem.sourceUrl, title: input.title, kind: "requirement", category: input.category,
      location: input.location, quantity: input.quantity, unit: input.unit },
  ]);
  expect(raw).not.toContain(input.targetPrice);
  expect(raw).not.toContain(input.description);
  expect(raw).not.toContain(privateItem.sourceUrl);
  await deleteRequirement(seller, publicItem.id);
  await expect(publishIndex(seller)).resolves.toMatchObject({ entries: 0 });
});

async function createDraft() {
  return saveRfq(buyer, {
    id: "kopi",
    subject: "Kopi",
    body: "Mohon penawaran",
    quantityNote: "1 kg",
    counterOffer: "",
    status: "draft",
    counterpartyWebId: seller.webId,
    listingRef: "https://seller.example/chainify/listings/kopi.jsonld",
    listingTitle: "Kopi",
    agreedTerms: "",
    deliveries: [],
    role: "buyer",
  });
}

it("creates one Pod draft per selected listing and totals only agreed values by currency", async () => {
  const prefills = ["Kopi", "Beras", "Gula"].map((listingTitle) => ({
    listingTitle, listingRef: `https://seller.example/${listingTitle}.jsonld`, counterpartyWebId: seller.webId,
  }));
  expect((await saveRfqDrafts(buyer, prefills)).every((outcome) => outcome.saved)).toBe(true);
  const { threads } = await listRfq(buyer, "buyer");
  expect(threads.map((thread) => thread.listingRef).sort()).toEqual(prefills.map((item) => item.listingRef).sort());
  expect(threads.every((thread) => thread.status === "draft")).toBe(true);
  await saveRfq(buyer, { ...threads[0], status: "agreed", agreedTotal: "42500.20", agreedCurrency: "IDR" });
  await saveRfq(buyer, { ...threads[1], status: "agreed", agreedTotal: "12.34", agreedCurrency: "USD" });
  const report = negotiationTotals((await listRfq(buyer, "buyer")).threads);
  expect(report.agreed).toBe(2);
  expect(report.totals.get("IDR")).toBe(4250020);
  expect(report.totals.get("USD")).toBe(1234);
});

describe("Pod repository", () => {
  it("prepares the same Pod twice and confirms an existing public container with GET", async () => {
    await expect(preparePod(buyer.storage)).resolves.toEqual(buyerPaths);
    pod.requests.length = 0;
    await expect(preparePod(buyer.storage)).resolves.toEqual(buyerPaths);
    expect(pod.requests).toContainEqual({ method: "GET", url: buyerPaths.publicDir });
    pod.setAuthenticated(false);
    await expect(preparePod(buyer.storage)).rejects.toMatchObject({ status: 401 });
  });

  it.each([205, 401, 403])("records the actual delivery result for HTTP %s", async (status) => {
    const thread = await createDraft();
    const destination = `${sellerPaths.inbox}${thread.id}.jsonld`;
    if (status !== 205) pod.putErrors.set(destination, status);
    const result = await deliverRfq(buyer, thread, seller.webId);
    expect(result).toMatchObject({
      delivered: status === 205, delivery: { ok: status === 205, target: destination },
    });
    expect(pod.documents.has(destination)).toBe(status === 205);
    const saved = await listRfq(buyer, "buyer");
    expect(saved.threads[0].deliveries).toEqual([result.delivery]);
  });

  it("reports a recipient with no storage before attempting delivery", async () => {
    const thread = await createDraft();
    vi.mocked(resolveIdentity).mockResolvedValueOnce({
      webId: seller.webId, storage: [], resolvedAt: "", sourceContentType: "text/turtle",
    });
    pod.requests.length = 0;
    await expect(deliverRfq(buyer, thread, seller.webId)).resolves.toMatchObject({
      delivered: false, delivery: { ok: false, target: seller.webId },
    });
    expect(pod.requests).toEqual([]);
  });

  it("writes the claimed document before provisioning and retains it if provisioning fails", async () => {
    const thread = await createDraft();
    const sourceUrl = `${sellerPaths.inbox}${thread.id}.jsonld`;
    const destination = `${sellerPaths.rfq}${thread.id}.jsonld`;
    pod.putErrors.set(sellerPaths.chainify, 403);
    pod.requests.length = 0;
    const claimed = await claimInboxEntry(seller, { id: thread.id, thread, sourceUrl, claimed: false });
    expect(pod.requests[0]).toEqual({ method: "PUT", url: destination });
    expect(pod.requests).toContainEqual({ method: "PUT", url: sellerPaths.chainify });
    expect(claimed.sourceUrl).toBe(destination);
    expect(pod.documents.has(destination)).toBe(true);
  });
});
