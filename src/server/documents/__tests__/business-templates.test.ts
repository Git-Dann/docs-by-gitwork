/**
 * Every business gets its own starter templates (CLAUDE.md §423), written as itself, created
 * once, and never for Gitwork.
 */
import { describe, expect, it, vi } from "vitest";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import { GITWORK_IDENTITY, workspaceIdentity } from "@/lib/workspace-identity";
import {
  BUSINESS_STARTER_TYPES,
  businessTemplateSlug,
  planBusinessTemplates,
  seedBusinessTemplates,
} from "@/server/documents/business-templates";

const BRANDING = { companyName: "Acme Studio Ltd", legal: { legalName: "Acme Studio Ltd", email: "hello@acme.test" } };
const acme = workspaceIdentity({ slug: "acme", name: "Acme", branding: parseWorkspaceBranding(BRANDING) });

function fakeDb(rows: Record<string, { workspaceId: string | null }>, ws: { id: string; slug: string } | null) {
  const created: string[] = [];
  return {
    created,
    db: {
      workspace: { findUnique: vi.fn(async () => (ws ? { ...ws, name: "Acme", branding: BRANDING } : null)) },
      documentTemplate: {
        findUnique: vi.fn(async ({ where }: { where: { slug: string } }) => rows[where.slug] ?? null),
        create: vi.fn(async ({ data }: { data: { slug: string; workspaceId: string } }) => {
          created.push(data.slug);
          rows[data.slug] = { workspaceId: data.workspaceId };
          return data;
        }),
      },
    },
  };
}

describe("the plan", () => {
  it("is the six starters, on per-business slugs, written as the business", () => {
    const rows = planBusinessTemplates(acme, "acme");
    expect(rows.map((r) => r.documentType)).toEqual([...BUSINESS_STARTER_TYPES]);
    expect(rows[0].slug).toBe("acme-proposal-starter");
    for (const row of rows) {
      expect(row.isDefault).toBe(true);
      expect(row.metadata).toEqual({ businessStarter: 1 });
      const text = JSON.stringify(row.sections).replace(/"(GITWORK|CLIENT_X_GITWORK|gitwork)"/g, "");
      expect(text, row.slug).not.toMatch(/gitwork/i);
    }
  });

  it("refuses Gitwork", () => {
    expect(() => planBusinessTemplates(GITWORK_IDENTITY, "gitwork")).toThrow();
    expect(() => planBusinessTemplates(acme, "gitwork")).toThrow();
  });
});

describe("seeding", () => {
  it("dry run writes nothing and says what it would make", async () => {
    const { db, created } = fakeDb({}, { id: "w1", slug: "acme" });
    const r = await seedBusinessTemplates(db as never, "w1", { apply: false });
    expect(r.created).toHaveLength(6);
    expect(created).toEqual([]);
  });

  it("creates the missing ones, and a second run changes nothing", async () => {
    const rows: Record<string, { workspaceId: string | null }> = {
      [businessTemplateSlug("acme", "NDA")]: { workspaceId: "w1" },
      [businessTemplateSlug("acme", "SLA")]: { workspaceId: "someone-else" },
    };
    const { db, created } = fakeDb(rows, { id: "w1", slug: "acme" });
    const first = await seedBusinessTemplates(db as never, "w1", { apply: true });
    expect(first.existing).toEqual(["acme-nda-starter"]);
    expect(first.taken).toEqual(["acme-sla-starter"]);
    expect(created).toHaveLength(4);
    const second = await seedBusinessTemplates(db as never, "w1", { apply: true });
    expect(second.created).toEqual([]);
    expect(created).toHaveLength(4);
  });

  it("never touches Gitwork's workspace", async () => {
    const { db, created } = fakeDb({}, { id: "gw", slug: "gitwork" });
    const r = await seedBusinessTemplates(db as never, "gw", { apply: true });
    expect(r.skipped).toBe("gitwork");
    expect(db.documentTemplate.findUnique).not.toHaveBeenCalled();
    expect(created).toEqual([]);
  });

  it("does nothing for a workspace that is not there", async () => {
    const { db } = fakeDb({}, null);
    expect((await seedBusinessTemplates(db as never, "nope", { apply: true })).skipped).toBe("missing");
  });
});
