// @vitest-environment node
//
// A certificate with a link missing used to end the scan with "certificate was rejected". It now
// carries on when the missing certificate was found and proved, and says why when it was not.

import { beforeEach, describe, expect, it, vi } from "vitest";

let repaired = false;
const repairChain = vi.fn();
const refuse = (code: string) => Object.assign(new TypeError("fetch failed"), { cause: { code, message: code } });
let code = "UNABLE_TO_VERIFY_LEAF_SIGNATURE";

vi.mock("@/server/pulse-checks/tls-health", async (orig) => ({ ...(await orig<object>()), repairChain: (host: string) => repairChain(host) }));
vi.mock("@/server/pulse-lite/url-guard", async (orig) => ({
  ...(await orig<object>()),
  fetchScannableUrl: vi.fn(async (url: string) => {
    if (!repaired && url.startsWith("https:")) throw refuse(code);
    if (!url.startsWith("https:")) throw refuse("ECONNREFUSED");
    const r = new Response("%PDF-1.4", { status: 200, headers: { "content-type": "application/pdf" } });
    Object.defineProperty(r, "url", { value: "https://site.test/" });
    return r;
  }),
}));

import { runUrlChecks } from "@/server/pulse-scan";

const scan = async () => {
  const { checks } = await runUrlChecks("https://site.test", "WEB_APP");
  return (key: string) => checks.find((c) => c.checkKey === key);
};
beforeEach(() => { repaired = false; code = "UNABLE_TO_VERIFY_LEAF_SIGNATURE"; repairChain.mockReset(); });

describe("a site whose certificate chain is incomplete", () => {
  it("is read once the missing certificate is proved, and still marked down", async () => {
    repairChain.mockImplementation(async (host: string) => { if (host !== "site.test") return null; repaired = true; return { issuer: "Test CA G2" }; });
    const check = await scan();
    expect(check("ssl_valid")).toMatchObject({ status: "WARN", detail: expect.stringContaining("Test CA G2") });
    expect(check("target_content_accessible")?.detail).not.toContain("rejected");
    expect(repairChain.mock.calls.flat().sort()).toEqual(["site.test", "www.site.test"]);
  });
  it("stops, and says what the error means, when it cannot be proved", async () => {
    repairChain.mockResolvedValue(null);
    const check = await scan();
    expect(check("ssl_valid")?.status).toBe("FAIL");
    expect(check("ssl_valid")?.detail).toMatch(/certificate was rejected \(UNABLE_TO_VERIFY_LEAF_SIGNATURE\)\. The server does not send/);
  });
  it("never tries to get round any other certificate fault", async () => {
    for (const [other, says] of [["CERT_HAS_EXPIRED", "expired"], ["DEPTH_ZERO_SELF_SIGNED_CERT", "not issued by"], ["ERR_TLS_CERT_ALTNAME_INVALID", "different address"]]) {
      code = other;
      expect((await scan())("ssl_valid")).toMatchObject({ status: "FAIL", detail: expect.stringContaining(says) });
    }
    expect(repairChain).not.toHaveBeenCalled();
  });
});
