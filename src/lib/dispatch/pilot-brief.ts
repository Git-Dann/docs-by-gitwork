// Only the client slug and links to visible sources identify records in the response.
export type BriefLine = {
  date: string;
  title: string;
  text: string;
  href: string;
  kind: "decision" | "check" | "commitment" | "fact";
  source: "meeting" | "request";
};

export interface DeliveryCounts {
  open: number;
  waiting: number;
  overdue: number;
  undated: number;
  dueThisMonth: number;
  dueNextMonth: number;
  doneThisWeek: number;
  donePreviousWeek: number;
  unedited14Days: number;
}

export interface ClientBrief {
  client: string;
  checkedAt: string;
  delivery: DeliveryCounts | null;
  notes: "ready" | "off" | "unavailable";
  lines: BriefLine[];
  meetings: number;
  requests: number;
}

export type BriefCandidate = Omit<BriefLine, "kind"> & {
  decision: boolean;
  id: string;
  sourceId: string;
  revision: string;
};

// Due dates are calendar days in Foundry. Activity uses two complete seven-day windows.
export function deliveryDates(now: Date) {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now).reduce((out, part) => {
    const index = ["year", "month", "day"].indexOf(part.type);
    if (index !== -1) out[index] = Number(part.value);
    return out;
  }, [0, 0, 0]);
  return {
    today: new Date(Date.UTC(y, m - 1, d)),
    month: new Date(Date.UTC(y, m - 1, 1)),
    next: new Date(Date.UTC(y, m, 1)),
    afterNext: new Date(Date.UTC(y, m + 1, 1)),
    last7: new Date(now.getTime() - 7 * 86400000),
    last14: new Date(now.getTime() - 14 * 86400000),
  };
}

function label(line: BriefCandidate): BriefLine["kind"] {
  if (line.decision) return "decision";
  if (/\b(?:no longer|not|isn['’]t|aren['’]t|wasn['’]t|weren['’]t) (?:currently )?(?:blocked|blocking|awaiting|outstanding|pending|at risk|delayed|waiting)\b/i.test(line.text))
    return "fact";
  if (/\b(blocked|blocking|awaiting|outstanding|pending|at risk|delayed|depends on|waiting (?:on|for))\b/i.test(line.text))
    return "check";
  if (/\b(?:not|never) (?:agreed to|committed to|promised to)\b/i.test(line.text)) return "fact";
  if (/\b(agreed to|committed to|promised to|will (?:provide|send|share|supply|review|test|deliver|confirm|prepare|approve))\b/i.test(line.text))
    return "commitment";
  return "fact";
}

// Prefer recent decisions and issues. Hints describe the source wording, never current task state.
export function summariseBrief(rows: readonly BriefCandidate[]) {
  const meetingIds = new Set<string>();
  const requestIds = new Set<string>();
  const groups = new Map<string, BriefLine[]>();
  const seen = new Set<string>();
  const order = ["decision", "check", "commitment", "fact"];
  const sorted = [...rows].sort((a, b) =>
    b.revision.localeCompare(a.revision) || Number(b.decision) - Number(a.decision) ||
    a.sourceId.localeCompare(b.sourceId) || a.text.localeCompare(b.text));
  for (const row of sorted) {
    (row.source === "meeting" ? meetingIds : requestIds).add(row.sourceId);
    const key = row.text.toLowerCase().replace(/\s+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const kind = label(row);
    const bucket = groups.get(kind) ?? [];
    const { date, title, text, href, source } = row;
    bucket.push({ kind, date, title, text, href, source });
    groups.set(kind, bucket);
  }
  const lines: BriefLine[] = [];
  for (let i = 0; i < 6 && lines.length < 6; i++) {
    for (const kind of order) {
      const row = groups.get(kind)?.[i];
      if (row && lines.length < 6) lines.push(row);
    }
  }
  return { lines, meetings: meetingIds.size, requests: requestIds.size };
}
