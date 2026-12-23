/**
 * Reads what the Money page needs (rules in src/lib/money.ts). Only call for a viewer who passes
 * canViewClientFinancials; the route checks.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { computeClientFinancials } from "@/server/client-metrics";
import { loadFxRates } from "@/server/fx";
import { docTerms, summariseMoney, type MoneySummary, type DocLine, type PipelineDoc, type WonDoc } from "@/lib/money";
import { CREDIT_NOTE_TEMPLATE, INVOICE_TEMPLATES } from "@/lib/press-billing";
import { QUOTE_TEMPLATE, invoicedQuotes, pressMoney, summariseBilling, type SuiteRow } from "@/lib/money-press";

export const LINE_SELECT = { itemName: true, quantity: true, unitCost: true, subtotal: true, costKind: true } as const satisfies Prisma.CostLineItemSelect;

export type RawLine = { itemName: string; quantity: unknown; unitCost: unknown; subtotal: unknown; costKind: "ONE_OFF" | "RECURRING" };

export function lines(raw: RawLine[]): DocLine[] {
  return raw.map((l) => ({
    itemName: l.itemName,
    quantity: Number(l.quantity),
    unitCost: Number(l.unitCost),
    subtotal: Number(l.subtotal),
    costKind: l.costKind,
  }));
}

export function costingOf(sections: Array<{ data: unknown }>): { currency?: unknown; discount?: unknown } | null {
  const data = sections[0]?.data;
  return data && typeof data === "object" ? (data as { currency?: unknown; discount?: unknown }) : null;
}

export async function loadMoney(workspaceId: string, now: Date = new Date()): Promise<MoneySummary> {
  const twoYearsAgo = new Date(now.getTime() - 2 * 365 * 86_400_000);
  const docSelect = {
    id: true,
    title: true,
    clientId: true,
    acceptedAt: true,
    sharedAt: true,
    firstViewedAt: true,
    updatedAt: true,
    metadata: true,
    costLineItems: { select: LINE_SELECT },
    sections: { where: { key: "costing" }, select: { data: true }, take: 1 },
    signatureRequests: { where: { status: "COMPLETED" }, select: { completedAt: true }, orderBy: { completedAt: "asc" }, take: 1 },
  } as const satisfies Prisma.DocumentSelect;

  const [clients, wonRaw, pipelineRaw, fx] = await Promise.all([
    prisma.workspaceClient.findMany({
      where: { workspaceId, hidden: false, status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true, slug: true, retainerDays: true, retainerDaysUsed: true },
    }),
    prisma.document.findMany({
      where: {
        workspaceId,
        // An archived document is withdrawn: it's how a recorded deal is taken out.
        archivedAt: null,
        // Declined after it was accepted is not won (older rows may still carry acceptedAt).
        status: { notIn: ["ARCHIVED", "DECLINED"] },
        costLineItems: { some: {} },
        OR: [
          { acceptedAt: { gte: twoYearsAgo } },
          { signatureRequests: { some: { status: "COMPLETED", completedAt: { gte: twoYearsAgo } } } },
        ],
      },
      select: docSelect,
    }),
    prisma.document.findMany({
      where: {
        workspaceId,
        status: "SENT",
        archivedAt: null,
        acceptedAt: null,
        declinedAt: null,
        costLineItems: { some: {} },
        sharedAt: { gte: new Date(now.getTime() - 120 * 86_400_000) },
        signatureRequests: { none: { status: "COMPLETED" } },
      },
      select: docSelect,
    }),
    loadFxRates("GBP"),
  ]);

  const [team, suiteRows, everyClient] = await Promise.all([
    computeClientFinancials(workspaceId, clients),
    loadSuiteMoneyRows(workspaceId, twoYearsAgo),
    // Paused and past clients too: a deal or an unpaid invoice of theirs had no name on it.
    prisma.workspaceClient.findMany({ where: { workspaceId, hidden: false }, select: { id: true, name: true } }),
  ]);
  const press = pressMoney(suiteRows, now);
  const names = new Map(everyClient.map((c) => [c.id, c.name]));

  const summary = summariseMoney({
    clientNames: names,
    now,
    fx,
    clients: clients.map((c) => {
      const fin = team.get(c.id);
      const cost = fin?.monthlyCost ?? null;
      return {
        id: c.id,
        name: c.name,
        slug: c.slug,
        team: cost
          ? { amount: cost.amount, currency: cost.currency, unpricedDevs: cost.unpricedDevs, byCurrency: fin?.costByCurrency }
          : null,
        retainerDays: c.retainerDays,
        retainerDaysUsed: c.retainerDaysUsed,
      };
    }),
    won: wonRaw.map((d): WonDoc => ({
      id: d.id,
      title: d.title,
      clientId: d.clientId,
      wonAt: (d.acceptedAt ?? d.signatureRequests[0]?.completedAt ?? d.updatedAt).toISOString(),
      terms: docTerms(lines(d.costLineItems as RawLine[]), costingOf(d.sections)),
      recorded: Boolean(d.metadata && typeof d.metadata === "object" && "recordedDeal" in d.metadata),
    })).concat(press.won),
    pipeline: pipelineRaw.map((d): PipelineDoc => ({
      id: d.id,
      title: d.title,
      clientId: d.clientId,
      sharedAt: d.sharedAt?.toISOString() ?? null,
      viewed: Boolean(d.firstViewedAt),
      terms: docTerms(lines(d.costLineItems as RawLine[]), costingOf(d.sections)),
    })).concat(press.pipeline),
  });
  return { ...summary, billing: summariseBilling(press.invoices, names, now, press.credits) };
}

export const SUITE_ROW_SELECT = {
  id: true,
  title: true,
  clientId: true,
  documentNumber: true,
  metadata: true,
  status: true,
  acceptedAt: true,
  declinedAt: true,
  sharedAt: true,
  firstViewedAt: true,
  createdAt: true,
  updatedAt: true,
  signatureRequests: {
    where: { status: { in: ["COMPLETED", "SENT"] } },
    select: { status: true, completedAt: true, sentAt: true },
  },
} as const satisfies Prisma.DocumentSelect;

/**
 * Press quotes written since `since`, and every Press invoice (§363) and credit note (§370):
 * invoices are read whatever their age, so an old debt never drops out of "outstanding", and so
 * are credit notes, which come off them. An archived document is withdrawn, as for Blocks.
 */
