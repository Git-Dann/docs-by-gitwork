import { describe, expect, it } from "vitest";
import { isSecretPath, redactSecrets } from "../redact";

// Built from parts so no scanner reads this file as a leak.
const stripe = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dcAbCdEf12"].join("_");
const jwt = (role: string) => ["eyJhbGciOiJIUzI1NiJ9", Buffer.from(JSON.stringify({ iss: "supabase", role })).toString("base64url"), "c2lnbmF0dXJlLXZhbHVl"].join(".");

describe("isSecretPath", () => {
  it.each([".env", "apps/web/.env.local", ".env.example", "certs/server.key", "a/b/id_rsa", "service-account-prod.json", ".npmrc", "infra/prod.tfvars"])("never reads %s", (p) => expect(isSecretPath(p)).toBe(true));
  it.each(["src/env.ts", "lib/keys.ts", "app/api/tokens/route.ts", "src/environment/index.ts"])("reads %s", (p) => expect(isSecretPath(p)).toBe(false));
});

describe("redactSecrets", () => {
  it("removes a key, a private key block, a URL password and a named literal, and keeps every line number", () => {
    const text = [
      `const s = new Stripe("${stripe}");`,
      "const pem = `-----BEGIN RSA PRIVATE KEY-----",
      "MIIEabcdef",
      "-----END RSA PRIVATE KEY-----`;",
      'const url = "postgres://app:hunter2secret@db.example.com/app";',
      'const apiSecret = "9f8e7d6c5b4a39281706";',
      "last line",
    ].join("\n");
    const r = redactSecrets(text);
    for (const leak of [stripe, "MIIEabcdef", "hunter2secret", "9f8e7d6c5b4a39281706"]) expect(r.text).not.toContain(leak);
    expect(r.text.split("\n")).toHaveLength(7);
    expect(r.text.split("\n")[6]).toBe("last line");
    expect(r.count).toBeGreaterThanOrEqual(4);
  });

  it("says which role a JWT carried, because a service role key and an anon key are different findings", () => {
    expect(redactSecrets(`const k = "${jwt("service_role")}"`).text).toContain("[REDACTED JWT with role service_role]");
    expect(redactSecrets(`const k = "${jwt("anon")}"`).text).toContain("role anon");
  });

  it("leaves ordinary code alone", () => {
    const code = [
      "const password = formData.get(\"password\") as string;",
      "const apiKey = process.env.OPENAI_API_KEY;",
      'const secretPath = "/settings/secrets/list";',
      'const passwordError = "invalid-password-please-retry";',
      'const db = "postgres://localhost:5432/app";',
    ].join("\n");
    expect(redactSecrets(code)).toEqual({ text: code, count: 0 });
  });

  it.each([
    ['const ADMIN_PASSWORD = "Summer2024!"', "Summer2024!"],
    [`const token = "${"a8f5f167"}${"f44f4964e6c998dee827110c"}"`, "f44f4964e6c998dee827110c"],
    ["DB_PASS = 'pr0d-db!pass'", "pr0d-db!pass"],
    ['const pwd = "hunter2!!"', "hunter2!!"],
    ['const apiSecret: string = "a8f5f167f44f"', "a8f5f167f44f"],
    ['PASSWORD: str = "Tr0ub4dor"', "Tr0ub4dor"],
    ["ALTER ROLE app WITH PASSWORD 'letmein';", "letmein"],
    [`if (req.headers.get("x-cron") !== "${"a8f5f167f44f4964"}${"e6c998dee827110c"}")`, "e6c998dee827110c"],
    [`const k = "${"dGhpc0lzQVJhbmRvbVNl"}${"Y3JldDEyMzQ1Njc4OTA="}"`, "Y3JldDEyMzQ1Njc4OTA"],
  ])("removes the credential in %s", (line, secret) => {
    const r = redactSecrets(line);
    expect(r.text).not.toContain(secret);
    expect(r.count).toBe(1);
  });

  it("keeps the names, labels and paths a reviewer needs", () => {
    const code = [
      'type Token = "access" | "refresh";',
      'const tokenType: string = "access-token";',
      'const passport = "required field";',
      'const pass = "passed";',
      'const href = "/docs/getting-started-with-your-first-deployment-2024/Overview";',
      'const cls = "flex-items-center-justify-between-rounded-lg-border-2";',
      'if (password === "") return;',
    ].join("\n");
    expect(redactSecrets(code)).toEqual({ text: code, count: 0 });
  });

  it("stays fast on a file written to slow it down", () => {
    const started = performance.now();
    redactSecrets("secret".repeat(40_000));
    redactSecrets(`${"password ".repeat(20_000)}`);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
