import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The /app layout's two legal touches (§425) are for other businesses only. Gitwork sees no
 * change: no banner, no GPC record, and no database read to decide either.
 */

const db = vi.hoisted(() => ({ accepted: null as string | null, reads: 0 }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async () => {
        db.reads++;
        return { termsAcceptedVersion: db.accepted };
      }),
    },
  },
}));
vi.mock("@/server/privacy/requests", () => ({ recordGpcSignal: vi.fn(async () => true) }));

import { gpcToRecord, shouldShowTermsBanner } from "../app-legal";
import { TERMS_VERSION } from "@/lib/legal";

const gpc = new Headers({ "Sec-GPC": "1" });
const acme = { workspaceId: "w-acme", workspace: { slug: "acme" } };
const gitwork = { workspaceId: "w-gw", workspace: { slug: "gitwork" } };

beforeEach(() => {
  db.accepted = null;
  db.reads = 0;
});

describe("shouldShowTermsBanner", () => {
  it("shows for a member of another business who hasn't accepted this version", async () => {
    expect(await shouldShowTermsBanner("u1", "acme")).toBe(true);
    db.accepted = "2001-01-01";
    expect(await shouldShowTermsBanner("u1", "acme")).toBe(true);
  });

  it("hides once they have accepted it", async () => {
    db.accepted = TERMS_VERSION;
    expect(await shouldShowTermsBanner("u1", "acme")).toBe(false);
  });

  it("never shows in Gitwork's workspace, and doesn't even read the database", async () => {
    expect(await shouldShowTermsBanner("u1", "gitwork")).toBe(false);
    expect(await shouldShowTermsBanner(null, "acme")).toBe(false);
    expect(await shouldShowTermsBanner("u1", null)).toBe(false);
    expect(db.reads).toBe(0);
  });
});

describe("gpcToRecord", () => {
  it("records a GPC signal for a signed-in member of another business", () => {
    expect(gpcToRecord(gpc, "u1", acme)).toEqual({ userId: "u1", workspaceId: "w-acme" });
  });

  it("does nothing without the signal, signed out, or in Gitwork", () => {
    expect(gpcToRecord(new Headers(), "u1", acme)).toBeNull();
    expect(gpcToRecord(gpc, null, acme)).toBeNull();
    expect(gpcToRecord(gpc, "u1", null)).toBeNull();
    expect(gpcToRecord(gpc, "u1", gitwork)).toBeNull();
  });
});