export async function loadSuiteMoneyRows(workspaceId: string, since: Date): Promise<SuiteRow[]> {
  const rows = await prisma.document.findMany({
    where: {
      workspaceId,
      documentType: "PRESS",
      archivedAt: null,
      status: { not: "ARCHIVED" },
      OR: [
        { AND: [{ metadata: { path: ["pressSuite"], equals: QUOTE_TEMPLATE } }, { createdAt: { gte: since } }] },
        ...[...INVOICE_TEMPLATES].map((t) => ({ metadata: { path: ["pressSuite"], equals: t } })),
        { metadata: { path: ["pressSuite"], equals: CREDIT_NOTE_TEMPLATE } },
      ],
    },
    select: SUITE_ROW_SELECT,
    // Newest first under the cap, so a business past 2,000 documents loses its oldest ones, not
    // this month's invoices; then back to oldest first, the order the summaries were written for.
    orderBy: { createdAt: "desc" },
    take: 2000,
  });
  return rows.reverse().map((r) => ({ ...r, status: String(r.status) }));
}

/**
 * When each of these Press quotes was first invoiced (§363): an invoice raised from a quote is the
 * sign it was accepted. Only this workspace's live invoices count.
 */
export async function quotesInvoicedAt(workspaceId: string, quoteIds: string[]): Promise<Map<string, Date>> {
  const ids = [...new Set(quoteIds)].slice(0, 200);
  if (!ids.length) return new Map();
  const rows = await prisma.document.findMany({
    where: {
      workspaceId,
      documentType: "PRESS",
      archivedAt: null,
      OR: ids.map((id) => ({ metadata: { path: ["pressSuiteFrom"], equals: id } })),
    },
    select: { metadata: true, createdAt: true },
    take: 1000,
  });
  return invoicedQuotes(rows);
}
