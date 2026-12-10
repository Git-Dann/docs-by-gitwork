import { describe, expect, it } from "vitest";
import { encodeStripeForm, signStripePayload, verifyStripeSignature } from "../stripe";

const SECRET = "whsec_test_secret";
const BODY = JSON.stringify({ id: "evt_1", type: "invoice.paid", data: { object: {} } });
const NOW = 1_800_000_000;

describe("verifyStripeSignature (Stripe's t=…,v1=… scheme)", () => {
  it("accepts a correctly signed, fresh payload", () => {
    expect(verifyStripeSignature(BODY, signStripePayload(BODY, SECRET, NOW), SECRET, NOW)).toEqual({ ok: true });
  });

  it("accepts when any one of several v1 signatures matches (secret rotation)", () => {
    const good = signStripePayload(BODY, SECRET, NOW).split(",")[1];
    const header = `t=${NOW},v1=${"0".repeat(64)},${good}`;
    expect(verifyStripeSignature(BODY, header, SECRET, NOW).ok).toBe(true);
  });

  it("refuses a missing or malformed header", () => {
    expect(verifyStripeSignature(BODY, null, SECRET, NOW)).toMatchObject({ ok: false, reason: "missing" });
    expect(verifyStripeSignature(BODY, "garbage", SECRET, NOW)).toMatchObject({ ok: false });
    expect(verifyStripeSignature(BODY, `t=${NOW}`, SECRET, NOW)).toMatchObject({ ok: false });
  });

  it("refuses a body that was changed after signing", () => {
    const header = signStripePayload(BODY, SECRET, NOW);
    expect(verifyStripeSignature(BODY.replace("invoice.paid", "invoice.payment_failed"), header, SECRET, NOW)).toMatchObject({ ok: false, reason: "mismatch" });
  });

  it("refuses the wrong secret", () => {
    expect(verifyStripeSignature(BODY, signStripePayload(BODY, "whsec_other", NOW), SECRET, NOW)).toMatchObject({ ok: false, reason: "mismatch" });
  });

  it("refuses a replay older than five minutes, and accepts one just inside", () => {
    const header = signStripePayload(BODY, SECRET, NOW);
    expect(verifyStripeSignature(BODY, header, SECRET, NOW + 301)).toMatchObject({ ok: false, reason: "stale" });
    expect(verifyStripeSignature(BODY, header, SECRET, NOW + 300).ok).toBe(true);
  });
});

describe("encodeStripeForm", () => {
  it("encodes nested objects and arrays the way Stripe reads them", () => {
    const out = encodeStripeForm({
      mode: "subscription",
      line_items: [{ price: "price_123", quantity: 3 }],
      metadata: { workspaceId: "w 1" },
      skipped: null,
    });
    const decoded = decodeURIComponent(out);
    expect(decoded).toContain("mode=subscription");
    expect(decoded).toContain("line_items[0][price]=price_123");
    expect(decoded).toContain("line_items[0][quantity]=3");
    expect(out).toContain("metadata%5BworkspaceId%5D=w%201");
    expect(decoded).not.toContain("skipped");
  });
});
