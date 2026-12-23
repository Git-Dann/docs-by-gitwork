import { describe, expect, it } from "vitest";
import { integrationCreateSchema, integrationCredentialsSchema, integrationDecisionsSchema, integrationScopeSchema } from "@/server/validators";
import { PROVIDERS } from "@/lib/integrations/providers";

describe("integration request validation (CLAUDE.md §193, §445)", () => {
  it("takes every provider there is, and no other", () => {
    for (const p of PROVIDERS) expect(integrationCreateSchema.safeParse({ provider: p.id }).success, p.id).toBe(true);
    for (const bad of [{ provider: "BASECAMP" }, { provider: "PUSH", links: ["https://a.test"] }, {}, { provider: "LINEAR", clientId: "x" }, { provider: "LINEAR", links: ["https://a.test"] }]) expect(integrationCreateSchema.safeParse(bad).success).toBe(false);
  });
  it("bounds what the collector is given", () => {
    expect(integrationCreateSchema.parse({ provider: "AI", links: [" https://a.test "], brief: "x" })).toEqual({ provider: "AI", links: ["https://a.test"], brief: "x" });
    expect(() => integrationCreateSchema.parse({ provider: "AI", links: Array(6).fill("https://a.test") })).toThrow(/Add up to 5 links/);
    expect(() => integrationCreateSchema.parse({ provider: "AI", text: "x".repeat(60_001) })).toThrow(/60,000/);
  });
  it("bounds pasted keys, and needs both halves of a choice", () => {
    expect(() => integrationCredentialsSchema.parse({ fields: { apiKey: "x".repeat(4001) } })).toThrow(/too long/);
    expect(() => integrationCredentialsSchema.parse({ fields: { apiKey: 4 } })).toThrow();
    expect(() => integrationScopeSchema.parse({ groupId: "a", scopeId: " " })).toThrow(/Choose one/);
  });
  it("only a link names a card", () => {
    expect(integrationDecisionsSchema.safeParse({ decisions: [{ id: "a", action: "link", taskId: "t" }, { id: "b", action: "create" }, { id: "c", action: "skip" }] }).success).toBe(true);
    for (const d of [{ id: "a", action: "link" }, { id: "a", action: "create", taskId: "t" }, { id: "a", action: "delete" }]) expect(integrationDecisionsSchema.safeParse({ decisions: [d] }).success).toBe(false);
    expect(integrationDecisionsSchema.safeParse({ decisions: [] }).success).toBe(false);
  });
});
