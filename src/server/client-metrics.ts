// Per-client aggregate metrics for the Portal client cards: active-dev count
// (always shown) plus the sensitive monthly dev cost + working-days-elapsed
// (shown only to viewers holding `clients.viewFinancials` / Super Admins).
//
// Devs + cost come from each client's ACTIVE placements (Candidate → Placement,
// endDate null) — the same source as the client detail's "DEVS" tile and Code's
// "current clients", so the card matches the detail and rates resolve straight off
// the candidate's rate-card link (no fragile User.email → Candidate join).
//
// All queries are batched across the whole client set (no N+1) and key results by
// clientId, mirroring how listDerivedClients already builds its care/repo maps.

import type { Prisma } from "@prisma/client";
import { placementAvatarUrl } from "@/lib/client-developers";
import { scoreFacts } from "@/server/pulse-score-facts";
import { prisma } from "@/lib/prisma";
import { currentPlacementWhere } from "@/lib/staff";
import { normalizeToMonthly } from "@/server/rate-card";
import { getHolidaysForCountry } from "@/server/backstage-holidays";
import type { ClientMonthlyCost, ClientHealth, ClientHealthLevel, ClientPerson } from "@/types/client";

/** Count of active devs on each client — distinct candidates with a current placement
 *  (`currentPlacementWhere`). Excludes "Off Bench" (PRO_BONO) devs, who work off-billing and are
 *  surfaced separately in Code; the card should only count the commercial roster.
 *  Always shown on cards. */
/**
 * Who counts as a dev on a client — the ONE definition.
 *
 * ⚠️ Two filters here are easy to leave off and impossible to spot afterwards: the
 * candidate must belong to this workspace, and pro-bono devs are excluded (they are
 * free, so they are not on the client's team for any figure we publish). A second
 * query that forgot them returned 17 distinct people against per-client counts summing
 * to 15 — a portfolio total LARGER than its own parts, which is unreconcilable on
 * sight. Both callers build their `where` from this, so they cannot disagree.
 */
export function activeDevPlacementWhere(workspaceId: string, clientIds: string[]) {
  return {
    clientId: { in: clientIds },
    ...currentPlacementWhere(),
    candidate: { workspaceId, devGroup: { not: "PRO_BONO" } },
  } satisfies Prisma.PlacementWhereInput;
}

/**
 * The same rule as `activeDevPlacementWhere`, for a placement already loaded (the client detail
 * loads every placement, past and Off Bench included, for its developers card). Keep the two
 * side by side: the detail's DEVS tile once counted all six open placements on Wedge while its
 * Portal card said four (Dec 2026).
 */
export function countsAsClientDev(
  candidate: { workspaceId: string; devGroup: string },
  workspaceId: string,
): boolean {
  return candidate.workspaceId === workspaceId && candidate.devGroup !== "PRO_BONO";
}

/**
 * How many distinct PEOPLE are on these clients, counted once each.
 *
 * ⚠️ Not the sum of `computeClientDevCounts` — a developer routinely works across two
 * or three clients, so summing counts placements rather than people.
 */
export async function computeDistinctDevCount(
  workspaceId: string,
  clientIds: string[],
): Promise<number> {
  if (clientIds.length === 0) return 0;
  const rows = await prisma.placement.groupBy({
    by: ["candidateId"],
    where: activeDevPlacementWhere(workspaceId, clientIds),
  });
  return rows.length;
}

/**
 * The active devs on each client, as people.
 *
 * ⚠️ This is the ONE query behind both the faces and the number. `devCount` is
 * `people.length`, not a second `groupBy` — a card that shows four avatars above
 * "3 devs" is the two-answers-to-one-question bug, and deriving the count from
 * the list is what makes that unrepresentable.
 *
 * Ordered by name so the stack is stable between renders; a set would reorder
 * the faces on every fetch.
 */
