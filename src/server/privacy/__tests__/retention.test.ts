import { beforeEach, describe, expect, it, vi } from "vitest";

/** The daily privacy retention sweep (§425): what it deletes, and what it must never touch. */

const calls = vi.hoisted(() => ({ list: [] as Array<{ model: string; where: Record<string, unknown> }>, fail: null as string | null }));

vi.mock("@/lib/prisma", () => {
  const model = (name: string) => ({
    deleteMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      if (calls.fail === name) throw new Error(`${name} is down`);
      calls.list.push({ model: name, where });
      return { count: 3 };
    }),
  });
  return {
    prisma: {
      signupVerification: model("signupVerification"),
      passwordResetToken: model("passwordResetToken"),
      webSessionCode: model("webSessionCode"),
      oAuthAuthCode: model("oAuthAuthCode"),
      oAuthConnectState: model("oAuthConnectState"),
      rateLimitHit: model("rateLimitHit"),
    },
  };
});

import { PRIVACY_RETENTION_DAYS, SYSTEM_BUCKET_PREFIX, runPrivacyRetention } from "../retention";

const now = new Date("2026-12-22T03:15:00Z");
const sevenDaysAgo = new Date(now.getTime() - 7 * 86_400_000);
const whereFor = (model: string) => calls.list.find((c) => c.model === model)?.where;

beforeEach(() => {
  calls.list = [];
  calls.fail = null;
});

describe("runPrivacyRetention", () => {
  it("deletes links and codes only once spent or expired AND older than the window", async () => {
    await runPrivacyRetention(now);
    for (const model of ["signupVerification", "passwordResetToken", "webSessionCode", "oAuthAuthCode"]) {
      expect(whereFor(model), model).toEqual({ OR: [{ usedAt: { lt: sevenDaysAgo } }, { expiresAt: { lt: sevenDaysAgo } }] });
    }
    expect(PRIVACY_RETENTION_DAYS.signupVerification).toBe(7);
  });

  it("deletes OAuth round trips as soon as they expire", async () => {
    await runPrivacyRetention(now);
    expect(whereFor("oAuthConnectState")).toEqual({ expiresAt: { lt: now } });
  });

  it("never deletes a system: marker from the rate-limit table", async () => {
    await runPrivacyRetention(now);
    expect(whereFor("rateLimitHit")).toEqual({
      createdAt: { lt: sevenDaysAgo },
      NOT: { bucket: { startsWith: SYSTEM_BUCKET_PREFIX } },
    });
    expect(SYSTEM_BUCKET_PREFIX).toBe("system:");
  });

  it("a failing table is reported and the rest still run", async () => {
    calls.fail = "passwordResetToken";
    const result = await runPrivacyRetention(now);
    expect(result.errors).toEqual({ passwordResetToken: "passwordResetToken is down" });
    expect(Object.keys(result.deleted).sort()).toEqual(["oauthAuthCode", "oauthConnectState", "rateLimitHit", "signupVerification", "webSessionCode"]);
  });
});
