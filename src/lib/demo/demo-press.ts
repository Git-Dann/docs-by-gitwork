/**
 * Press documents in the Docs demo (§367): quotes, invoices, a proposal and a contract, as the
 * business suite (§337) writes them, opened read-only with their share tracking beside them (§338).
 *
 * Each one is a real .docx under `public/demo/press/`, written by the real suite builder from
 * these fixtures (`scripts/build-demo-press.ts`), so what the demo shows is what Press makes. The
 * files are fixed, so the dates here are too: nothing below is relative to today, because the
 * pages inside the file can't be.
 *
 * The issuing business is Demo Co on a reserved example domain, the same one the real app's demo
 * business uses (§366). Gitwork's own letterhead carries its real company and VAT numbers, and a
 * public page of made-up invoices on it would be a page of made-up invoices from Gitwork. The
 * clients are the demo's invented three. No bank details are filled in, so every invoice says
 * `[Sort code]`, exactly as a business that hasn't set them up in Settings would see.
 *
 * Client-safe: no server module is imported, so the demo bundle stays mock (`/demo/**`).
 */

import { suiteTotals, type SuiteItem } from "@/lib/press-billing";
import type { DocumentAccess, DocumentStatus, DocumentVisibility, ProposalListItem } from "@/types/proposal";
import type { DocumentAnalytics, SectionEngagement } from "@/hooks/use-document-analytics";

/** The demo's issuing business. Every address is on a reserved example domain. */
export const DEMO_PRESS_ISSUER = {
  slug: "demo-co",
  name: "Demo Co",
  legal: {
    legalName: "Demo Co Ltd",
    email: "hello@demo-co.example",
    website: "demo-co.example",
    address: "1 Example Yard, London EC1A 1AA",
  },
} as const;

export const DEMO_PRESS_AUTHOR = { name: "Alex Rivera", email: "alex@demo-co.example" } as const;

/** The client fields the suite builder reads (a structural match for its `SuiteClient`). */
export interface DemoPressClient {
  name: string;
  legalCompanyName: string;
  billingAddressLine1: string;
  billingCity: string;
  billingPostcode: string;
  primaryContactName: string;
  primaryContactEmail: string;
  invoiceEmail: string;
}

const CLIENTS = {
  northwind: {
    name: "Northwind Studio",
    legalCompanyName: "Northwind Studio Ltd",
    billingAddressLine1: "12 Canal Wharf",
    billingCity: "Leeds",
    billingPostcode: "LS1 4AB",
    primaryContactName: "Priya Shah",
    primaryContactEmail: "priya@northwind-studio.example",
    invoiceEmail: "accounts@northwind-studio.example",
  },
  cadenza: {
    name: "Cadenza",
    legalCompanyName: "Cadenza Learning Ltd",
    billingAddressLine1: "3 Market Street",
    billingCity: "Manchester",
    billingPostcode: "M1 1AA",
    primaryContactName: "Dana Wells",
    primaryContactEmail: "dana@cadenza.example",
    invoiceEmail: "finance@cadenza.example",
  },
  fairway: {
    name: "Fairway Nine",
    legalCompanyName: "Fairway Nine Ltd",
    billingAddressLine1: "4 Harbour Row",
    billingCity: "Bristol",
    billingPostcode: "BS1 5AA",
    primaryContactName: "Jess Carter",
    primaryContactEmail: "jess@fairwaynine.example",
    invoiceEmail: "accounts@fairwaynine.example",
  },
} satisfies Record<string, DemoPressClient>;

export type DemoPressTemplate = "proposal" | "quote" | "invoice" | "msa";

export interface DemoPressDoc {
  /** The demo document id; also the file name under `public/demo/press/`. */
  id: string;
  template: DemoPressTemplate;
  /** The title the suite gives it (checked against the builder by a test). */
  title: string;
  documentNumber: string;
  client: DemoPressClient;
  /** The date written into the document (ISO, fixed: the file is). */
  issuedOn: string;
  status: DocumentStatus;
  ownerName: string;
  visibility: DocumentVisibility;
  access: DocumentAccess;
  sharedWithCount?: number;
  /** Priced lines, for a quote or an invoice. */
  money?: { items: SuiteItem[]; vatRate: number; fromQuote?: string };
  /** When it was marked paid (an invoice). */
  paidOn?: string;
  /** Share tracking: null when it hasn't been shared. */
  share: DemoPressShare | null;
}

/** What the share link recorded (§338), in the shape the analytics panel reads. */
export interface DemoPressShare {
  sharedAt: string;
  /** Seconds read per page, in page order: one entry per page the share viewer draws. */
  pageSeconds: number[];
  visits: { at: string; seconds: number; who: string; device: string; browser: string; os: string; city: string; pages: number }[];
  links: { href: string; label: string; clicks: number; visitors: number; pages: number[]; at: string }[];
  acceptedAt?: string;
}

const PAYMENT_DAYS = 30;

