import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  HANDOVER_ITEM_KINDS,
  HANDOVER_ITEM_STATUSES,
  HANDOVER_KIND_META,
  HANDOVER_STATUSES,
} from "@/types/handover";
import { stripComments } from "@/testing/source";

/**
 * Handover was a Backstage area until §405, wired through five allow-lists TypeScript can't
 * check (§43.1). It came off Backstage; its data and server stay. These tests pin both halves:
 * nothing on Backstage still points at it, and what people wrote is still there.
 *
 * Source-text assertions on purpose: the Backstage files are "use client" components whose
 * imports drag a React tree into a node test for no benefit.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// Strip comments first — an assertion that matches the sentence explaining a
// rule rather than the rule itself passes with the rule deleted. That has
// happened five times in this codebase; it is the default failure of this
// style of test, not an edge case.

describe("handover — off Backstage (§405)", () => {
  const workspace = stripComments(read("src/components/backstage/backstage-workspace.tsx"));
  const overview = stripComments(read("src/components/backstage/backstage-overview.tsx"));

  it("is no longer an area, a card or a deep link on Backstage", () => {
    expect(overview).not.toMatch(/export type BackstageArea =[^;]*"handover"/);
    expect(overview).not.toContain("HandoverCard");
    const set = workspace.match(/new Set<BackstageArea>\(\[[^\]]*\]\)/)?.[0] ?? "";
    expect(set).toBeTruthy();
    expect(set).not.toContain('"handover"');
    expect(workspace).not.toContain("HandoverTab");
  });

  it("its saved handovers stay readable: the server and routes are kept", () => {
    // Taking the screen away must not lose what people wrote. The tables, src/server/handover.ts
    // and /api/backstage/handover stay until someone decides what happens to the data.
    expect(existsSync(join(process.cwd(), "src/app/api/backstage/handover/route.ts"))).toBe(true);
    expect(read("prisma/schema.prisma")).toMatch(/model Handover \{/);
  });

  it("the server gate is assertAtLeastAdmin on every exported entry point", () => {
    const server = stripComments(read("src/server/handover.ts"));
    const exported = server.match(/export async function \w+/g) ?? [];
    expect(exported.length).toBeGreaterThanOrEqual(7);
    const guarded = server.match(/assertAtLeastAdmin\(user\)/g) ?? [];
    expect(guarded.length).toBe(exported.length);
  });
});

describe("handover — the kinds are declared once", () => {
  it("every kind has the copy the page renders", () => {
    for (const kind of HANDOVER_ITEM_KINDS) {
      const meta = HANDOVER_KIND_META[kind];
      expect(meta?.label, kind).toBeTruthy();
      expect(meta?.blurb, kind).toBeTruthy();
      // The empty state matters more here than usual: an empty DUTY section does
      // not mean there are no standing duties, it means nobody has written them
      // down, and those are opposite facts.
      expect(meta?.empty, kind).toBeTruthy();
    }
  });

  it("validators read the unions rather than restating them", () => {
    const validators = stripComments(read("src/server/validators.ts"));
    expect(validators).toContain("z.enum(HANDOVER_ITEM_KINDS)");
    expect(validators).toContain("z.enum(HANDOVER_ITEM_STATUSES)");
    expect(validators).toContain("z.enum(HANDOVER_STATUSES)");
    // A restated literal list is how a kind gets added to the UI and rejected at
    // the edge with a bare "Validation failed".
    expect(validators).not.toMatch(/z\.enum\(\["DECISION"/);
  });

  it("the unions are what the page and the schema agree on", () => {
    // CLIENT is the only kind the board renders now; the rest survive so an
    // unfolded handover still parses on its way through `planFold`.
    expect([...HANDOVER_ITEM_KINDS]).toContain("CLIENT");
    expect([...HANDOVER_ITEM_STATUSES]).toEqual(["OPEN", "DONE", "BLOCKED"]);
    expect([...HANDOVER_STATUSES]).toEqual(["DRAFT", "ACTIVE", "ENDED"]);
  });
});

describe("handover — the derived half is gone, and stays gone", () => {
  const server = stripComments(read("src/server/handover.ts"));
  const types = stripComments(read("src/types/handover.ts"));

  /**
   * Live client state (overdue counts, Care queues) was computed on every read
   * and printed beside each item. Removed 24 Sep: against real data it read
   * `86 open · 17 overdue · 240 awaiting reply` on one line, which buried the
   * sentence it sat under. Re-adding it here costs five queries per read for a
   * payload no page opens, so the test names the cost rather than the style.
   */
  it("does not compute client state", () => {
    expect(server).not.toContain("getHandoverClientState");
    expect(server).not.toContain("getClientQueueSummaries");
    expect(types).not.toContain("HandoverClientState");
  });

  it("does not import Care", () => {
    expect(server).not.toMatch(/from "@\/server\/support"/);
  });

  /**
   * ⚠️ `Handover.standingRule` is a LIVE COLUMN that is deliberately unwritten.
   * Dropping it is a data-losing change and the guarded `prisma db push` skips
   * the WHOLE sync when the diff contains one (§2) — so the column stays and
   * the code must simply not touch it.
   */
  it("leaves the retired standingRule column alone", () => {
    const schema = read("prisma/schema.prisma");
    expect(schema).toContain("standingRule String?");
    expect(server).not.toMatch(/standingRule[:=]/);
    expect(stripComments(read("src/server/validators.ts"))).not.toContain("standingRule");
  });
});

describe("handover — the server", () => {
  it("the date order is checked against the STORED row, not just the request", () => {
    // A PATCH moving only the start date past a stored end date is the case a
    // per-request `.refine()` cannot see.
    // ⚠️ `createHandover` already carried an identical `endsOn < startsOn` throw,
    // so an unscoped match passed with the update one deleted. Scope to updateHandover.
    const server = stripComments(read("src/server/handover.ts"));
    const upd = server.slice(
      server.indexOf("export async function updateHandover("),
      server.indexOf("export async function deleteHandover("),
    );
    expect(upd).toMatch(/\?\? existing\.startsOn/);
    expect(upd).toMatch(/\?\? existing\.endsOn/);
    expect(upd).toMatch(/if \(endsOn < startsOn\) throw new ForbiddenError/);
  });
});

describe("handover — the fold runs on the ordinary read path", () => {
  const server = stripComments(read("src/server/handover.ts"));

  it("getHandover applies it, so nobody has to remember to", () => {
    // A migration behind a cron or a one-shot route is a migration that silently
    // never runs (the `jobs` worker and four other crons, docs/vps-crons.md).
    expect(server).toMatch(/await applyFoldIfNeeded\(row, workspaceId\)/);
  });

  it("is one transaction, and deletes what it consumed", () => {
    // Deleting is what makes it self-terminating. Writing the text first and in
    // the same transaction is what makes that safe.
    expect(server).toContain("prisma.$transaction");
    expect(server).toMatch(/deleteMany\(\{ where: \{ id: \{ in: plan\.consumedIds \} \} \}\)/);
  });

  it("re-reads after folding rather than patching the row in memory", () => {
    const block = server.slice(server.indexOf("applyFoldIfNeeded(row, workspaceId)"));
    expect(block.slice(0, 400)).toContain("prisma.handover.findFirst");
  });
});
