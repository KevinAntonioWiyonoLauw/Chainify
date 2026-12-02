import { expect, it, vi } from "vitest";
import {
  addMockResourceAclTo,
  getResourceInfoWithAcl,
  getThingAll,
  getUrlAll,
  mockContainerFrom,
  saveAclFor,
} from "@inrupt/solid-client";
import { openInboxForAppend } from "./resources";

vi.mock("@/lib/solid/session", () => ({ getSession: () => ({ fetch: vi.fn() }) }));
vi.mock("@inrupt/solid-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@inrupt/solid-client")>(),
  getResourceInfoWithAcl: vi.fn(),
  saveAclFor: vi.fn(),
}));

it("grants only Append on the inbox to the authenticated agent class", async () => {
  const inbox = "https://seller.example/chainify/inbox/";
  const resource = addMockResourceAclTo(mockContainerFrom(inbox));
  const acl = "http://www.w3.org/ns/auth/acl#";
  vi.mocked(getResourceInfoWithAcl).mockResolvedValueOnce(resource);

  await expect(openInboxForAppend(inbox)).resolves.toBe("created");
  const saved = vi.mocked(saveAclFor).mock.calls[0][1];
  const rules = getThingAll(saved);
  expect(rules).toHaveLength(1);
  const rule = rules[0];
  expect(getUrlAll(rule, `${acl}agentClass`)).toEqual([`${acl}AuthenticatedAgent`]);
  expect(getUrlAll(rule, `${acl}agent`)).toEqual([]);
  expect(getUrlAll(rule, `${acl}accessTo`)).toEqual([inbox]);
  expect(getUrlAll(rule, `${acl}default`)).toEqual([]);
  expect(getUrlAll(rule, `${acl}mode`)).toEqual([`${acl}Append`]);
});
