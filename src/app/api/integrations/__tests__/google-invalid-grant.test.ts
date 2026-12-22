/**
 * A revoked or expired Google sign-in reads as "not connected" on the dashboard's calendar and
 * mail cards, as it does in Backstage, rather than as a failed request (§430).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const g = vi.hoisted(() => ({ fail: null as Error | null }));
vi.mock("@/server/google-auth", () => ({
  getUserGoogleAuth: async () => ({ ok: true, client: {}, email: "dan@example.com" }),
}));
vi.mock("googleapis", () => {
  const reject = async () => {
    if (g.fail) throw g.fail;
    return { data: {} };
  };
  return {
    google: {
      calendar: () => ({ events: { list: reject } }),
      gmail: () => ({ users: { messages: { list: reject, get: reject } } }),
    },
  };
});

import { GET as calendarGET } from "../calendar/route";
import { GET as gmailGET } from "../gmail/route";

async function body(res: Response) {
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  g.fail = new Error("invalid_grant");
});

describe("Google sign-in revoked", () => {
  it("the calendar card says not connected", async () => {
    const r = await body(await calendarGET());
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.json)).toContain('"connected":false');
  });

  it("the mail card says not connected", async () => {
    const r = await body(await gmailGET(new Request("http://localhost/api/integrations/gmail")));
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.json)).toContain('"connected":false');
  });

  it("any other Google failure is still an error", async () => {
    g.fail = new Error("Backend Error");
    expect((await calendarGET()).status).toBeGreaterThanOrEqual(400);
  });
});
