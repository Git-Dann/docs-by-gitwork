import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-account", () => ({ useAccount: () => ({ data: null }) }));
vi.mock("@/hooks/use-backstage", () => ({ useStaffingAlerts: () => ({ data: null }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app" }));

const { hqPlaceForPath } = await import("../hq-layout-header");

describe("HQ's shared header outlines the place you're on (§286)", () => {
  it("reads it from the URL", () => {
    expect(hqPlaceForPath("/app")).toBe("dashboard");
    expect(hqPlaceForPath("/app/my-work")).toBe("my-work");
    expect(hqPlaceForPath("/app/social")).toBe("social");
    expect(hqPlaceForPath("/app/recordings")).toBe("recordings");
    expect(hqPlaceForPath("/app/money")).toBe("money");
    expect(hqPlaceForPath("/app/analytics")).toBe("analytics");
    expect(hqPlaceForPath("/app/starters")).toBe("starters");
    expect(hqPlaceForPath(null)).toBe("dashboard");
  });
});
