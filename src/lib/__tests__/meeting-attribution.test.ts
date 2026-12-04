/**
 * Scribe's choice of client for a Meet call (§218), on the cases that left 28 Fellas Loaded and 19
 * Kernel Gemini notes out of Scribe (Dec 2026).
 */
import { describe, expect, it } from "vitest";
import { attributeMeeting, callInvolvesClient, clientDomains, scribeLookbackDays, scribeShouldIngest, type AttributionClient } from "../meeting-attribution";

const client = (over: Partial<AttributionClient> & Pick<AttributionClient, "id" | "name" | "slug">): AttributionClient => ({
  website: null,
  primaryContactEmail: null,
  ...over,
});
const CLIENTS: AttributionClient[] = [
  client({ id: "fellas", name: "Fellas Loaded", slug: "fellas-loaded" }),
  client({ id: "kernel", name: "Kernel", slug: "kernel", website: "https://kernel.dev" }),
  client({ id: "pollen", name: "Pollen IQ", slug: "pollen-iq", primaryContactEmail: "ops@polleniq.co.uk" }),
  client({ id: "after", name: "After Desk", slug: "after-desk", peopleEmails: ["liam.afterdesk@gmail.com"] }),
  client({ id: "wedge", name: "Wedge", slug: "wedge", crmEmailDomains: ["@wedgegolf.com"] }),
  client({ id: "gitwork", name: "Gitwork", slug: "gitwork", website: "https://gitwork.co.uk", primaryContactEmail: "dan@gitwork.co.uk" }),
];
const pick = (attendees: string[], title: string) => attributeMeeting({ attendees, title }, CLIENTS);

describe("attributeMeeting", () => {
  it("⚠️ a Gmail attendee who is one of the client's people is enough (the domain never was)", () => {
    expect(pick(["dan@gitwork.co.uk", "Liam.AfterDesk@gmail.com"], "Catch up")).toEqual({ clientId: "after", reason: "person" });
  });

  it("an attendee on the client's domain, the CRM's extra domains included", () => {
    expect(pick(["dan@gitwork.co.uk", "sam@kernel.dev"], "Weekly")).toEqual({ clientId: "kernel", reason: "domain" });
    expect(pick(["luke@wedgegolf.com"], "Sync")).toEqual({ clientId: "wedge", reason: "domain" });
  });

  it("the title names the client, however it's spaced", () => {
    expect(pick(["dan@gitwork.co.uk", "someone@gmail.com"], "PollenIQ x Gitwork - Firmware")).toEqual({ clientId: "pollen", reason: "title" });
    expect(pick([], "Fellas Loaded check-in")).toEqual({ clientId: "fellas", reason: "title" });
  });

  it("the client's distinctive first word: \"Fellas x Gitwork\" is Fellas Loaded's", () => {
    expect(pick(["dan@gitwork.co.uk"], "Fellas x Gitwork - Sprint review")).toEqual({ clientId: "fellas", reason: "titleWord" });
  });

  it("⚠️ \"Kernel x Gitwork\" is Kernel's, not Gitwork's, and Gitwork is never picked from a title", () => {
    expect(pick(["dan@gitwork.co.uk"], "Kernel x Gitwork - July check-in")).toEqual({ clientId: "kernel", reason: "title" });
    expect(pick(["dan@gitwork.co.uk", "harry@gitwork.co.uk"], "Gitwork standup")).toBeNull();
  });

  it("our own people never identify a client, even the house one", () => {
    expect(pick(["dan@gitwork.co.uk"], "1:1")).toBeNull();
  });

  it("a common first word doesn't stand for a client (\"After the demo\" isn't After Desk)", () => {
    expect(pick(["x@gmail.com"], "After the demo")).toBeNull();
  });

  it("\"Luke x Dan\" names no client: nothing is guessed", () => {
    expect(pick(["dan@gitwork.co.uk", "luke.personal@gmail.com"], "Luke x Dan")).toBeNull();
  });

  it("two clients at the same level is ambiguous: nothing is guessed", () => {
    expect(pick([], "Kernel and Wedge roadmap")).toBeNull();
  });

  it("a stronger signal wins over a title naming someone else", () => {
    expect(pick(["sam@kernel.dev"], "Wedge prep")).toEqual({ clientId: "kernel", reason: "domain" });
  });
});

describe("callInvolvesClient (a client's own Recent calls)", () => {
  it("lists a call the automatic pass would file under it", () => {
    const fellas = CLIENTS[0];
    expect(callInvolvesClient({ attendees: [], title: "Fellas x Gitwork" }, fellas)).toBe(true);
    expect(callInvolvesClient({ attendees: [], title: "Kernel x Gitwork" }, fellas)).toBe(false);
  });

  it("the Gitwork client's page doesn't list every \"Client x Gitwork\" call", () => {
    expect(callInvolvesClient({ attendees: [], title: "Kernel x Gitwork" }, CLIENTS[5])).toBe(false);
  });
});

describe("clientDomains", () => {
  it("website, contact, invoice and CRM domains, never free mail or ours", () => {
    expect(
      clientDomains(client({ id: "x", name: "X", slug: "x", website: "www.x.io", primaryContactEmail: "a@gmail.com", invoiceEmail: "b@x-billing.com", crmEmailDomains: ["@X.co"] })),
    ).toEqual(["x.io", "x-billing.com", "x.co"]);
    expect(clientDomains(CLIENTS[5])).toEqual([]);
  });
});

describe("scribeLookbackDays", () => {
  it("two days unless a catch-up asks for more, capped at 120; nonsense is the default", () => {
    expect(scribeLookbackDays(null)).toBe(2);
    expect(scribeLookbackDays("90")).toBe(90);
    expect(scribeLookbackDays("400")).toBe(120);
    expect(scribeLookbackDays("0")).toBe(2);
    expect(scribeLookbackDays("abc")).toBe(2);
    expect(scribeLookbackDays("1.5")).toBe(2);
  });
});

describe("scribeShouldIngest", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  it("a new call, yes; a summarised one, never", () => {
    expect(scribeShouldIngest(undefined, "2026-08-01T10:00:00Z", now)).toBe(true);
    expect(scribeShouldIngest("SUMMARISED", "2026-12-04T10:00:00Z", now)).toBe(false);
  });

  it("a call with no notes is retried while they could still land, then left alone", () => {
    expect(scribeShouldIngest("NO_TRANSCRIPT", "2026-12-04T10:00:00Z", now)).toBe(true);
    // ⚠️ Fetched again every run, six of these at the old end stalled a 120-day catch-up.
    expect(scribeShouldIngest("NO_TRANSCRIPT", "2026-08-01T10:00:00Z", now)).toBe(false);
    expect(scribeShouldIngest("ERROR", null, now)).toBe(false);
  });
});
