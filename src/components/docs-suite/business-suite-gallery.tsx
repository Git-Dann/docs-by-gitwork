"use client";

/**
 * New Document (§341): the Press template gallery, and the only way a document is created from
 * the Docs library. Blocks documents can no longer be started here; the ones that exist still open.
 *
 * Everyone who may create documents gets the blank Press document and a slide deck. Admins and
 * Super Admins also get the business suite (§337): invoices, quotes, contracts, letters and
 * delivery documents, written in the business's branding with the client's details filled in. The
 * server checks the role again. A quote or an invoice can be given its priced lines here first (§340).
 */

import {
  ArrowLeftIcon,
  ArrowUpTrayIcon,
  BanknotesIcon,
  BriefcaseIcon,
  ClipboardDocumentListIcon,
  ClockIcon,
  DocumentTextIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  PresentationChartBarIcon,
  ScaleIcon,
  TrashIcon,
  UserGroupIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { Modal } from "@/components/ui/modal";
import { useClientList } from "@/hooks/use-proposals";
import { createProposal, deleteProposal } from "@/lib/api";
import { tone, type ToneName } from "@/lib/doc-tone";
import { documentHref } from "@/lib/document-href";
import { cn } from "@/lib/format";
import {
  PRICED_TEMPLATES,
  suiteTotals,
  type SuiteItem,
} from "@/lib/press-billing";
import {
  SUITE_GROUPS,
  SUITE_TEMPLATES,
  type SuiteGroup,
  type SuiteTemplate,
} from "@/lib/press-suite";

type Filter = "All" | "Start" | SuiteGroup;
type Icon = ComponentType<{ className?: string }>;

const GROUP_LOOK: Record<"Start" | SuiteGroup, { icon: Icon; tone: ToneName }> =
  {
    Start: { icon: DocumentTextIcon, tone: "blue" },
    Sales: { icon: BriefcaseIcon, tone: "violet" },
    Finance: { icon: BanknotesIcon, tone: "emerald" },
    Legal: { icon: ScaleIcon, tone: "rose" },
    People: { icon: UserGroupIcon, tone: "amber" },
    Delivery: { icon: ClipboardDocumentListIcon, tone: "sky" },
  };

interface StartCard {
  id: "blank" | "deck" | "import";
  name: string;
  description: string;
  tag: string;
  icon: Icon;
}

const START: StartCard[] = [
  {
    id: "blank",
    name: "Blank document",
    description:
      "A Word document with the house cover, header and footer. Or open a .docx from File → Open once it's made.",
    tag: "DOCX",
    icon: DocumentTextIcon,
  },
  {
    id: "import",
    name: "Open a .docx",
    description: "Bring in a Word document, a client's own or an old template, and carry on editing it in Press.",
    tag: "IMPORT",
    icon: ArrowUpTrayIcon,
  },
  {
    id: "deck",
    name: "Slide deck",
    description:
      "A 16:9 deck in the house style, for pitches, updates and workshops.",
    tag: "SLIDES",
    icon: PresentationChartBarIcon,
  },
];

const CARD =
  "group flex h-full w-full flex-col rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-3.5 text-left shadow-[var(--shadow-xs)] transition hover:border-[var(--brand-600)] hover:shadow-[var(--shadow-sm)] disabled:opacity-60";

function CardFace({
  name,
  description,
  tag,
  icon: Glyph,
  toneName,
  cta,
}: {
  name: string;
  description: string;
  tag: string;
  icon: Icon;
  toneName: ToneName;
  cta: string;
}) {
  const t = tone(toneName);
  return (
    <>
      <span className="flex items-center gap-2.5">
        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px]",
            t.wash,
          )}
        >
          <Glyph className="h-4 w-4 text-[var(--text-2)]" />
        </span>
        <span className="min-w-0 flex-1 text-[13.5px] font-semibold leading-tight text-[var(--text-1)]">
          {name}
        </span>
        <span className="shrink-0 font-mono text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">
          {tag}
        </span>
      </span>
      <span className="mt-2 text-[12.5px] leading-relaxed text-[var(--text-3)]">
        {description}
      </span>
      <span className="mt-auto pt-2.5 text-[12px] font-semibold text-[var(--brand-700)]">
        {cta}
        <span aria-hidden> &rarr;</span>
      </span>
    </>
  );
}