export const DEMO_PRESS_DOCS: DemoPressDoc[] = [
  {
    id: "press-proposal",
    template: "proposal",
    title: "Proposal for Cadenza",
    documentNumber: "PROP-2026-018",
    client: CLIENTS.cadenza,
    issuedOn: "2026-12-04T10:00:00.000Z",
    status: "SENT",
    ownerName: "Alex Rivera",
    visibility: "WORKSPACE",
    access: "owner",
    share: {
      sharedAt: "2026-12-04T11:20:00.000Z",
      pageSeconds: [38, 162, 131, 116],
      visits: [
        { at: "2026-12-04T13:05:00.000Z", seconds: 318, who: "Visitor A", device: "Desktop", browser: "Chrome", os: "macOS", city: "Manchester", pages: 4 },
        { at: "2026-12-05T08:41:00.000Z", seconds: 196, who: "Visitor B", device: "Mobile", browser: "Safari", os: "iOS", city: "Manchester", pages: 3 },
        { at: "2026-12-07T16:12:00.000Z", seconds: 78, who: "Visitor A", device: "Desktop", browser: "Chrome", os: "macOS", city: "Manchester", pages: 2 },
      ],
      links: [{ href: "https://demo-co.example", label: "demo-co.example", clicks: 2, visitors: 1, pages: [1], at: "2026-12-05T08:44:00.000Z" }],
    },
  },
  {
    id: "press-quote",
    template: "quote",
    title: "Quote QUO-2026-007",
    documentNumber: "QUO-2026-007",
    client: CLIENTS.fairway,
    issuedOn: "2026-12-02T10:00:00.000Z",
    status: "ACCEPTED",
    ownerName: "Alex Rivera",
    visibility: "WORKSPACE",
    access: "owner",
    money: {
      vatRate: 20,
      items: [
        { description: "Booking integration: scoping and technical design", quantity: 3, unitPrice: 650 },
        { description: "Booking integration: build, per developer day", quantity: 12, unitPrice: 650 },
        { description: "Testing and release support", quantity: 4, unitPrice: 600 },
      ],
    },
    share: {
      sharedAt: "2026-12-02T10:30:00.000Z",
      pageSeconds: [154, 47],
      acceptedAt: "2026-12-03T09:12:00.000Z",
      visits: [
        { at: "2026-12-02T14:02:00.000Z", seconds: 122, who: "Visitor A", device: "Desktop", browser: "Edge", os: "Windows", city: "Bristol", pages: 2 },
        { at: "2026-12-03T09:05:00.000Z", seconds: 79, who: "Visitor A", device: "Desktop", browser: "Edge", os: "Windows", city: "Bristol", pages: 2 },
      ],
      links: [{ href: "mailto:hello@demo-co.example", label: "hello@demo-co.example", clicks: 1, visitors: 1, pages: [1], at: "2026-12-02T14:05:00.000Z" }],
    },
  },
  {
    id: "press-invoice-due",
    template: "invoice",
    title: "Invoice INV-2026-014",
    documentNumber: "INV-2026-014",
    client: CLIENTS.northwind,
    issuedOn: "2026-12-08T10:00:00.000Z",
    status: "SENT",
    ownerName: "Alex Rivera",
    visibility: "WORKSPACE",
    access: "owner",
    money: {
      vatRate: 20,
      items: [
        { description: "Search rollout, November: developer days", quantity: 14, unitPrice: 625 },
        { description: "Hosting and monitoring, November", quantity: 1, unitPrice: 240 },
      ],
    },
    share: {
      sharedAt: "2026-12-08T10:15:00.000Z",
      pageSeconds: [79],
      visits: [{ at: "2026-12-09T09:30:00.000Z", seconds: 79, who: "Visitor A", device: "Desktop", browser: "Firefox", os: "Windows", city: "Leeds", pages: 1 }],
      links: [],
    },
  },
  {
    id: "press-invoice-overdue",
    template: "invoice",
    title: "Invoice INV-2026-012",
    documentNumber: "INV-2026-012",
    client: CLIENTS.fairway,
    issuedOn: "2026-10-30T10:00:00.000Z",
    status: "SENT",
    ownerName: "Alex Rivera",
    visibility: "WORKSPACE",
    access: "owner",
    money: {
      vatRate: 20,
      items: [
        { description: "Mobile app, October: developer days", quantity: 9, unitPrice: 650 },
        { description: "Design review sessions", quantity: 2, unitPrice: 450 },
      ],
    },
    share: {
      sharedAt: "2026-10-30T10:20:00.000Z",
      pageSeconds: [48],
      visits: [{ at: "2026-11-03T15:48:00.000Z", seconds: 48, who: "Visitor A", device: "Mobile", browser: "Chrome", os: "Android", city: "Bristol", pages: 1 }],
      links: [],
    },
  },
  {
    id: "press-invoice-paid",
    template: "invoice",
    title: "Invoice INV-2026-011",
    documentNumber: "INV-2026-011",
    client: CLIENTS.cadenza,
    issuedOn: "2026-10-20T10:00:00.000Z",
    status: "SENT",
    ownerName: "Alex Rivera",
    visibility: "WORKSPACE",
    access: "owner",
    paidOn: "2026-11-12T10:00:00.000Z",
    money: {
      vatRate: 20,
      items: [{ description: "Component library handover, fixed price", quantity: 1, unitPrice: 6400 }],
    },
    share: null,
  },
  {
    id: "press-msa",
    template: "msa",
    title: "Master services agreement with Northwind Studio",
    documentNumber: "MSA-2026-004",
    client: CLIENTS.northwind,
    issuedOn: "2026-11-18T10:00:00.000Z",
    status: "DRAFT",
    ownerName: "Alex Rivera",
    visibility: "SHARED",
    sharedWithCount: 1,
    access: "owner",
    share: null,
  },
];