export async function computeClientDevTeams(
  workspaceId: string,
  clientIds: string[],
): Promise<Map<string, ClientPerson[]>> {
  if (clientIds.length === 0) return new Map();
  const placements = await prisma.placement.findMany({
    where: activeDevPlacementWhere(workspaceId, clientIds),
    select: {
      clientId: true,
      candidate: {
        select: {
          id: true, name: true, avatarUrl: true,
          member: { select: { user: { select: { avatarUrl: true } } } },
        },
      },
    },
  });
  const byClient = new Map<string, Map<string, ClientPerson>>();
  for (const p of placements) {
    if (!p.clientId || !p.candidate) continue;
    // Keyed by candidate id: one person placed twice on a client is one face.
    const seen = byClient.get(p.clientId) ?? new Map<string, ClientPerson>();
    seen.set(p.candidate.id, {
      id: p.candidate.id,
      name: p.candidate.name,
      // Their account photo first, then the Staff record's, as the client page does. The card read
      // only the record, so someone with a photo on their account showed as initials.
      avatarUrl: placementAvatarUrl(p.candidate.member?.user.avatarUrl ?? null, p.candidate.avatarUrl),
    });
    byClient.set(p.clientId, seen);
  }
  return new Map(
    [...byClient].map(([id, seen]) => [
      id,
      [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ]),
  );
}

export async function computeClientDevCounts(
  workspaceId: string,
  clientIds: string[],
): Promise<Map<string, number>> {
  const teams = await computeClientDevTeams(workspaceId, clientIds);
  return new Map([...teams].map(([id, people]) => [id, people.length]));
}

export interface ClientPulseHealth {
  scanId: string;
  healthScore: number | null;
  scannedAt: string | null;
}

/** Latest COMPLETED Pulse scan per client — batched, keyed by clientId. Powers the
 *  small health dot on Portal client cards. Always safe to show (not financial). */
export async function computeClientPulseHealth(
  workspaceId: string,
  clientIds: string[],
): Promise<Map<string, ClientPulseHealth>> {
  if (clientIds.length === 0) return new Map();
  const scans = await prisma.pulseScan.findMany({
    where: { workspaceId, clientId: { in: clientIds }, status: "COMPLETED" },
    select: { id: true, clientId: true, healthScore: true, completedAt: true },
    orderBy: { completedAt: "desc" },
  });
  const byClient = new Map<string, ClientPulseHealth>();
  // The dot follows the last scan that opened the site: a night behind a bot wall isn't bad health.
  const facts = await scoreFacts(scans.map((s) => s.id));
  for (const s of scans) {
    if (!s.clientId || byClient.has(s.clientId) || s.healthScore === null || facts.get(s.id)?.unread) continue; // first = latest (desc order)
    byClient.set(s.clientId, {
      scanId: s.id,
      healthScore: s.healthScore,
      scannedAt: s.completedAt ? s.completedAt.toISOString() : null,
    });
  }
  return byClient;
}

/** Count of overdue open tasks per client — past due date, not done, not archived. A delivery
 *  signal feeding the client-health roll-up. Batched; keyed by clientId. Not financial. */
export async function computeClientOverdueTaskCounts(
  workspaceId: string,
  clientIds: string[],
): Promise<Map<string, number>> {
  if (clientIds.length === 0) return new Map();
  const now = new Date();
  const startOfToday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const rows = await prisma.task.groupBy({
    by: ["clientId"],
    where: {
      workspaceId,
      clientId: { in: clientIds },
      archivedAt: null,
      status: { not: "DONE" },
      dueDate: { lt: startOfToday },
    },
    _count: true,
  });
  const byClient = new Map<string, number>();
  for (const r of rows) byClient.set(r.clientId, r._count);
  return byClient;
}

/** Derive a composite delivery-health level from the cheap signals we already gather:
 *  overdue open tasks (delivery) + latest Pulse health (code). Returns null when neither
 *  signal exists, so the card shows nothing rather than implying a healthy empty client. */
export function deriveClientHealth(input: {
  pulseHealthScore: number | null;
  overdueTasks: number;
  /**
   * Outstanding Launchpad requirements — things we are WAITING ON THE CLIENT for.
   *
   * Optional so the two existing call sites keep compiling, and absent (rather than
   * 0) when the client has no Launchpad at all. That distinction matters: 0
   * outstanding means "they've given us everything", while no Launchpad means "we
   * never asked", and reporting the second as the first is the §35 mistake — turning
   * "we could not look" into "there is nothing there".
   */
  launchpadOutstanding?: number | null;
}): ClientHealth | null {
  const rank: Record<ClientHealthLevel, number> = { green: 0, amber: 1, red: 2 };
  let level: ClientHealthLevel | null = null;
  const reasons: string[] = [];
  const bump = (l: ClientHealthLevel) => {
    if (level == null || rank[l] > rank[level]) level = l;
  };

  if (input.overdueTasks > 0) {
    bump(input.overdueTasks >= 5 ? "red" : "amber");
    reasons.push(`${input.overdueTasks} overdue task${input.overdueTasks === 1 ? "" : "s"}`);
  }
  if (input.pulseHealthScore != null) {
    if (input.pulseHealthScore < 50) {
      bump("red");
      reasons.push(`Pulse health ${input.pulseHealthScore}`);
    } else if (input.pulseHealthScore < 75) {
      bump("amber");
      reasons.push(`Pulse health ${input.pulseHealthScore}`);
    } else {
      bump("green");
    }
  }

  // Launchpad — caps at AMBER however many items are outstanding, deliberately.
  // Everything else here is a fault on our side (work late, code failing checks);
  // this is work we are waiting on the CLIENT for. Letting it go red would put a
  // client who simply hasn't sent their app icons yet in the same bucket as one whose
  // delivery is genuinely failing, and the board would stop meaning anything.
  const outstanding = input.launchpadOutstanding;
  if (outstanding != null && outstanding > 0) {
    bump("amber");
    reasons.push(`${outstanding} Launchpad item${outstanding === 1 ? "" : "s"} outstanding`);
  }

  if (level == null) return null;
  if (level === "green" && reasons.length === 0) reasons.push("On track");
  return { level, reasons };
}

export interface ClientFinancials {
  monthlyCost: ClientMonthlyCost | null;
  /** Every priced dev's monthly cost, summed per currency (§430). `monthlyCost` covers
   *  only the dominant currency; Money converts each of these so a second-currency
   *  developer's cost isn't lost. Empty when nobody is priced. */
  costByCurrency: Array<{ currency: string; amount: number }>;
  /** Business days since the Gantt timeline started, or null when the client has no
   *  dated feature block (no timeline) — the card hides the figure in that case. */
  workingDays: number | null;
}

/**
 * Monthly dev cost + working-days-elapsed per client. SENSITIVE — only call when the
 * viewer holds `clients.viewFinancials` (or is a Super Admin); the route gates it.
 *
 * Cost path: active Placement → Candidate → rateCardPerson rate, normalised to monthly —
 * the SAME rate Code shows (rateCardFields rules: pro-bono, archived rate-card, or
 * unlinked devs contribute no rate). Distinct candidate per client (multiple placements
 * count once). Billable devs with no resolvable rate are `unpricedDevs` (excluded from the
 * sum, surfaced on the card); pro-bono devs are simply free and excluded entirely.
 *
 * Working days: business days (Mon–Fri) from the project's Gantt start — the earliest
 * dated `FeatureBlock.startDate` — to today, excluding GB public/bank holidays. Null when
 * the client has no dated feature block (no Gantt timeline) so the card can hide it.
 */
export async function computeClientFinancials(
  workspaceId: string,
  clients: Array<{ id: string }>,
): Promise<Map<string, ClientFinancials>> {
  const result = new Map<string, ClientFinancials>();
  if (clients.length === 0) return result;
  const clientIds = clients.map((c) => c.id);

  const [placements, blockStarts] = await Promise.all([
    // Active devs on each client — current placements, with the candidate's
    // rate-card link so cost resolves exactly as Code does. Scoped via the candidate.
    prisma.placement.findMany({
      where: { clientId: { in: clientIds }, ...currentPlacementWhere(), candidate: { workspaceId } },
      select: {
        clientId: true,
        candidateId: true,
        candidate: {
          select: {
            devGroup: true,
            rateCardPerson: {
              select: {
                sourceRate: true,
                billingPeriod: true,
                sourceCurrencyCode: true,
                archivedAt: true,
              },
            },
          },
        },
      },
    }),
    // Gantt timeline start per client — earliest dated feature block. No fallback to
    // tasks/createdAt: working days only count once a real Gantt timeline exists.
    prisma.featureBlock.groupBy({
      by: ["clientId"],
      where: { workspaceId, clientId: { in: clientIds }, startDate: { not: null } },
      _min: { startDate: true },
    }),
  ]);

  // Resolve each distinct active dev's monthly rate (mirrors Code's rateCardFields:
  // pro-bono / archived / unlinked → no rate). Dedupe candidates per client.
  type DevRate = { monthly: number | null; currency: string; proBono: boolean };
  const devsByClient = new Map<string, DevRate[]>();
  const seenByClient = new Map<string, Set<string>>();
  for (const p of placements) {
    if (!p.clientId) continue;
    const seen = seenByClient.get(p.clientId) ?? new Set<string>();
    if (seen.has(p.candidateId)) continue; // a dev with multiple placements counts once
    seen.add(p.candidateId);
    seenByClient.set(p.clientId, seen);

    const rc = p.candidate.rateCardPerson;
    const proBono = p.candidate.devGroup === "PRO_BONO";
    let monthly: number | null = null;
    let currency = "USD";
    if (!proBono && rc && !rc.archivedAt) {
      monthly = normalizeToMonthly(rc.sourceRate, rc.billingPeriod);
      currency = rc.sourceCurrencyCode;
    }
    const list = devsByClient.get(p.clientId) ?? [];
    list.push({ monthly, currency, proBono });
    devsByClient.set(p.clientId, list);
  }

  const startByClient = new Map<string, Date>();
  for (const b of blockStarts) {
    if (b._min.startDate) startByClient.set(b.clientId, b._min.startDate);
  }

  const today = new Date();
  for (const client of clients) {
    const devs = devsByClient.get(client.id) ?? [];
    let monthlyCost: ClientMonthlyCost | null = null;
    let costByCurrency: Array<{ currency: string; amount: number }> = [];
    if (devs.length > 0) {
      const billable = devs.filter((d) => !d.proBono); // pro-bono are free, excluded entirely
      const unpricedDevs = billable.filter((d) => d.monthly == null).length;

      // Group priced devs by currency. Summing across currencies is meaningless, so we
      // sum only the dominant currency (most devs, tie-broken by larger sum) and flag the
      // rest as `mixedCurrency` for the card to render as "mixed" rather than a bad total.
      const byCurrency = new Map<string, { count: number; sum: number }>();
      for (const d of billable) {
        if (d.monthly == null) continue;
        const e = byCurrency.get(d.currency) ?? { count: 0, sum: 0 };
        e.count += 1;
        e.sum += d.monthly;
        byCurrency.set(d.currency, e);
      }
      costByCurrency = [...byCurrency.entries()].map(([currency, e]) => ({ currency, amount: Math.round(e.sum) }));

      // Only surface a cost block when there's a billable dev (priced or unpriced) — an
      // all-pro-bono client shows no cost rather than a misleading "rates n/a".
      if (byCurrency.size > 0 || unpricedDevs > 0) {
        let currency = "USD";
        let amount = 0;
        let pricedDevs = 0;
        if (byCurrency.size > 0) {
          const [domCurrency, dom] = [...byCurrency.entries()].sort(
            (a, b) => b[1].count - a[1].count || b[1].sum - a[1].sum,
          )[0];
          currency = domCurrency;
          amount = dom.sum;
          pricedDevs = dom.count;
        }
        monthlyCost = {
          amount: Math.round(amount),
          currency,
          pricedDevs,
          unpricedDevs,
          mixedCurrency: byCurrency.size > 1,
        };
      }
    }

    // Working days only count once the Gantt has a dated start — else null (hidden on the card).
    const start = startByClient.get(client.id);
    const workingDays = start ? businessDaysBetween(start, today) : null;
    result.set(client.id, { monthlyCost, costByCurrency, workingDays });
  }

  return result;
}

/** Inclusive count of business days (Mon–Fri) between two dates, in UTC, excluding the
 *  country's public/bank holidays (default GB — Gitwork's base). */
export function businessDaysBetween(start: Date, end: Date, countryCode = "GB"): number {
  const MS_PER_DAY = 86_400_000;
  const s = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const e = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  if (e < s) return 0;
  const totalDays = Math.floor((e - s) / MS_PER_DAY) + 1; // inclusive of both ends
  const fullWeeks = Math.floor(totalDays / 7);
  let business = fullWeeks * 5;
  const remaining = totalDays - fullWeeks * 7;
  const startDow = new Date(s).getUTCDay(); // 0=Sun … 6=Sat
  for (let i = 0; i < remaining; i += 1) {
    const dow = (startDow + i) % 7;
    if (dow !== 0 && dow !== 6) business += 1;
  }

  // Subtract public/bank holidays that land on a weekday within the range (deduped by date).
  const startDate = new Date(s);
  const endDate = new Date(e);
  const holidayDates = new Set(
    getHolidaysForCountry(countryCode, startDate, endDate)
      .filter((h) => h.type === "public" || h.type === "bank")
      .map((h) => h.date),
  );
  let holidayWeekdays = 0;
  for (const iso of holidayDates) {
    const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6) holidayWeekdays += 1;
  }
  return Math.max(0, business - holidayWeekdays);
}
