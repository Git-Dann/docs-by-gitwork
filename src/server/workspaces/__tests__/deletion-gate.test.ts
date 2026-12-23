import { describe, expect, it, vi } from "vitest";

/**
 * §430: a business suspended because it asked to be deleted still lets its people download their
 * own data and ask for help. Any other suspension refuses those too, and every other path stays shut.
 */

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/billing/config", () => ({ billingConfigured: () => true }));

import { assertRequestUsable, DELETION_SUSPENSION_REASON_TEXT, WorkspaceSuspendedError } from "../gate";

const suspendedAt = new Date("2026-12-20T00:00:00Z");
const deletion = { slug: "acme", billingStatus: "ACTIVE", suspendedAt, suspendedReason: "Deletion requested", deletionScheduledFor: new Date("2027-01-19T00:00:00Z") };
const other = { slug: "acme", billingStatus: "ACTIVE", suspendedAt, suspendedReason: "Chargeback fraud", deletionScheduledFor: null };
const req = (path: string, method = "GET") => new Request(`https://foundry.test${path}`, { method });

describe("the gate during a deletion suspension", () => {
  it("lets people download their data, make a privacy request and ask for help", () => {
    expect(() => assertRequestUsable(req("/api/account/privacy/export"), deletion, false)).not.toThrow();
    expect(() => assertRequestUsable(req("/api/account/privacy/requests", "POST"), deletion, false)).not.toThrow();
    expect(() => assertRequestUsable(req("/api/help/requests", "POST"), deletion, false)).not.toThrow();
    // The membership select carries the date but not the reason: the date alone is enough.
    const { suspendedReason: _drop, ...noReason } = deletion;
    void _drop;
    expect(() => assertRequestUsable(req("/api/help/requests", "POST"), noReason, false)).not.toThrow();
  });

  it("still refuses everything else", () => {
    expect(() => assertRequestUsable(req("/api/tasks"), deletion, false)).toThrow(WorkspaceSuspendedError);
    expect(() => assertRequestUsable(req("/api/account/privacy-other"), deletion, false)).toThrow(WorkspaceSuspendedError);
  });

  it("gives nothing extra to a business suspended for another reason", () => {
    expect(() => assertRequestUsable(req("/api/account/privacy/export"), other, false)).toThrow(WorkspaceSuspendedError);
    expect(() => assertRequestUsable(req("/api/help/requests", "POST"), other, false)).toThrow(WorkspaceSuspendedError);
    // A deletion date with someone else's reason on top: the reason wins.
    expect(() => assertRequestUsable(req("/api/help/requests"), { ...other, deletionScheduledFor: deletion.deletionScheduledFor }, false)).toThrow(
      WorkspaceSuspendedError,
    );
  });

  it("names the same reason the deletion request writes", async () => {
    const src = (await import("node:fs")).readFileSync(`${process.cwd()}/src/server/platform/deletion.ts`, "utf8");
    expect(src).toContain(`export const DELETION_SUSPENSION_REASON = ${JSON.stringify(DELETION_SUSPENSION_REASON_TEXT)};`);
  });
});
