/**
 * §450: a client card shows the photo on someone's account, falling back to their Staff record's.
 * It read only the record, so a developer with an account photo showed as initials on the card
 * and as a face on the client's page.
 */
import { describe, expect, it, vi } from "vitest";

const placements = vi.hoisted(() => ({ rows: [] as unknown[], select: null as unknown }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    placement: {
      findMany: async (args: { select: unknown }) => {
        placements.select = args.select;
        return placements.rows;
      },
    },
  },
}));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

import { computeClientDevTeams } from "../client-metrics";

const row = (id: string, record: string | null, account: string | null | undefined) => ({
  clientId: "c1",
  candidate: {
    id,
    name: id,
    avatarUrl: record,
    member: account === undefined ? null : { user: { avatarUrl: account } },
  },
});

describe("the photos on a client card (§450)", () => {
  it("uses the account photo, then the Staff record's, then none", async () => {
    placements.rows = [
      row("account", null, "/api/avatars/u1"),
      row("record", "https://example.com/record.png", null),
      row("no-account", "https://example.com/record.png", undefined),
      row("neither", null, null),
    ];
    const teams = await computeClientDevTeams("ws1", ["c1"]);
    const photos = Object.fromEntries((teams.get("c1") ?? []).map((p) => [p.id, p.avatarUrl]));
    expect(photos).toEqual({
      account: "/api/avatars/u1",
      record: "https://example.com/record.png",
      "no-account": "https://example.com/record.png",
      neither: null,
    });
  });

  it("asks for the account photo, never the picture itself", async () => {
    await computeClientDevTeams("ws1", ["c1"]);
    expect(JSON.stringify(placements.select)).toContain('"member"');
    expect(JSON.stringify(placements.select)).not.toContain("avatarImage");
  });
});
