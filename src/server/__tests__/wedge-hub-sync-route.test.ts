/** The cron route says a failure is one (§464): run-cron.sh only calls a 2xx a success. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const run = vi.hoisted(() => vi.fn());
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/bootstrap", () => ({ ensureBaseRecords: async () => ({ workspace: { id: "ws_gitwork" } }) }));
vi.mock("@/server/cron-single-run", () => ({ runOnce: async (_key: string, fn: () => unknown) => fn() }));
vi.mock("@/server/wedge-hub-sync", () => ({ runWedgeHubSync: run }));
vi.mock("@/server/system-markers", () => ({ markSystem: async () => {} }));

import { GET } from "@/app/api/cron/wedge-hub-sync/route";

const call = (secret = "cron-secret") => GET(new NextRequest("http://localhost/api/cron/wedge-hub-sync", { headers: { authorization: `Bearer ${secret}` } }));

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "cron-secret");
  run.mockReset();
});

describe("GET /api/cron/wedge-hub-sync", () => {
  it("needs the cron secret", async () => {
    expect((await call("wrong")).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it("is a 200 when it is off, and when everything went", async () => {
    for (const result of [{ skipped: "Off" }, { ok: true, notes: { sent: 3 } }]) {
      run.mockResolvedValue(result);
      const res = await call();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(result);
    }
    expect(run).toHaveBeenCalledWith("ws_gitwork");
  });

  it("is a 502 with the counts when the hub refused anything", async () => {
    run.mockResolvedValue({ ok: false, error: "The hub refused the key.", notes: { sent: 0, notSent: 6 } });
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "The hub refused the key.", details: { notes: { sent: 0, notSent: 6 } } });
  });
});