export function getDemoPressDoc(id: string): DemoPressDoc | null {
  return DEMO_PRESS_DOCS.find((d) => d.id === id) ?? null;
}

/** Where the demo serves a document's .docx from. */
export const demoPressFileUrl = (id: string) => `/demo/press/${id}.docx`;

const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString();

/** An invoice's payment facts, as the library's badge reads them (§342). */
export function demoPressPayment(doc: DemoPressDoc): ProposalListItem["payment"] {
  if (doc.template !== "invoice" || !doc.money) return null;
  return {
    total: suiteTotals(doc.money.items, doc.money.vatRate).total,
    dueAt: addDays(doc.issuedOn, PAYMENT_DAYS),
    paidAt: doc.paidOn ?? null,
  };
}

/** The library row for a demo Press document. */
export function demoPressListItem(doc: DemoPressDoc): ProposalListItem {
  return {
    id: doc.id,
    title: doc.title,
    clientName: doc.client.name,
    status: doc.status,
    updatedAt: doc.share?.acceptedAt ?? doc.share?.sharedAt ?? doc.issuedOn,
    documentType: "PRESS",
    documentNumber: doc.documentNumber,
    ownerName: doc.ownerName,
    visibility: doc.visibility,
    access: doc.access,
    sharedWithCount: doc.sharedWithCount,
    payment: demoPressPayment(doc),
    isShared: Boolean(doc.share),
  };
}

/** GET /api/documents/<id>/analytics for a demo Press document, built from its share fixture. */
export function demoPressAnalytics(doc: DemoPressDoc): DocumentAnalytics {
  const share = doc.share;
  const pageSeconds = share?.pageSeconds ?? [];
  const totalDwellMs = pageSeconds.reduce((s, n) => s + n * 1000, 0);
  const visits = share?.visits ?? [];
  const visitors = new Set(visits.map((v) => v.who));
  const pages: SectionEngagement[] = pageSeconds.map((seconds, i) => ({
    sectionKey: `page-${i + 1}`,
    sectionTitle: `Page ${i + 1}`,
    totalDwellMs: seconds * 1000,
    avgDwellMs: Math.round((seconds * 1000) / Math.max(1, visitors.size)),
    viewers: visits.filter((v) => v.pages > i).length,
    avgScrollPct: null,
    sharePct: totalDwellMs ? Math.round((seconds * 100_000) / totalDwellMs) : 0,
  }));
  const tally = (key: (v: (typeof visits)[number]) => string) =>
    Object.entries(
      visits.reduce<Record<string, number>>((acc, v) => {
        acc[key(v)] = (acc[key(v)] ?? 0) + 1;
        return acc;
      }, {}),
    )
      .map(([k, count]) => ({ key: k, count }))
      .sort((a, b) => b.count - a.count);
  const first = visits[0]?.at ?? null;
  return {
    documentId: doc.id,
    totalViews: visits.length,
    uniqueVisitors: visitors.size,
    returningVisitors: [...visitors].filter((w) => visits.filter((v) => v.who === w).length > 1).length,
    firstViewedAt: first,
    lastViewedAt: visits.at(-1)?.at ?? null,
    avgDurationMs: visits.length ? Math.round(visits.reduce((s, v) => s + v.seconds * 1000, 0) / visits.length) : null,
    totalDwellMs,
    status: doc.status,
    isShared: Boolean(share),
    sharedAt: share?.sharedAt ?? null,
    acceptedAt: share?.acceptedAt ?? null,
    declinedAt: null,
    timeToFirstOpenMs: share && first ? Date.parse(first) - Date.parse(share.sharedAt) : null,
    sections: pages,
    devices: tally((v) => v.device),
    browsers: tally((v) => v.browser),
    locations: tally((v) => `${v.city}, United Kingdom`),
    recentVisits: [...visits].reverse().map((v, i) => ({
      id: `${doc.id}-visit-${i}`,
      createdAt: v.at,
      durationMs: v.seconds * 1000,
      visitorLabel: v.who,
      device: v.device,
      browser: v.browser,
      os: v.os,
      country: "United Kingdom",
      city: v.city,
      sectionsViewed: v.pages,
    })),
    pages,
    links: (share?.links ?? []).map((l) => ({
      href: l.href,
      label: l.label,
      clicks: l.clicks,
      visitors: l.visitors,
      sections: l.pages.map((p) => `page-${p}`),
      lastClickedAt: l.at,
    })),
  };
}
