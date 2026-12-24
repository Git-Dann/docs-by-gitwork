import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SECRET_FORMATS } from "@/server/pulse-checks/secret-formats";
import { COULD_BE_SECRET, everyFileChecks, readEveryFile, secretSites } from "../every-file";

// Built from parts so that no scanner (ours included) reads this file as holding a key.
const STRIPE = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc9Zq"].join("_");
const BODY = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKjMzEfYyjiWA4R4/M2bS1GB4t7NXp98C3SC6dVMvDuictGeurT8jNbvJZHtCSuYEvu";
const PEM = `-----BEGIN ${"PRIVATE"} KEY-----\n${BODY.slice(0, 64)}\n${BODY.slice(64)}\n-----END ${"PRIVATE"} KEY-----`;
const jwt = (claims: object) => ["eyJhbGciOiJIUzI1NiJ9", Buffer.from(JSON.stringify(claims)).toString("base64url"), "c2lnbmF0dXJlLXNpZ25hdHVyZS1zaWduYXR1cmU"].join(".");

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
function repo(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "every-"));
  dirs.push(dir);
  for (const [p, t] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), t); }
  return { dir, files: Object.keys(files) };
}
const secretOf = (r: Awaited<ReturnType<typeof readEveryFile>>) => everyFileChecks(r).checks.find((c) => c.checkKey === "repo_secret_keys");

describe("reading every file", () => {
  it("finds a key in the last of many ordinary files, and never repeats it", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 60; i++) files[`src/a${i}.ts`] = "export const x = 1;\n";
    files["src/zz/billing.ts"] = `// billing\nconst key = "${STRIPE}";\n`;
    const c = secretOf(await readEveryFile(repo(files)))!;
    expect(c.status).toBe("FAIL");
    expect(c.detail).toContain("src/zz/billing.ts:2");
    expect(JSON.stringify(c)).not.toContain(STRIPE.slice(8));
  });

  it("passes a clean repository and says how much it read", async () => {
    const r = await readEveryFile(repo({ "src/a.ts": "export {}", "README.md": "Set sk_live_your_key_here", "logo.png": "x" }));
    const c = secretOf(r)!;
    expect(c).toMatchObject({ status: "PASS", confidence: "HIGH" });
    expect(c.detail).toContain("all 2 text files");
    expect(everyFileChecks(r).answered).toContain("web_tls_verification_disabled");
  });

  it("gives no answer when it ran out of time, so the sampled one stays", async () => {
    let t = 0;
    const r = await readEveryFile({ ...repo({ "a.ts": "1", "b.ts": "2" }), now: () => (t += 100_000) });
    expect(r.complete).toBe(false);
    expect(everyFileChecks(r)).toEqual({ checks: [], answered: [] });
  });

  it("names a file too large to read instead of passing over it", async () => {
    const c = secretOf(await readEveryFile(repo({ "a.ts": "1", "data/big.json": "x".repeat(2_100_000) })))!;
    expect(c).toMatchObject({ status: "PASS", confidence: "MEDIUM" });
    expect(c.detail).toContain("Read 1 of 2");
    expect(c.detail).toContain("data/big.json");
  });

  it("notes keys in tests and examples without calling them a leak", async () => {
    const c = secretOf(await readEveryFile(repo({ "src/__tests__/pay.test.ts": `const k = "${STRIPE}"`, "certs/localhost.key": PEM })))!;
    expect(c.status).toBe("PASS");
    expect(c.detail).toContain("Check that they were made up");
  });

  it("replaces the sampled dangerous-code answers with ones from every shipped file", async () => {
    const r = everyFileChecks(await readEveryFile(repo({
      "src/deep/client.ts": "new Agent({ rejectUnauthorized: false })",
      "src/docs.ts": "const fix = 'Remove `rejectUnauthorized: false` from the options';",
      "src/__tests__/client.test.ts": "new Agent({ rejectUnauthorized: false })",
    })));
    expect(r.checks.find((c) => c.checkKey === "web_tls_verification_disabled")?.evidence).toBe("src/deep/client.ts");
  });
});

describe("secretSites", () => {
  it("needs a key after a private key's header", () => {
    expect(secretSites("k.pem", PEM).secrets).toHaveLength(1);
    expect(secretSites("k.ts", JSON.stringify({ private_key: PEM })).secrets).toHaveLength(1);
    expect(secretSites("k.ts", `key.replace("-----BEGIN ${"PRIVATE"} KEY-----", "").replace(/\\n/g, "")`).secrets).toEqual([]);
  });
  it("reads a Supabase key's role, and knows the public demo one", () => {
    expect(secretSites("a.ts", `k = "${jwt({ role: "service_role", ref: "abc" })}"`).secrets.map((s) => s.kind)).toEqual(["Supabase service_role key"]);
    expect(secretSites("a.ts", `k = "${jwt({ role: "anon", ref: "abc" })}"`).secrets).toEqual([]);
    expect(secretSites("a.ts", `k = "${jwt({ role: "service_role", iss: "supabase-demo" })}"`).secrets).toEqual([]);
  });
  it("looks for every format the scanner knows", () => {
    const starts = ["sk_live_", "rk_live_", "pk_live_", "AKIA", "ASIA", "AIza", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "xoxb-", "sk-ant-", "sk-", "SK0123abcd", "SG.", "sb_secret_", "sk-or-v1-", "gsk_", "xai-", "pplx-", "r8_", "hf_", `-----BEGIN RSA ${"PRIVATE"} KEY`];
    for (const s of starts) expect(new RegExp(COULD_BE_SECRET.source).test(` ${s}`), s).toBe(true);
    // A new format needs its first characters in COULD_BE_SECRET, and in the list above.
    expect(SECRET_FORMATS).toHaveLength(18);
  });
});
