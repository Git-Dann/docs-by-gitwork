/**
 * What a page would be like without one company's files. Pure: the loads are done by
 * pulse-agents/speed-without-agent.ts, and the words are shared with the page.
 */
import type { SpeedThirdParty } from "@/types/pulse-speed";
import type { SpeedWithout, WithoutChange, WithoutCompany } from "@/types/pulse-speed-without";
import { median } from "./metrics";
import { saySeconds } from "./words";

export interface QuickLoad {
  fcpMs: number | null;
  lcpMs: number | null;
  /** What the main content was. When it changes, two times are not of the same thing. */
  lcpElement: string | null;
  busyMs: number | null;
  endMs: number;
}

export const MOST_COMPANIES = 3;
export const LOADS_EACH = 3;
const SMALLEST_CHANGE_MS = 300;

/** The three that cost most. A company that serves the site's own files cannot be taken out. */
export function companiesToTry(parties: readonly SpeedThirdParty[]): SpeedThirdParty[] {
  return parties.filter((p) => !p.hosting && p.requests > 0).slice(0, MOST_COMPANIES);
}

const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
const usual = (loads: readonly QuickLoad[]) => {
  const names = loads.map((l) => l.lcpElement);
  return [...names].sort((a, b) => names.filter((n) => n === b).length - names.filter((n) => n === a).length)[0] ?? null;
};

/** A difference counts when it is over 300 ms and bigger than the same page differs from itself. */
function change(what: WithoutChange["what"], pick: (l: QuickLoad) => number | null, before: readonly QuickLoad[], after: readonly QuickLoad[]): WithoutChange | null {
  const a = before.map(pick).filter((v): v is number => v !== null);
  const b = after.map(pick).filter((v): v is number => v !== null);
  if (a.length < LOADS_EACH || b.length < LOADS_EACH) return null;
  const withMs = Math.round(median(a)!);
  const withoutMs = Math.round(median(b)!);
  const by = Math.abs(withMs - withoutMs);
  return by > SMALLEST_CHANGE_MS && by > Math.max(spread(a), spread(b)) ? { what, withMs, withoutMs } : null;
}

/** Null when there were too few loads to say. */
export function changesWithout(before: readonly QuickLoad[], after: readonly QuickLoad[]): WithoutChange[] | null {
  const drawn = (loads: readonly QuickLoad[]) => loads.filter((l) => l.fcpMs !== null);
  if (drawn(before).length < LOADS_EACH || drawn(after).length < LOADS_EACH) return null;
  // If the company's own banner was the main content, taking it out leaves a different page.
  const same = usual(before) !== null && usual(before) === usual(after);
  const seen = (same ? change("main-content", (l) => l.lcpMs, before, after) : null) ?? change("first-paint", (l) => l.fcpMs, before, after);
  const busy = change("busy", (l) => l.busyMs, before, after);
  return [seen, busy].filter((c): c is WithoutChange => c !== null);
}

export function sayChanges(r: WithoutCompany): string {
  if (r.changes === null) return `Pulse could not get enough good loads to say what the page is like without ${r.name}.`;
  if (r.changes.length === 0) return `Without ${r.name}: no measurable difference.`;
  const parts = r.changes.map(({ what, withMs, withoutMs }) => {
    const by = saySeconds(Math.abs(withMs - withoutMs));
    const instead = `(${saySeconds(withoutMs)} instead of ${saySeconds(withMs)})`;
    const sooner = withoutMs < withMs;
    if (what === "busy") return `the phone is busy for ${by} ${sooner ? "less" : "more"} ${instead}`;
    return `${what === "main-content" ? "the main content shows" : "the first thing shows"} ${by} ${sooner ? "sooner" : "later"} ${instead}`;
  });
  return `Without ${r.name} ${parts.join(", and ")}.`;
}

export function sayOutage(r: WithoutCompany): string | null {
  if (r.outage === "SHOWS") return `If ${r.name} stopped answering, the page would still show.`;
  if (r.outage === "BLANK") return `If ${r.name} stopped answering, the page would stay blank: it still was after ${saySeconds(r.outageWatchedMs ?? 0)}.`;
  return null;
}

/** A run that has said nothing for this long died with its server. */
export const WITHOUT_STALE_MS = 8 * 60_000;

export function settleWithout(value: unknown, now = Date.now()): SpeedWithout | null {
  if (!value || typeof value !== "object" || !("runId" in value)) return null;
  const r = value as SpeedWithout;
  if (r.status === "RUNNING" && now - Date.parse(r.startedAt) > WITHOUT_STALE_MS) {
    return { ...r, status: "FAILED", error: "The last test stopped part-way, most likely because Foundry restarted. Try again." };
  }
  return r;
}
