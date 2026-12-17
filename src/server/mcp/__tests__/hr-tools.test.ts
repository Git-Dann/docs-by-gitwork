/**
 * HR over MCP, the rest of the Staff record (§406). These pin what is the MCP's own: guests
 * refused, the checks the Staff routes add on top of the server functions (HR for suppliers,
 * Edit staff records for the developer switch and hiding a page), the audit entries for archive,
 * merge and delete, and the personal tier and document files never reachable.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: { workspaceMember: { findMany: vi.fn(async () => [{ id: "m-jo", user: { name: "Jo Smith", email: "jo@x.test" } }]) } },
}));
const people = vi.hoisted(() => [
  { recordId: "r-dan", name: "Dan Lindsay", email: "dan@x.test", preferredName: null },
  { recordId: "r-shahab", name: "Shahab Ali", email: "shahab@x.test", preferredName: null },
  { recordId: "r-shahab2", name: "Shahab A.", email: null, preferredName: null },
]);
const staff = vi.hoisted(() => ({
  createOwnStaffRecord: vi.fn(async () => ({ recordId: "r-new" })),
  createStaffRecord: vi.fn(async () => ({ recordId: "r-new" })),
  getOwnDeveloperDetails: vi.fn(),
  getOwnStaffRecordId: vi.fn(async () => null),
  updateOwnDeveloperDetails: vi.fn(),
  listStaff: vi.fn(),
}));
vi.mock("@/server/staff", () => staff);
const profile = vi.hoisted(() => ({
  deleteRecord: vi.fn(async () => ({ name: "Shahab A." })),
  listAccessLog: vi.fn(async () => []),
  mergeRecords: vi.fn(async () => ({ keptId: "r-shahab", name: "Shahab Ali" })),
  setRecordArchived: vi.fn(),
}));
vi.mock("@/server/hr/profile", () => profile);
const documents = vi.hoisted(() => ({
  addDocumentLink: vi.fn(),
  deleteDocument: vi.fn(),
  getDocumentSettings: vi.fn(async () => ({ selfUploadTypes: ["FIT_NOTE"], driveEnabled: false })),
  retryDriveCopy: vi.fn(),
  updateDocument: vi.fn(),
  updateDocumentSettings: vi.fn(async (_u: unknown, v: unknown) => v),
}));
vi.mock("@/server/hr/documents", () => documents);
vi.mock("@/server/hr/activity", () => ({ getStaffActivity: vi.fn() }));
const suppliers = vi.hoisted(() => ({ createSupplier: vi.fn(async () => ({ id: "s1" })), listSuppliers: vi.fn(async () => [{ id: "s1", name: "Acme Dev Ltd" }]), updateSupplier: vi.fn() }));
vi.mock("@/server/hr/suppliers", () => suppliers);
const pages = vi.hoisted(() => ({ getPublicProfileForRecord: vi.fn(), savePublicProfileForRecord: vi.fn(), unpublishProfile: vi.fn() }));
vi.mock("@/server/public-profile", () => pages);
const audit = vi.hoisted(() => ({ recordAuditEntry: vi.fn() }));
vi.mock("@/server/audit-log", () => audit);

import type { EffectiveUser } from "@/server/auth/effective-user";
import { textResult } from "@/server/mcp/tool-kit";
import { buildHrTools } from "@/server/mcp/hr-tools";
import { mcpToolModule, mcpToolUse } from "@/server/mcp/tool-modules";
import { areaOf } from "@/components/settings/mcp/tool-areas";

const tools = buildHrTools({ textResult });
const tool = (name: string) => tools.find((t) => t.name === name)!;
const person = (role: string, permissions: string[] = []) =>
  ({ id: "u-dan", name: "Dan", email: "dan@x.test", role, permissions, workspaceId: "ws1", membershipId: "m1" }) as unknown as EffectiveUser;
const hr = person("STAFF", ["codeclear", "hr.manage"]);
const manager = person("ADMIN", ["codeclear", "code.manage"]);
const plain = person("STAFF", ["codeclear"]);

const VALID: Record<string, Record<string, unknown>> = {
  create_staff_record: { name: "Jo Smith" },
  archive_staff_record: { person: "Shahab A." },
  merge_staff_records: { person: "Shahab Ali", other: "Shahab A." },
  delete_staff_record: { person: "Shahab A." },
  get_staff_activity: { person: "me" },
  get_staff_access_log: { person: "Dan" },
  add_staff_document_link: { person: "Dan", type: "CONTRACT", link: "https://drive.google.com/file/d/x" },
  update_staff_document: { id: "d1", review: "accept" },
  delete_staff_document: { id: "d1" },
  retry_staff_document_drive_copy: { id: "d1" },
  get_staff_document_settings: {},
  update_staff_document_settings: { driveEnabled: true },
  list_suppliers: {},
  create_supplier: { name: "Acme Dev Ltd" },
  update_supplier: { supplier: "Acme", archived: true },
  get_public_profile: { person: "me" },
  update_public_profile: { person: "me", headline: "Head of Product" },
  unpublish_public_profile: { person: "Shahab Ali" },
  get_my_developer_details: {},
  update_my_developer_details: { timezone: "Europe/London" },
};

beforeEach(() => {
  vi.clearAllMocks();
  staff.listStaff.mockImplementation(async (_w: string, view: string) => ({ people: view === "active" ? people : [] }));
});

describe("everyone", () => {
  it("has valid arguments listed for every tool", () => {
    expect(Object.keys(VALID).sort()).toEqual(tools.map((t) => t.name).sort());
  });

  it("guests are refused every tool before anything is read or written", async () => {
    for (const t of tools) {
      await expect(t.handler(person("GUEST"), VALID[t.name]), t.name).rejects.toThrow(/team only/);
    }
    for (const fn of [...Object.values(profile), ...Object.values(documents), ...Object.values(suppliers), ...Object.values(pages), audit.recordAuditEntry]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});

describe("records", () => {
  it("adding someone needs HR or Edit staff records; marking them a developer needs Edit staff records", async () => {
    await expect(tool("create_staff_record").handler(plain, { name: "Jo Smith" })).rejects.toThrow();
    await expect(tool("create_staff_record").handler(hr, { name: "Jo Smith", isDeveloper: true })).rejects.toThrow(/Edit staff records/);
    expect(staff.createStaffRecord).not.toHaveBeenCalled();
    await tool("create_staff_record").handler(hr, { name: "Jo Smith", login: "Jo", manager: "Dan" });
    expect(staff.createStaffRecord).toHaveBeenCalledWith("ws1", expect.objectContaining({ name: "Jo Smith", memberId: "m-jo", managerRecordId: "r-dan" }));
  });

  it("anyone can make their own record, once", async () => {
    await tool("create_staff_record").handler(plain, { forMe: true });
    expect(staff.createOwnStaffRecord).toHaveBeenCalledWith("ws1", "m1");
    staff.getOwnStaffRecordId.mockResolvedValueOnce("r-dan" as never);
    const out = await tool("create_staff_record").handler(plain, { forMe: true });
    expect(out.content[0].text).toContain("already have");
    expect(staff.createOwnStaffRecord).toHaveBeenCalledTimes(1);
  });

  it("archive, merge and delete write the same audit entries as the Staff routes", async () => {
    await tool("archive_staff_record").handler(manager, { person: "Shahab A." });
    await tool("merge_staff_records").handler(manager, { person: "Shahab Ali", other: "Shahab A." });
    await tool("delete_staff_record").handler(manager, { person: "Shahab A." });
    expect(audit.recordAuditEntry.mock.calls.map((c) => c[0].action)).toEqual(["staff.record.archived", "staff.record.merged", "staff.record.deleted"]);
  });

  it("a name that could be two records is a question, not a guess", async () => {
    await expect(tool("delete_staff_record").handler(manager, { person: "Shahab" })).rejects.toThrow(/Shahab Ali, Shahab A\./);
    expect(profile.deleteRecord).not.toHaveBeenCalled();
  });
});

describe("HR's own checks", () => {
  it("suppliers are HR's", async () => {
    await expect(tool("list_suppliers").handler(manager, {})).rejects.toThrow();
    await tool("update_supplier").handler(hr, { supplier: "Acme", archived: true });
    expect(suppliers.updateSupplier).toHaveBeenCalledWith("ws1", "s1", { archived: true });
  });

  it("document settings change only what's sent", async () => {
    await tool("update_staff_document_settings").handler(hr, { driveEnabled: true });
    expect(documents.updateDocumentSettings).toHaveBeenCalledWith(hr, { selfUploadTypes: ["FIT_NOTE"], driveEnabled: true });
  });

  it("hiding someone's page needs Edit staff records", async () => {
    await expect(tool("unpublish_public_profile").handler(hr, { person: "Shahab Ali" })).rejects.toThrow();
    await tool("unpublish_public_profile").handler(manager, { person: "Shahab Ali" });
    expect(pages.unpublishProfile).toHaveBeenCalledWith("ws1", "r-shahab");
  });

  it("a public page edit goes through the page's own schema", async () => {
    staff.getOwnStaffRecordId.mockResolvedValue("r-dan" as never);
    await expect(tool("update_public_profile").handler(plain, { person: "me", nickname: "x" })).rejects.toThrow();
    expect(pages.savePublicProfileForRecord).not.toHaveBeenCalled();
  });
});

describe("wiring", () => {
  it("every tool is Staff's and sits under People and HR; list_/get_ are reads", () => {
    for (const t of tools) {
      expect(mcpToolModule(t.name), t.name).toBe("codeclear");
      expect(areaOf(t.name).id, t.name).toBe("people");
      expect(mcpToolUse(t.name), t.name).toBe(/^(list|get)_/.test(t.name) ? "read" : "write");
    }
  });

  it("never reaches the personal tier or a document's file, and every tool refuses a guest first", () => {
    const src = readFileSync(join(process.cwd(), "src/server/mcp/hr-tools.ts"), "utf8").replace(/^\s*(\*|\/\/).*$/gm, "");
    expect(src).not.toMatch(/getSensitive|updateSensitive|staffSensitive|openDocument|addDocumentFile|replaceDocumentFile/);
    expect((src.match(/assertInternal\(user\);/g) ?? []).length).toBe(tools.length);
  });
});
