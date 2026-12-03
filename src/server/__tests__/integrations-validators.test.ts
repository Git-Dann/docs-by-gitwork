import { describe, expect, it } from "vitest";
import { integrationConnectProjectSchema, integrationCreateSchema } from "@/server/validators";

describe("integration request validation (CLAUDE.md §193)", () => {
  it("only knows Jira, and refuses extra fields", () => {
    expect(integrationCreateSchema.parse({ provider: "JIRA" })).toEqual({ provider: "JIRA" });
    expect(() => integrationCreateSchema.parse({ provider: "LINEAR" })).toThrow();
    expect(() => integrationCreateSchema.parse({ provider: "JIRA", clientId: "x" })).toThrow();
  });

  it("takes a site and a real project key, trimmed", () => {
    expect(integrationConnectProjectSchema.parse({ siteId: " cloud-1 ", projectKey: " ABC " })).toEqual({ siteId: "cloud-1", projectKey: "ABC" });
    expect(integrationConnectProjectSchema.parse({ siteId: "c", projectKey: "WEB_2" }).projectKey).toBe("WEB_2");
  });

  it("refuses an empty choice, a key that isn't one, and anything extra", () => {
    expect(() => integrationConnectProjectSchema.parse({ siteId: "", projectKey: "ABC" })).toThrow(/Choose a Jira site/);
    expect(() => integrationConnectProjectSchema.parse({ siteId: "c", projectKey: "" })).toThrow(/Choose a project/);
    expect(() => integrationConnectProjectSchema.parse({ siteId: "c", projectKey: 'ABC" OR project = "X' })).toThrow(/project key/);
    expect(() => integrationConnectProjectSchema.parse({ siteId: "c", projectKey: "1AB" })).toThrow(/project key/);
    expect(() => integrationConnectProjectSchema.parse({ siteId: "c", projectKey: "ABC", status: "CONNECTED" })).toThrow();
  });
});