/** Matches the server's MAX_PRESS_BYTES (press-body.ts), which can't be imported into the browser. */
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

/** A line as typed. Numbers stay text until they're used, or "-50" loses its minus on the way in. */
type DraftItem = { description: string; quantity: string; unitPrice: string };

const emptyItem = (): DraftItem => ({ description: "", quantity: "1", unitPrice: "" });

/** The lines worth pricing. */
const readItems = (items: DraftItem[]): SuiteItem[] =>
  items
    .filter((i) => i.description.trim())
    .map((i) => ({
      description: i.description,
      quantity: Math.max(0, Number(i.quantity) || 0),
      unitPrice: Number(i.unitPrice) || 0,
    }));

/** The last few things this person started, kept in their browser only (§343). */
const RECENT_KEY = "foundry.docs.recent-templates";
const RECENT_MAX = 4;
const START_IDS = new Set(START.map((c) => c.id));
const SUITE_IDS = new Set(SUITE_TEMPLATES.map((t) => t.id));

function readRecent(): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function rememberRecent(id: string) {
  try {
    const next = [id, ...readRecent().filter((v) => v !== id)].slice(0, RECENT_MAX);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private mode or storage full: the gallery works without it.
  }
}

/** Every word typed has to appear somewhere in the card: its name, what it's for, or its group. */
export function matchesQuery(query: string, ...fields: string[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

const TITLE_MAX = 200;

export function NewDocumentGallery({
  open,
  onClose,
  canUseSuite,
}: {
  open: boolean;
  onClose: () => void;
  /** Admin or Super Admin: shows the business suite (§337). The server checks again. */
  canUseSuite: boolean;
}) {
  const router = useRouter();
  const clientsQuery = useClientList(
    { status: "ALL", search: "" },
    { enabled: open && canUseSuite },
  );
  const clients = useMemo(
    () =>
      [...(clientsQuery.data?.clients ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    [clientsQuery.data?.clients],
  );
  const [clientId, setClientId] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  // The old Blocks wizard let you name a document before it was made; this does the same (§343).
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The priced-lines step for a quote or an invoice (§340).
  const [priced, setPriced] = useState<SuiteTemplate | null>(null);
  const [items, setItems] = useState<DraftItem[]>([emptyItem()]);
  const [vatRate, setVatRate] = useState(20);
  const [terms, setTerms] = useState<{
    vatRate: number;
    hasBankDetails: boolean;
  } | null>(null);

  useEffect(() => {
    if (!open || !canUseSuite || terms) return;
    let live = true;
    fetch("/api/settings/billing")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const d = j?.data ?? j;
        if (!live || !d) return;
        const rate = d.billing?.vatRate ?? d.terms?.vatRate ?? 20;
        setTerms({ vatRate: rate, hasBankDetails: Boolean(d.hasBankDetails) });
        setVatRate(rate);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, canUseSuite, terms]);

  useEffect(() => {
    if (open) setRecent(readRecent());
  }, [open]);

  const filters: Filter[] = canUseSuite
    ? ["All", "Start", ...SUITE_GROUPS.map((g) => g.id)]
    : [];
  const count = (f: Filter) =>
    f === "All" ? START.length + SUITE_TEMPLATES.length : f === "Start" ? START.length : SUITE_TEMPLATES.filter((t) => t.group === f).length;
  const q = query.trim();
  const startCards = filter === "All" || filter === "Start" ? START.filter((c) => matchesQuery(q, c.name, c.description, c.tag, "start blank")) : [];
  const groups = canUseSuite
    ? SUITE_GROUPS.filter((g) => filter === "All" || g.id === filter)
        .map((g) => ({
          ...g,
          templates: SUITE_TEMPLATES.filter((t) => t.group === g.id && matchesQuery(q, t.name, t.description, g.id, g.blurb)),
        }))
        .filter((g) => g.templates.length)
    : [];
  const recentCards =
    filter === "All" && !q
      ? recent
          .filter((id) => START_IDS.has(id as StartCard["id"]) || (canUseSuite && SUITE_IDS.has(id)))
          .map((id) => START.find((c) => c.id === id) ?? SUITE_TEMPLATES.find((t) => t.id === id)!)
      : [];
  const nothing = !startCards.length && !groups.length;
  const named = title.trim().slice(0, TITLE_MAX);

  function close() {
    setPriced(null);
    setError(null);
    setQuery("");
    setTitle("");
    onClose();
  }

  function startCard(card: StartCard) {
    if (card.id !== "import") {
      rememberRecent(card.id);
    }
    void startBlank(card);
  }

  function renderStart(card: StartCard) {
    return (
      <li key={card.id}>
        <button type="button" onClick={() => startCard(card)} disabled={busy !== null} className={CARD}>
          <CardFace
            name={card.name}
            description={card.description}
            tag={card.tag}
            icon={card.icon}
            toneName={card.id === "deck" ? "violet" : card.id === "import" ? "slate" : "blue"}
            cta={busy === card.id ? (card.id === "import" ? "Opening…" : "Creating…") : card.id === "import" ? "Choose a file" : "Create"}
          />
        </button>
      </li>
    );
  }

  function renderSuite(t: SuiteTemplate) {
    return (
      <li key={t.id}>
        <button type="button" onClick={() => pick(t)} disabled={busy !== null} className={CARD}>
          <CardFace
            name={t.name}
            description={t.description}
            tag={t.cover === "none" ? "Letterhead" : "Cover"}
            icon={GROUP_LOOK[t.group].icon}
            toneName={GROUP_LOOK[t.group].tone}
            cta={
              busy === t.id
                ? "Writing…"
                : PRICED_TEMPLATES.has(t.id)
                  ? "Add the lines"
                  : t.forClient && !clientId
                    ? "Create, client to fill in"
                    : "Create"
            }
          />
        </button>
      </li>
    );
  }

  const heading = (label: string, blurb: string, Glyph?: Icon) => (
    <h3 className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">
      {Glyph ? <Glyph className="h-3.5 w-3.5" aria-hidden /> : null}
      {label}{" "}
      <span className="font-normal normal-case tracking-normal">· {blurb}</span>
    </h3>
  );

  const fileInput = useRef<HTMLInputElement>(null);

  /** Open a .docx (§342): a new Press document whose file is the one chosen, named after it. */
  async function importDocx(file: File) {
    if (busy) return;
    setError(null);
    if (!/\.docx$/i.test(file.name)) return setError("Choose a Word document (.docx). Older .doc files need saving as .docx first.");
    if (file.size > MAX_IMPORT_BYTES) return setError(`That file is ${(file.size / 1024 / 1024).toFixed(1)}MB; the most Press can hold is 25MB.`);
    setBusy("import");
    let createdId: string | null = null;
    try {
      const fromFile = file.name.replace(/\.docx$/i, "").trim() || "Imported document";
      const { proposal } = await createProposal({ title: named || fromFile, documentType: "PRESS" });
      createdId = proposal.id;
      const r = await fetch(`/api/documents/${proposal.id}/file`, { method: "PUT", body: file });
      if (!r.ok) {
        const j = await r.json().catch(() => null);
        throw new Error(j?.error ?? "Could not read that document.");
      }
      router.push(documentHref(proposal));
    } catch (cause) {
      // Don't leave an empty document behind for a file that never arrived.
      if (createdId) await deleteProposal(createdId).catch(() => undefined);
      setError(cause instanceof Error ? cause.message : "Could not open that document.");
      setBusy(null);
    }
  }

  async function startBlank(card: StartCard) {
    if (card.id === "import") {
      fileInput.current?.click();
      return;
    }
    if (busy) return;
    setBusy(card.id);
    setError(null);
    try {
      const { proposal } = await createProposal(
        card.id === "deck"
          ? { title: named || "Untitled Deck", documentType: "DECK" }
          : { title: named || "Untitled document", documentType: "PRESS" },
      );
      const href = documentHref(proposal);
      // Deck lives outside the app shell, so it is a full page load.
      if (card.id === "deck") window.location.assign(href);
      else router.push(href);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : `Could not create the ${card.name.toLowerCase()}.`,
      );
      setBusy(null);
    }
  }

  async function createSuite(template: SuiteTemplate, withLines: boolean) {
    if (busy) return;
    setBusy(template.id);
    setError(null);
    const lines = readItems(items);
    rememberRecent(template.id);
    try {
      const { proposal } = await createProposal({
        ...(named ? { title: named } : {}),
        documentType: "PRESS",
        pressSuite: template.id,
        clientId: template.forClient && clientId ? clientId : undefined,
        pressSuiteMoney:
          withLines && lines.length ? { items: lines, vatRate } : undefined,
      });
      router.push(`/app/docs/press/${proposal.id}`);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : `Could not create the ${template.name.toLowerCase()}.`,
      );
      setBusy(null);
    }
  }

  function pick(template: SuiteTemplate) {
    if (PRICED_TEMPLATES.has(template.id)) {
      setItems([emptyItem()]);
      setPriced(template);
      setError(null);
      return;
    }
    void createSuite(template, false);
  }

  const totals = suiteTotals(
    readItems(items),
    vatRate,
  );
  const gbp = (n: number) =>
    `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const setItem = (i: number, patch: Partial<DraftItem>) =>
    setItems((all) => all.map((it, j) => (j === i ? { ...it, ...patch } : it)));

  return (
    <Modal
      open={open}
      onClose={close}
      title="New document"
      panelClassName="w-full max-w-5xl"
    >
      <div className="flex max-h-[calc(100dvh-7rem)] flex-col sm:max-h-[80vh]">
        {priced ? (
          <>
            <div className="flex shrink-0 items-center gap-3 border-b border-[var(--border-2)] px-5 pb-4 pt-5">
              <button
                type="button"
                onClick={() => setPriced(null)}
                className="app-button app-button-secondary app-button-sm"
                aria-label="Back to templates"
              >
                <ArrowLeftIcon className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-[var(--text-1)]">
                  What the {priced.name.toLowerCase()} is for
                </p>
                <p className="text-[12.5px] text-[var(--text-3)]">
                  Lines, quantities and prices before VAT. You can still edit
                  everything in Press.
                </p>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <div className="hidden grid-cols-[minmax(0,1fr)_5rem_7.5rem_2rem] gap-2 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)] sm:grid">
                <span>Description</span>
                <span className="text-right">Qty</span>
                <span className="text-right">Unit price (£)</span>
                <span />
              </div>
              <ul className="flex flex-col gap-2.5 sm:gap-2">
                {items.map((it, i) => (
                  <li
                    key={i}
                    className="grid grid-cols-[5rem_minmax(0,1fr)_2rem] gap-2 sm:grid-cols-[minmax(0,1fr)_5rem_7.5rem_2rem]"
                  >
                    <input
                      aria-label={`Line ${i + 1} description`}
                      className="app-input col-span-3 h-9 text-[16px] sm:col-span-1 sm:text-[13px]"
                      placeholder={
                        i === 0 ? "Design and build, phase one" : "Description"
                      }
                      value={it.description}
                      maxLength={300}
                      onChange={(e) =>
                        setItem(i, { description: e.target.value })
                      }
                    />
                    <label className="flex flex-col gap-1 sm:contents">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)] sm:hidden">
                        Qty
                      </span>
                      <input
                        aria-label={`Line ${i + 1} quantity`}
                        className="app-input h-9 text-right text-[16px] sm:text-[13px]"
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="any"
                        value={it.quantity}
                        onChange={(e) =>
                          setItem(i, { quantity: e.target.value })
                        }
                      />
                    </label>
                    <label className="flex flex-col gap-1 sm:contents">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)] sm:hidden">
                        Unit price (£)
                      </span>
                      <input
                        aria-label={`Line ${i + 1} unit price`}
                        className="app-input h-9 text-right text-[16px] sm:text-[13px]"
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        placeholder="0"
                        value={it.unitPrice}
                        onChange={(e) =>
                          setItem(i, { unitPrice: e.target.value })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      aria-label={`Remove line ${i + 1}`}
                      disabled={items.length === 1}
                      onClick={() =>
                        setItems((all) => all.filter((_, j) => j !== i))
                      }
                      className="flex h-9 w-8 items-center justify-center self-end rounded-[6px] text-[var(--text-4)] transition enabled:hover:bg-[var(--surface-2)] enabled:hover:text-[var(--danger-500)] disabled:opacity-30"
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={items.length >= 40}
                onClick={() => setItems((all) => [...all, emptyItem()])}
                className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--brand-700)] disabled:opacity-50"
              >
                <PlusIcon className="h-4 w-4" /> Add a line
              </button>

              <div className="mt-5 flex flex-col gap-4 border-t border-[var(--border-3)] pt-4 sm:flex-row sm:items-start sm:justify-between">
                <label className="flex flex-col gap-1 text-[12px] font-semibold text-[var(--text-2)]">
                  VAT rate (%)
                  <input
                    className="app-input h-9 w-28 text-[16px] sm:text-[13px]"
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    value={vatRate}
                    onChange={(e) =>
                      setVatRate(
                        Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                      )
                    }
                  />
                </label>
                <dl className="grid min-w-[14rem] grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-[13px]">
                  <dt className="text-[var(--text-3)]">Subtotal</dt>
                  <dd className="text-right tabular-nums text-[var(--text-1)]">
                    {gbp(totals.subtotal)}
                  </dd>
                  <dt className="text-[var(--text-3)]">VAT at {vatRate}%</dt>
                  <dd className="text-right tabular-nums text-[var(--text-1)]">
                    {gbp(totals.vat)}
                  </dd>
                  <dt className="font-semibold text-[var(--text-1)]">Total</dt>
                  <dd className="text-right font-semibold tabular-nums text-[var(--text-1)]">
                    {gbp(totals.total)}
                  </dd>
                </dl>
              </div>
              {priced.id === "invoice" && terms && !terms.hasBankDetails ? (
                <p className="mt-4 rounded-[8px] bg-[var(--warning-50)] px-3 py-2 text-[12.5px] text-[var(--text-2)]">
                  No bank details are saved yet, so the invoice will ask for
                  them. A Super Admin can add them in Settings → Documents →
                  Bank details.
                </p>
              ) : null}
              {error ? (
                <p className="mt-3 text-[12.5px] text-[var(--danger-500)]">
                  {error}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-[var(--border-2)] px-5 py-3 sm:flex-row sm:justify-end">
              <button
                type="button"
                className="app-button app-button-secondary app-button-md"
                disabled={busy !== null}
                onClick={() => void createSuite(priced, false)}
              >
                Skip, fill in later
              </button>
              <button
                type="button"
                className="app-button app-button-primary app-button-md"
                disabled={busy !== null || totals.lines.length === 0}
                onClick={() => void createSuite(priced, true)}
              >
                {busy ? "Writing…" : `Create ${priced.name.toLowerCase()}`}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="shrink-0 border-b border-[var(--border-2)] px-5 pb-4 pt-5">
              <p className="max-w-2xl text-[13px] leading-relaxed text-[var(--text-3)]">
                {canUseSuite ? (
                  <>
                    Word documents in your own branding, written for you. Choose
                    a client and their name, address and VAT number are filled
                    in; anything Foundry doesn&rsquo;t know is left as a{" "}
                    <span className="font-mono text-[12px] text-[var(--text-2)]">
                      [placeholder]
                    </span>{" "}
                    to replace.
                  </>
                ) : (
                  <>A Word document in the house style, a .docx of your own, or a slide deck.</>
                )}
              </p>
              <div className={cn("mt-4 grid gap-3", canUseSuite && "sm:grid-cols-2")}>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <label className="flex min-w-0 flex-col gap-1 text-[12px] font-semibold text-[var(--text-2)]">
                    <span>
                      Title <span className="font-normal text-[var(--text-4)]">(optional)</span>
                    </span>
                    <input
                      className="app-input h-9 w-full text-[16px] sm:text-[13px]"
                      value={title}
                      maxLength={TITLE_MAX}
                      placeholder="e.g. Website rebuild, phase two"
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                  <p className="text-[11.5px] text-[var(--text-4)]">
                    {named ? <>It will be called &ldquo;{named}&rdquo;.</> : canUseSuite ? <>Leave it empty and the template names it, e.g. &ldquo;Invoice INV-2026-004&rdquo;.</> : <>Leave it empty for &ldquo;Untitled document&rdquo;; you can rename it later.</>}
                  </p>
                </div>
                {canUseSuite ? (
                  <label className="flex min-w-0 flex-col gap-1 text-[12px] font-semibold text-[var(--text-2)]">
                    For client
                    <select
                      className="app-input h-9 w-full text-[16px] sm:text-[13px]"
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                    >
                      <option value="">No client yet</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            </div>

            {filters.length ? (
              <div className="flex shrink-0 flex-col gap-2 px-5 pb-1 pt-3 md:flex-row md:items-center md:justify-between">
                <div role="tablist" aria-label="Filter templates" className="-mx-1 flex gap-1 overflow-x-auto px-1">
                  {filters.map((f) => (
                    <button
                      key={f}
                      type="button"
                      role="tab"
                      aria-selected={filter === f}
                      onClick={() => setFilter(f)}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-[12.5px] font-semibold transition",
                        filter === f
                          ? "bg-[var(--surface-brand-soft)] text-[var(--brand-700)]"
                          : "text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]",
                      )}
                    >
                      {f}
                      <span className="font-mono text-[10.5px] font-normal tabular-nums opacity-70">{count(f)}</span>
                    </button>
                  ))}
                </div>
                <label className="relative block w-full shrink-0 md:w-64">
                  <span className="sr-only">Search templates</span>
                  <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" aria-hidden />
                  <input
                    type="search"
                    className="app-input h-9 w-full pl-8 pr-8 text-[16px] sm:text-[13px]"
                    placeholder="Search templates"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && query) {
                        // First Escape clears the search; the next one closes the dialog. The
                        // dialog listens on `document` too, so stop the event outright (§344).
                        e.preventDefault();
                        e.nativeEvent.stopImmediatePropagation();
                        setQuery("");
                      }
                    }}
                  />
                  {query ? (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setQuery("")}
                      className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[5px] text-[var(--text-4)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)]"
                    >
                      <XMarkIcon className="h-4 w-4" />
                    </button>
                  ) : null}
                </label>
              </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-2">
              {recentCards.length ? (
                <section className="mt-3">
                  {heading("Recent", "What you started last", ClockIcon)}
                  <ul className="mt-2 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    {recentCards.map((c) => ("group" in c ? renderSuite(c) : renderStart(c)))}
                  </ul>
                </section>
              ) : null}
              {startCards.length ? (
                <section className={recentCards.length ? "mt-5" : "mt-3"}>
                  {heading("Start", "From a clean page")}
                  <ul className="mt-2 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">{startCards.map(renderStart)}</ul>
                </section>
              ) : null}
              {groups.map((group) => (
                <section key={group.id} className="mt-5">
                  {heading(group.id, group.blurb)}
                  <ul className="mt-2 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">{group.templates.map(renderSuite)}</ul>
                </section>
              ))}
              {nothing ? (
                <div className="mt-6 rounded-[10px] border border-dashed border-[var(--border-2)] px-4 py-8 text-center">
                  <p className="text-[13px] font-semibold text-[var(--text-1)]">Nothing matches &ldquo;{q}&rdquo;</p>
                  <p className="mt-1 text-[12.5px] text-[var(--text-3)]">
                    Try a word like invoice, contract or letter
                    {filter !== "All" ? <>, or look in <button type="button" className="font-semibold text-[var(--brand-700)]" onClick={() => setFilter("All")}>all templates</button></> : null}.
                  </p>
                </div>
              ) : null}
              <input
                ref={fileInput}
                type="file"
                accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden"
                aria-label="Choose a .docx to open"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void importDocx(file);
                }}
              />
              {error ? (
                <p className="mt-3 text-[12.5px] text-[var(--danger-500)]">
                  {error}
                </p>
              ) : null}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
