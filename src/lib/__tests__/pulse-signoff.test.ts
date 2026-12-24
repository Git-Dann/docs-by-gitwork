import { describe, expect, it } from "vitest";
import { SIGN_OFF_QUESTIONS, latestSignOffs, signOffState, type SignOff } from "../pulse-signoff";
import { staleDecision, type FindingState } from "../pulse-findings";
import { personalKinds } from "../pulse-map/personal";
import { dataDiagram, systemDiagram } from "../pulse-map/diagram";
import type { ProductMap } from "@/types/pulse-map";

const q = SIGN_OFF_QUESTIONS[0]; // six months
const said = (answer: SignOff["answer"], at: string): SignOff => ({ question: q.id, answer, note: null, byName: "A", at });

describe("sign-offs", () => {
  it("lets a yes go old, and never a 'doesn't apply'", () => {
    const now = new Date("2026-12-24T00:00:00Z");
    expect(signOffState(q, said("YES", "2026-11-01T00:00:00Z"), now)).toBe("yes");
    expect(signOffState(q, said("YES", "2026-03-01T00:00:00Z"), now)).toBe("old");
    expect(signOffState(q, said("NOT_NEEDED", "2020-03-01T00:00:00Z"), now)).toBe("not_needed");
    expect(signOffState(q, undefined, now)).toBe("none");
  });
  it("reads the newest answer, whatever order they come in", () => {
    expect(latestSignOffs([said("YES", "2026-01-01T00:00:00Z"), said("NOT_YET", "2026-02-01T00:00:00Z")]).get(q.id)?.answer).toBe("NOT_YET");
  });
});

describe("an accepted risk with a date", () => {
  const check = { checkKey: "k", label: "K", category: "Security", status: "WARN", detail: "x" };
  const state = { checkKey: "k", decision: "ACCEPTED_RISK", note: null, taskId: null, decidedByName: null, decidedAt: null, decisionStatus: "WARN", reviewAt: "2027-01-10T00:00:00Z" } as FindingState;
  it("holds until the date and comes back on it", () => {
    expect(staleDecision(check, state, Date.parse("2027-01-09T00:00:00Z"))).toBeNull();
    expect(staleDecision(check, state, Date.parse("2027-01-10T00:00:00Z"))).toBe("due");
    expect(staleDecision(check, { ...state, reviewAt: null }, Date.parse("2030-01-01T00:00:00Z"))).toBeNull();
  });
});

describe("personal data by field name", () => {
  it("finds what a field holds, in any naming style", () => {
    expect(personalKinds(["id", "contactEmail", "phone_number", "dateOfBirth", "addressLine1"])).toEqual(["date of birth", "email", "phone", "home or postal address"]);
  });
  it("leaves alone switches, times and addresses that are not a person's", () => {
    expect(personalKinds(["hasPhone", "showEmail", "emailSentAt", "walletAddress", "name", "zipFile", "description", "ship", "latency"])).toEqual([]);
    expect(personalKinds(["ipAddress", "emailAddress"])).toEqual(["email", "IP address"]);
  });
});

describe("diagrams", () => {
  it("draws each join once, and nothing when nothing joins", () => {
    const m = (name: string, links: string[]) => ({ name, links, fields: 1, file: "s" });
    expect(dataDiagram([m("User", ["Post"]), m("Post", ["User"])])?.match(/\}o--o\{/g)).toHaveLength(1);
    expect(dataDiagram([m("User", [])])).toBeNull();
  });
  it("cannot be broken out of by a name from the repository", () => {
    const map = { repo: 'o/a"]\n click app "javascript:x"', modelCount: 0, jobs: [], services: [{ name: 'X"]\nend', what: "<script>", because: "" }] } as unknown as ProductMap;
    const out = systemDiagram(map);
    expect(out.split("\n")).toHaveLength(3);
    expect(out).not.toMatch(/<script|""|"javascript/);
  });
});
