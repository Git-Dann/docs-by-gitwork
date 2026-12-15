import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
import { demoHrefFor } from "../use-demo-nav";

describe("demoHrefFor", () => {
  it("maps the real app links the demo covers", () => {
    expect(demoHrefFor("/app/portal/northwind/wiki")).toBe("/demo/wiki");
    expect(demoHrefFor("/app/portal/northwind/tasks")).toBe("/demo/tasks");
    expect(demoHrefFor("/app/portal/northwind")).toBe("/demo/portal");
    expect(demoHrefFor("/app/docs/doc-1")).toBe("/demo/docs/doc-1?tab=builder");
    // §367: a Press card used to open "/demo/docs/press?tab=builder", an empty builder.
    expect(demoHrefFor("/app/docs/press/press-quote")).toBe("/demo/docs/press/press-quote");
    expect(demoHrefFor("/app/pulse")).toBe("/demo/pulse");
    expect(demoHrefFor("/app/pulse/embed")).toBe("/demo/pulse/growth");
    expect(demoHrefFor("/app/pulse/projects/p1")).toBe("/demo/pulse/projects/p1");
    expect(demoHrefFor("/app/pulse/scan-1")).toBe("/demo/pulse/scan-1");
  });

  // §354: these used to be swallowed (a dead click) or, for bare /app, leave for the login page.
  it("maps HQ's places and the sidebar products the demo has pages for", () => {
    expect(demoHrefFor("/app")).toBe("/demo/hq");
    expect(demoHrefFor("/app/")).toBe("/demo/hq");
    expect(demoHrefFor("/app?tab=desk")).toBe("/demo/hq");
    expect(demoHrefFor("/app/money")).toBe("/demo/money");
    expect(demoHrefFor("/app/monitors")).toBe("/demo/monitors");
    expect(demoHrefFor("/app/inbox")).toBe("/demo/inbox");
    expect(demoHrefFor("/app/studio")).toBe("/demo/studio");
    expect(demoHrefFor("/app/backstage")).toBe("/demo/backstage");
    expect(demoHrefFor("/app/backstage/commitments")).toBe("/demo/backstage/commitments");
    expect(demoHrefFor("/app/staff")).toBe("/demo/staff");
    expect(demoHrefFor("/app/staff/suppliers")).toBe("/demo/staff/suppliers");
    expect(demoHrefFor("/app/staff/person-1")).toBe("/demo/staff/person-1");
    // Dispatch's page (§371): the knowledge base's own links to it stay inside the demo.
    expect(demoHrefFor("/app/dispatch/knowledge")).toBe("/demo/knowledge");
    expect(demoHrefFor("/app/dispatch/library")).toBe("/demo/knowledge?tab=library");
  });

  it("every HQ card the demo shows has a demo page", async () => {
    const { DEMO_HQ_PLACES } = await import("@/components/demo/demo-hq-places");
    const { HQ_PLACE_HREFS } = await import("@/components/dashboard/hq-header");
    for (const place of DEMO_HQ_PLACES) expect(demoHrefFor(HQ_PLACE_HREFS[place]), place).not.toBeNull();
  });

  it("returns null for anything the demo doesn't have, so it is swallowed", () => {
    expect(demoHrefFor("/app/settings")).toBeNull();
    expect(demoHrefFor("/app/docs/analytics")).toBeNull();
    expect(demoHrefFor("https://example.com")).toBeNull();
  });
});
