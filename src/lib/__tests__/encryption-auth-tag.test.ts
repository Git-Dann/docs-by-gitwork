/**
 * decrypt() accepts only a full 16-byte GCM tag (§430): a truncated tag is refused rather
 * than checked against fewer bytes.
 */
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
});

describe("decrypt auth tag", () => {
  it("round-trips with the full tag", async () => {
    const { encrypt, decrypt } = await import("../encryption");
    expect(decrypt(encrypt("sort code 12-34-56"))).toBe("sort code 12-34-56");
  });

  it("refuses a truncated tag", async () => {
    const { encrypt, decrypt } = await import("../encryption");
    const env = JSON.parse(encrypt("secret")) as { tag: string };
    for (const bytes of [4, 8, 12, 15]) {
      const short = { ...env, tag: Buffer.from(env.tag, "base64").subarray(0, bytes).toString("base64") };
      expect(() => decrypt(JSON.stringify(short))).toThrow(/auth tag/);
    }
  });
});
