// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { IncidentDTO } from "@/lib/monitor-incidents";
import { IncidentList } from "@/components/clients/wiki/monitor-incidents";

/**
 * Resolved incidents are a short history, not a wall of cards (§191). Drives the real list:
 * an open incident keeps its full card and controls; resolved ones are one line each, without
 * acknowledge or "Post update", the latest five shown, and "Show all" reveals the rest.
 */

let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => {
  document.body.innerHTML = "";
});

function incident(id: string, day: number, resolved: boolean): IncidentDTO {
  const start = `2026-11-${String(day).padStart(2, "0")}T12:00:00.000Z`;
  return {
    id,
    monitorId: "m1",
    monitorName: "API",
    kind: "down",
    title: `API is down (${id})`,
    startedAt: start,
    resolvedAt: resolved ? `2026-11-${String(day).padStart(2, "0")}T12:25:00.000Z` : null,
    acknowledgedAt: null,
    acknowledgedByName: null,
    status: resolved ? "resolved" : "investigating",
    updates: [
      { id: `${id}-u1`, status: "investigating", message: "Detected automatically.", isPublic: true, automatic: true, authorName: null, createdAt: start },
    ],
  };
}

async function render(incidents: IncidentDTO[]) {
  const qc = new QueryClient();
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={qc}>
        <IncidentList incidents={incidents} slug="northwind" audience="team" />
      </QueryClientProvider>,
    );
  });
  return root;
}

describe("IncidentList", () => {
  it("keeps an open incident as a card and folds resolved ones into a capped history", async () => {
    const resolved = [1, 2, 3, 4, 5, 6, 7].map((d) => incident(`r${d}`, d, true));
    await render([...resolved, incident("open", 20, false)]);

    const history = host.querySelector("[data-incident-history]")!;
    expect(host.textContent).toContain("Incidents · 1 open");
    expect(host.textContent).toContain("Acknowledge");
    expect(host.querySelectorAll("[data-incident-resolved]")).toHaveLength(5);
    // Newest first, and no controls on the history.
    expect(history.querySelector("[data-incident-resolved]")!.textContent).toContain("(r7)");
    expect(history.textContent).not.toContain("Post update");
    expect(history.textContent).not.toContain("Not acknowledged");

    const showAll = [...history.querySelectorAll("button")].find((b) => b.textContent === "Show all 7")!;
    await act(async () => showAll.click());
    expect(host.querySelectorAll("[data-incident-resolved]")).toHaveLength(7);
    expect(history.textContent).toContain("Show fewer");
  });

  it("with nothing open, leads with the quiet history only", async () => {
    await render([incident("r1", 1, true), incident("r2", 2, true)]);
    expect(host.textContent).toContain("Recent incidents · 2");
    expect(host.textContent).not.toContain("open");
    expect(host.textContent).not.toContain("Show all");
    // The updates are still there, one click (a <details>) away.
    expect(host.querySelector("[data-incident-resolved] details")!.textContent).toContain("Detected automatically.");
  });
});
