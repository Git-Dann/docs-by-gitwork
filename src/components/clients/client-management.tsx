"use client";

import { usePublicLink } from "@/components/brand/workspace-identity-context";
import {
  ArrowRightCircleIcon,
  BookOpenIcon,
  ViewColumnsIcon,
  CheckIcon,
  ClipboardDocumentIcon,
  LinkIcon,
  MagnifyingGlassIcon,
  PauseCircleIcon,
  PlusIcon,
  SparklesIcon,
  TrashIcon,
  ClipboardDocumentListIcon,
  Squares2X2Icon,
  UserPlusIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DatePicker } from "@/components/ui/date-picker";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { clientColour } from "@/lib/client-colour";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import {
  useBulkDeleteClients,
  useBulkSetClientStatus,
  useClientList,
  useCreateClient,
  useCreateOnboardingLink,
  useDeleteClient,
  useDeletedClients,
  useDeleteOnboardingLink,
  useOnboardingLinks,
} from "@/hooks/use-proposals";
import { useOnboardingForms } from "@/hooks/use-onboarding-forms";
import { usePermissions } from "@/hooks/use-permissions";
import { cn, formatDate } from "@/lib/format";
import type { ClientEngagementType, ClientListItem, LeadStage } from "@/types/client";
import { STAGE_LABEL } from "@/lib/crm/lead-stage-engine";
import type { OnboardingLinkRecord } from "@/lib/api";
import { DeletedClientsList } from "@/components/clients/deleted-clients";

type Tab = "active" | "suggested" | "leads" | "inactive" | "pending" | "onboarding" | "deleted";

/**
 * Split the ACTIVE fetch into the two tabs it feeds.
 *
 * SUGGESTED is a `source`, not a status, so suggested clients arrive inside the active list.
 * Exported and pure so the counting rule can be tested: the tab badges must show the same
 * numbers regardless of which tab is currently open. Before this split, `suggestedCount` was
 * derived from the *displayed* list, so it silently read 0 from any tab but Active.
 */
export function partitionActiveClients<T extends { source?: string | null }>(all: readonly T[]) {
  const suggested = all.filter((c) => c.source === "SUGGESTED");
  const active = all.filter((c) => c.source !== "SUGGESTED");
  return { active, suggested };
}

/** Format a whole-currency amount, e.g. 6200 USD → "$6,200". Falls back to "6200 USD". */
/** Live preview of the channel name as the operator types — matches the slug
 *  rules in slack/provisioning.ts (lowercase, dashes only). */
function slugifyForPreview(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

// ---------------------------------------------------------------------------
// DeleteButton — floating popover, matches platform-wide pattern
// ---------------------------------------------------------------------------
function DeleteButton({ clientSlug }: { clientSlug: string }) {
  const [open, setOpen] = useState(false);
  const { mutateAsync, isPending } = useDeleteClient();
  const { error: toastError } = useToast();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ top: 0, right: 0 });

  const close = useCallback(() => setOpen(false), []);

  function handleToggle(e: React.MouseEvent) {
    e.stopPropagation();
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setCoords({ top: rect.top, right: window.innerWidth - rect.right });
    }
    setOpen((v) => !v);
  }

  useEffect(() => {
    if (!open) return;
    function onMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (
        popoverRef.current && !popoverRef.current.contains(target) &&
        triggerRef.current && !triggerRef.current.contains(target)
      ) close();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    // Coords are captured on open; close on scroll/resize so the popover can't float detached.
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open, close]);

  async function handleDelete(e: React.MouseEvent) {
    e.stopPropagation();
    try {
      await mutateAsync(clientSlug);
    } catch (err) {
      toastError("Couldn't delete the client", err instanceof Error ? err.message : undefined);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        className={cn(
          "rounded-[6px] p-1.5 transition-all",
          open
            ? "bg-red-100 text-red-600"
            // Visible on touch devices; hover-reveal on desktop (sm+).
            : "text-[var(--text-4)] hover:bg-red-50 hover:text-red-500 opacity-100 sm:opacity-0 sm:group-hover:opacity-100",
        )}
        title="Delete client"
      >
        <TrashIcon className="h-3.5 w-3.5" />
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={popoverRef}
          style={{
            position: "fixed",
            top: coords.top,
            right: coords.right,
            transform: "translateY(calc(-100% - 8px))",
          }}
          className="z-[9999] w-44 rounded-[10px] border border-[rgba(0,0,0,0.08)] bg-white p-3 shadow-xl"
        >
          <div className="absolute -bottom-1.5 right-3 h-3 w-3 rotate-45 border-b border-r border-[rgba(0,0,0,0.08)] bg-white" />
          <p className="mb-2.5 text-xs font-medium text-[var(--text-1)]">Delete this client?</p>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={handleDelete}
              disabled={isPending}
              className="flex-1 rounded-[6px] bg-red-600 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60 transition"
            >
              {isPending ? "Deleting…" : "Delete"}
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); close(); }}
              className="flex-1 rounded-[6px] border border-[rgba(0,0,0,0.14)] py-1.5 text-xs font-medium text-[var(--text-2)] hover:bg-[var(--surface-1)] transition"
            >
              Cancel
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

const LEAD_STAGE_LABEL = STAGE_LABEL;
/** Early stages cool, late stages warm toward Won; Lost and On hold muted. */
const LEAD_STAGE_TONE: Record<LeadStage, string> = {
  NEW: "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300",
  CONTACTED: "bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300",
  DISCOVERY: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300",
  QUALIFIED: "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  SCOPING: "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  PROPOSAL_SENT: "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
  IN_DISCUSSION: "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
  CONTRACT_SENT: "bg-teal-50 text-teal-700 dark:bg-teal-950/40 dark:text-teal-300",
  WON: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  LOST: "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400",
  ON_HOLD: "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400",
};

/** Short "5 Jul" style date for the cards. */
function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  } catch {
    return "";
  }
}

/** Short label for a client's engagement structure. */
const ENGAGEMENT_LABELS: Record<ClientEngagementType, string> = {
  FIXED_SCOPE: "Fixed",
  PHASED: "Phased",
  ROLLING: "Rolling",
  RETAINER: "Retainer",
};

/** Bottom of a LEAD card — est. value + stage + follow-up (overdue flagged). */
function LeadCardBody({ client }: { client: ClientListItem }) {
  const stage = client.leadStage ?? null;
  const followUpIso = client.leadFollowUpAt ?? null;
  // By day: one due today is due today, not overdue from midnight.
  const overdue = followUpIso ? followUpIso.slice(0, 10) < new Date().toISOString().slice(0, 10) : false;
  const value = client.leadValue ?? null;
  return (
    <>
      <div className="flex items-end justify-between border-t border-[rgba(0,0,0,0.06)] pt-3">
        <div>
          {value != null ? (
            <p className="text-3xl leading-none tracking-tight text-[var(--text-1)]" style={{ fontFamily: "var(--font-display)" }}>
              {formatMoney(value, client.leadValueCurrency ?? "GBP")}
            </p>
          ) : (
            <p className="text-3xl leading-none tracking-tight text-[var(--text-4)]" style={{ fontFamily: "var(--font-display)" }}>—</p>
          )}
          <p className="widget-data-label mt-1 opacity-80">{value != null ? "est. value" : "no estimate"}</p>
        </div>
        <p className="widget-timestamp text-right">{formatDate(client.createdAt)}</p>
      </div>
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-2">
        <span className="justify-self-start">
          {stage ? (
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", LEAD_STAGE_TONE[stage])}>
              {LEAD_STAGE_LABEL[stage]}
            </span>
          ) : null}
        </span>
        <span className="widget-data-label justify-self-end whitespace-nowrap">
          {followUpIso ? (
            <span className={overdue ? "text-red-600 dark:text-red-400" : "text-[var(--text-2)]"}>
              {overdue ? "Overdue " : "Follow up "}
              {formatShortDate(followUpIso)}
            </span>
          ) : client.leadSource ? (
            <span className="text-[var(--text-3)]">{client.leadSource}</span>
          ) : null}
        </span>
      </div>
    </>
  );
}

/** Bottom of an INACTIVE (paused) card — "pick back up" date + reason. */
function InactiveCardBody({ client }: { client: ClientListItem }) {
  const resumeIso = client.resumeAt ?? null;
  return (
    <>
      <div className="flex items-end justify-between border-t border-[rgba(0,0,0,0.06)] pt-3">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
          <PauseCircleIcon className="h-3.5 w-3.5" />
          Paused
        </span>
        <p className="widget-timestamp text-right">{formatDate(client.createdAt)}</p>
      </div>
      <p className="widget-data-label text-[var(--text-2)]">
        {resumeIso ? `Pick back up ${formatShortDate(resumeIso)}` : "No resume date set"}
      </p>
      {client.pauseNote ? (
        <p className="line-clamp-2 text-xs text-[var(--text-3)]">{client.pauseNote}</p>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// ClientCard — card-based representation of a single client
// ---------------------------------------------------------------------------
function ClientCard({
  client,
  selectable = false,
  selected = false,
  onToggleSelect,
}: {
  client: ClientListItem;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (slug: string) => void;
}) {
  const router = useRouter();
  const { canViewClientFinancials, canViewPulse, canManageClients } = usePermissions();
  const devCount = client.devCount ?? 0;
  // Retainer burn-down (gated) — a thin bar under the metrics strip; red once over allowance.
  const retainerAllowance = client.retainerDays ?? 0;
  const showRetainerBar = canViewClientFinancials && retainerAllowance > 0;
  const retainerUsed = client.retainerDaysUsed ?? 0;
  const retainerPct = showRetainerBar
    ? Math.min(100, Math.round((retainerUsed / retainerAllowance) * 100))
    : 0;
  const retainerOver = retainerUsed > retainerAllowance;

  const isLead = client.status === "LEAD";
  const isPaused = client.status === "INACTIVE";
  // A known figure or nothing: mixed currencies and unpriced devs aren't a monthly cost.
  const monthly =
    canViewClientFinancials && client.monthlyCost && !client.monthlyCost.mixedCurrency && client.monthlyCost.pricedDevs > 0
      ? formatMoney(client.monthlyCost.amount, client.monthlyCost.currency)
      : null;
  const days =
    canViewClientFinancials && retainerAllowance > 0
      ? { value: `${retainerUsed}/${retainerAllowance}`, label: "Retainer days" }
      : canViewClientFinancials && typeof client.workingDays === "number" && client.workingDays > 0
        ? { value: String(client.workingDays), label: client.workingDays === 1 ? "Day" : "Days" }
        : null;
  const people = client.people ?? [];
  // §396: a touch of the client's own colour, washed in from the top corner. Decoration only.
  const colour = clientColour(client.name, client.brandColour);

  // §394: no header strip saying "CLIENT" and no row of faded Drive/GitHub icons. The name
  // leads; the figures sit in one row; the foot has who's on it and the two places you go most.
  return (
    <article
      className={cn(
        "widget-card group flex cursor-pointer flex-col transition hover:border-[var(--brand-400)] hover:shadow-[0_8px_24px_-12px_rgba(0,0,0,0.18)]",
        selected && "ring-2 ring-[var(--brand-700)]",
      )}
      style={{
        backgroundImage: `linear-gradient(150deg, color-mix(in srgb, ${colour} 16%, transparent) 0%, color-mix(in srgb, ${colour} 5%, transparent) 38%, transparent 70%)`,
      }}
      {...(selectable ? { "aria-pressed": selected } : {})}
      onClick={() =>
        selectable ? onToggleSelect?.(client.slug) : router.push(`/app/portal/${client.slug}`)
      }
    >
      <div className="flex items-start gap-3 p-4 pb-3">
        {selectable && (
          <span
            className={cn(
              "mt-3 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border",
              selected
                ? "border-[var(--brand-700)] bg-[var(--brand-700)] text-white"
                : "border-[var(--border-3)] bg-[var(--surface-0)]",
            )}
          >
            {selected ? <CheckIcon className="h-3 w-3" /> : null}
          </span>
        )}
        {client.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={client.logoUrl}
            alt=""
            className="h-11 w-11 shrink-0 rounded-[10px] border border-[var(--border-1)] object-cover"
          />
        ) : (
          <div
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border-1)]"
            style={{ backgroundColor: `color-mix(in srgb, ${colour} 22%, var(--surface-0))` }}
          >
            <span className="text-[15px] font-semibold text-[var(--text-1)]">{client.name.charAt(0).toUpperCase()}</span>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-[15px] font-semibold leading-snug text-[var(--text-1)]">
            <span className="truncate">{client.name}</span>
          </p>
          <p className="mt-0.5 truncate text-[12px] text-[var(--text-3)]">
            {client.source === "SUGGESTED" ? (
              <span className="inline-flex items-center gap-1 text-[var(--brand-700)]">
                <SparklesIcon className="h-3 w-3" />
                Suggested
              </span>
            ) : isLead ? (
              "Lead"
            ) : isPaused ? (
              "Paused"
            ) : client.engagementType && ENGAGEMENT_LABELS[client.engagementType] ? (
              `${ENGAGEMENT_LABELS[client.engagementType]} · ${client.endDate ? `ends ${formatShortDate(client.endDate)}` : "ongoing"}`
            ) : client.createdAt && !Number.isNaN(Date.parse(client.createdAt)) ? (
              `Client since ${new Date(client.createdAt).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}`
            ) : (
              "Client"
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
          {canViewPulse && typeof client.pulseHealthScore === "number" && client.pulseScanId && (
            <Link
              href={`/app/pulse/${client.pulseScanId}`}
              title={`Pulse score ${client.pulseHealthScore}/100`}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-1)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--text-2)] transition hover:bg-[var(--surface-2)]"
            >
              <span
                className={cn(
                  "inline-block h-1.5 w-1.5 rounded-full",
                  client.pulseHealthScore >= 75
                    ? "bg-[var(--success-500)]"
                    : client.pulseHealthScore >= 50
                      ? "bg-[var(--warning-500)]"
                      : "bg-[var(--danger-500)]",
                )}
              />
              {client.pulseHealthScore}
            </Link>
          )}
          {canManageClients ? (
            <span className="transition focus-within:opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
              <DeleteButton clientSlug={client.slug} />
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3 px-4 pb-4">
        {isLead ? (
          <LeadCardBody client={client} />
        ) : isPaused ? (
          <InactiveCardBody client={client} />
        ) : (
          <>
            {/* Only figures that are set (Dan, §395): a client with no cost or retainer shows
                devs alone rather than a row of dashes. */}
            <dl className="flex gap-6 rounded-[10px] bg-[var(--surface-1)]/80 px-3 py-2.5">
              <CardFigure value={String(devCount)} label={devCount === 1 ? "Dev" : "Devs"} />
              {monthly ? <CardFigure value={monthly} label="A month" /> : null}
              {days ? <CardFigure value={days.value} label={days.label} /> : null}
            </dl>
            {showRetainerBar && (
              <div
                className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-2)]"
                title={`Retainer: ${retainerUsed} of ${retainerAllowance} days used this month`}
              >
                <div
                  className={cn("h-full rounded-full", retainerOver ? "bg-[var(--danger-500)]" : "bg-[var(--brand-600)]")}
                  style={{ width: `${retainerOver ? 100 : retainerPct}%` }}
                />
              </div>
            )}
          </>
        )}

        {client.status !== "LEAD" ? (
          <div className="mt-auto flex items-center gap-2 pt-1">
            {people.length ? (
              <div className="flex -space-x-1.5" aria-label={`On it: ${people.map((p) => p.name).join(", ")}`}>
                {people.slice(0, 4).map((p) => (
                  <Avatar key={p.id} src={p.avatarUrl} name={p.name} size={24} title={p.name} className="ring-2 ring-[var(--surface-0)]" />
                ))}
                {people.length > 4 ? (
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--surface-2)] text-[10px] font-semibold text-[var(--text-3)] ring-2 ring-[var(--surface-0)]">
                    +{people.length - 4}
                  </span>
                ) : null}
              </div>
            ) : (
              <span className="text-[12px] text-[var(--text-4)]">Nobody placed</span>
            )}
            {!selectable ? (
              <div className="ml-auto flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                <Link
                  href={`/app/portal/${client.slug}/tasks`}
                  className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)] hover:text-[var(--brand-700)]"
                  title={`${client.name}'s task board`}
                >
                  <ViewColumnsIcon className="h-3.5 w-3.5" />
                  Board
                </Link>
                <Link
                  href={`/app/portal/${client.slug}/wiki`}
                  className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)] hover:text-[var(--brand-700)]"
                  title={`${client.name}'s wiki`}
                >
                  <BookOpenIcon className="h-3.5 w-3.5" />
                  Wiki
                </Link>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

/** One figure on a client card: the value, its label under it. Only figures that are set. */
function CardFigure({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0">
      <dd className="truncate text-[17px] leading-tight tabular-nums text-[var(--text-1)]" style={{ fontFamily: "var(--font-display)" }}>
        {value}
      </dd>
      <dt className="widget-data-label mt-0.5 truncate">{label}</dt>
    </div>
  );
}

// ---------------------------------------------------------------------------
// TabButton — small pill at the top of the management page
// ---------------------------------------------------------------------------
function TabButton({
  label,
  count,
  active,
  highlight,
  onClick,
}: {
  label: string;
  count: number | null;
  active: boolean;
  highlight?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] px-2.5 py-1.5 text-[13px] font-medium transition",
        active
          ? "bg-[var(--brand-50)] text-[var(--brand-700)]"
          : "text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]",
      )}
    >
      <span>{label}</span>
      {count !== null && (
        <span
          className={cn(
            "min-w-[18px] rounded-full px-1.5 text-center text-[11px] tabular-nums",
            active
              ? "text-[var(--brand-700)]"
              : highlight
                ? "bg-[var(--brand-600)] font-semibold text-white"
                : "text-[var(--text-4)]",
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}

/**
 * The book at a glance, over the active clients (§394): how many, what's waiting for review, and
 * what it all comes to a month for those who can see money. Each figure is a fact the cards below
 * add up to. A "need a look" count was here and went in §396: an alarm in amber over a page that
 * mostly needed nothing.
 */
function BookFigures({ clients, pending }: { clients: ClientListItem[]; pending: number }) {
  const { canViewClientFinancials } = usePermissions();
  const priced = clients.map((c) => c.monthlyCost).filter((m): m is NonNullable<typeof m> => Boolean(m && m.pricedDevs > 0 && !m.mixedCurrency));
  const currencies = new Set(priced.map((m) => m.currency));
  const monthly = canViewClientFinancials && priced.length && currencies.size === 1
    ? formatMoney(priced.reduce((sum, m) => sum + m.amount, 0), [...currencies][0])
    : null;
  const figures: { value: string; label: string }[] = [
    { value: String(clients.length), label: clients.length === 1 ? "Active client" : "Active clients" },
    ...(pending ? [{ value: String(pending), label: "Waiting for review" }] : []),
    ...(monthly ? [{ value: monthly, label: "A month" }] : []),
  ];
  return (
    <dl className="grid grid-cols-3 gap-x-4 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-10">
      {figures.map((f) => (
        <div key={f.label} className="min-w-0">
          <dd className="text-[22px] leading-none tracking-tight tabular-nums text-[var(--text-1)] sm:text-[26px]" style={{ fontFamily: "var(--font-display)" }}>
            {f.value}
          </dd>
          <dt className="widget-data-label mt-1.5">{f.label}</dt>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// OnboardingLinksList — shows IN_PROGRESS / SUBMITTED sessions
// ---------------------------------------------------------------------------
function OnboardingLinksList({ links }: { links: OnboardingLinkRecord[] }) {
  if (!links.length) {
    return (
      <div className="widget-card">
        <div className="widget-body py-20 text-center">
          <p className="text-sm font-medium text-[var(--text-2)]">
            No active onboarding links
          </p>
          <p className="mt-1 text-sm text-[var(--text-4)]">
            Click &ldquo;New onboarding link&rdquo; above to mint one for a new prospect.
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {links.map((link) => (
        <OnboardingLinkCard key={link.id} link={link} />
      ))}
    </div>
  );
}

function OnboardingLinkCard({ link }: { link: OnboardingLinkRecord }) {
  const [copied, setCopied] = useState(false);
  const deleteMutation = useDeleteOnboardingLink();
  const { error: toastError } = useToast();
  // On the business's own domain once verified (§423).
  const publicLink = usePublicLink();
  const fullUrl = useMemo(() => {
    if (typeof window === "undefined") return `/onboarding/${link.accessToken}`;
    return publicLink("onboarding", link.accessToken);
  }, [link.accessToken, publicLink]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard write blocked — fall back to selecting the input.
    }
  };

  const handleDelete = async () => {
    if (!window.confirm("Revoke this onboarding link? The URL will stop working.")) return;
    try {
      await deleteMutation.mutateAsync(link.id);
    } catch (err) {
      toastError("Couldn't revoke the link", err instanceof Error ? err.message : undefined);
    }
  };

  const company = link.fields.companyName?.trim() || link.label?.trim() || "Unnamed prospect";
  const contactName = [link.fields.contactFirstName, link.fields.contactLastName]
    .filter(Boolean)
    .join(" ");
  const contact = [contactName, link.fields.contactEmail].filter(Boolean).join(" · ");

  const opened = Boolean(link.firstViewedAt);
  const done = link.status === "SUBMITTED" || link.status === "LINKED";
  const statusLabel =
    link.status === "SUBMITTED"
      ? "SUBMITTED · AWAITING REVIEW"
      : link.status === "LINKED"
        ? "LINKED"
        : "IN PROGRESS";

  return (
    <article className="widget-card flex flex-col">
      <div className="widget-header">
        <span className="widget-header__label">{statusLabel}</span>
        <span className="widget-header__status">{formatDate(link.updatedAt)}</span>
      </div>

      <div className="flex flex-1 flex-col gap-4 p-4">
        {/* Avatar + name + revoke */}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] border border-[rgba(0,0,0,0.08)] bg-[var(--surface-1)]">
            <span className="text-sm font-semibold text-[var(--text-2)]">
              {company.charAt(0).toUpperCase()}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold leading-snug text-[var(--text-1)]">{company}</p>
            {contact && <p className="truncate text-xs text-[var(--text-4)]">{contact}</p>}
          </div>
          <button
            type="button"
            onClick={handleDelete}
            disabled={deleteMutation.isPending}
            className="rounded-[6px] p-1.5 text-[var(--text-4)] transition hover:bg-red-50 hover:text-red-500"
            title="Revoke link"
          >
            <TrashIcon className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Progress (page reached) + opened — mirrors the client card's stat row */}
        <div className="flex items-end justify-between border-t border-[rgba(0,0,0,0.06)] pt-3">
          <div className="min-w-0">
            {done ? (
              <>
                <p
                  className="text-3xl leading-none tracking-tight text-[var(--brand-700)]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  ✓
                </p>
                <p className="widget-data-label mt-1">submitted</p>
              </>
            ) : opened ? (
              <>
                <p
                  className="text-3xl leading-none tracking-tight text-[var(--text-1)]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {link.currentStep}
                  <span className="text-lg text-[var(--text-4)]"> / {link.totalSteps}</span>
                </p>
                <p className="widget-data-label mt-1 truncate">step · {link.currentStepLabel}</p>
              </>
            ) : (
              <>
                <p
                  className="text-3xl leading-none tracking-tight text-[var(--text-4)]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  —
                </p>
                <p className="widget-data-label mt-1 opacity-60">not opened yet</p>
              </>
            )}
          </div>
          <div className="shrink-0 text-right">
            <span className="widget-data-label inline-flex items-center justify-end gap-1.5">
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  opened ? "bg-[var(--brand-600)]" : "bg-[var(--border-3)]",
                )}
              />
              {opened ? "Opened" : "Not opened"}
            </span>
            {opened && link.firstViewedAt && (
              <p className="widget-timestamp mt-1">{formatDate(link.firstViewedAt)}</p>
            )}
          </div>
        </div>

        {/* Link + copy (pinned to the bottom so cards align) */}
        <div className="mt-auto flex items-center gap-2 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2">
          <code className="flex-1 truncate font-mono text-[11px] text-[var(--text-3)]">{fullUrl}</code>
          <button
            type="button"
            onClick={handleCopy}
            className="app-button app-button-utility app-button-xs"
            title="Copy URL"
          >
            <ClipboardDocumentIcon className="h-3.5 w-3.5" />
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// ClientBatchBar — floating bulk-action bar for multi-selected clients
// ---------------------------------------------------------------------------
function ClientBatchBar({
  selected,
  onClear,
}: {
  selected: ClientListItem[];
  onClear: () => void;
}) {
  const bulkDelete = useBulkDeleteClients();
  const bulkStatus = useBulkSetClientStatus();
  const { error: toastError } = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const busy = bulkDelete.isPending || bulkStatus.isPending;
  const n = selected.length;
  const slugs = selected.map((c) => c.slug);
  // "Move to workflow" (→ ACTIVE) only makes sense when every selected client is pending.
  const allPending = n > 0 && selected.every((c) => c.status === "PENDING_REVIEW");

  async function doDelete() {
    try {
      await bulkDelete.mutateAsync(slugs);
      onClear();
    } catch (err) {
      toastError("Not every client was deleted", err instanceof Error ? err.message : undefined);
    }
    setConfirmDelete(false);
  }
  async function doMoveToWorkflow() {
    try {
      await bulkStatus.mutateAsync({ slugs, status: "ACTIVE" });
      onClear();
    } catch (err) {
      toastError("Not every client was moved", err instanceof Error ? err.message : undefined);
    }
  }

  return (
    <div className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-[12px] border border-[var(--border-2)] bg-white px-3 py-2 shadow-[0_12px_36px_-6px_rgba(0,0,0,0.30)]">
      <span className="whitespace-nowrap text-sm font-semibold text-[var(--brand-800)]">{n} selected</span>
      <button
        type="button"
        onClick={onClear}
        className="inline-flex items-center gap-1 rounded-[6px] px-1.5 py-1 text-xs font-medium text-[var(--brand-800)] hover:bg-[var(--surface-1)]"
      >
        <XMarkIcon className="h-3.5 w-3.5" />
        Clear
      </button>
      <span className="mx-0.5 h-5 w-px bg-[var(--border-2)]" />
      {allPending && (
        <button
          type="button"
          disabled={busy}
          onClick={doMoveToWorkflow}
          className="inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--border-2)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)] disabled:opacity-50"
        >
          <ArrowRightCircleIcon className="h-3.5 w-3.5" />
          Move to workflow
        </button>
      )}
      {confirmDelete ? (
        <div className="inline-flex items-center gap-1.5 rounded-[7px] border border-red-300 bg-red-50 px-2 py-1">
          <span className="text-[11px] font-medium text-red-700">Delete {n}?</span>
          <button
            type="button"
            disabled={busy}
            onClick={doDelete}
            className="rounded-[5px] bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            {busy ? "…" : "Yes"}
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(false)}
            className="rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-100"
          >
            No
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirmDelete(true)}
          className="inline-flex items-center gap-1.5 rounded-[7px] border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50"
        >
          <TrashIcon className="h-3.5 w-3.5" />
          Delete
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// AddLeadModal — create a prospect (status = LEAD) with the usual CRM fields
// ---------------------------------------------------------------------------
function AddLeadModal({ onClose }: { onClose: () => void }) {
  const createLead = useCreateClient();
  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [source, setSource] = useState("");
  const [stage, setStage] = useState<LeadStage>("NEW");
  const [followUp, setFollowUp] = useState("");
  const [value, setValue] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Lead name is required.");
      return;
    }
    setError(null);
    try {
      await createLead.mutateAsync({
        name: trimmed,
        status: "LEAD",
        primaryContactName: contactName.trim() || undefined,
        primaryContactEmail: contactEmail.trim() || undefined,
        leadSource: source.trim() || undefined,
        leadStage: stage,
        leadFollowUpAt: followUp || undefined,
        leadValue: value.trim() ? Number(value) : undefined,
        notes: notes.trim() || undefined,
      });
      // Stay on the Leads list (the query invalidation refreshes it) — don't jump into the client.
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create lead.");
    }
  }

  return (
    <Modal open onClose={onClose} title="Add lead" panelClassName="app-dialog-fixed flex w-full max-w-3xl flex-col">
          <div className="flex-1 min-h-0 space-y-5 overflow-y-auto p-6">
            <p className="text-sm text-[var(--text-3)]">A prospect to follow up. Convert to a client when they sign.</p>

            <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
              {/* LEFT */}
              <div className="space-y-4">
                <label className="block">
                  <span className="app-field-label">Name *</span>
                  <input value={name} onChange={(e) => setName(e.target.value)} className="app-input" placeholder="Acme Health" autoFocus />
                </label>
                <label className="block">
                  <span className="app-field-label">Contact name</span>
                  <input value={contactName} onChange={(e) => setContactName(e.target.value)} className="app-input" />
                </label>
                <label className="block">
                  <span className="app-field-label">Source</span>
                  <input value={source} onChange={(e) => setSource(e.target.value)} className="app-input" placeholder="Referral, inbound…" />
                </label>
                <label className="block">
                  <span className="app-field-label">Next follow-up</span>
                  <DatePicker value={followUp} onChange={setFollowUp} />
                </label>
              </div>

              {/* RIGHT */}
              <div className="space-y-4">
                <label className="block">
                  <span className="app-field-label">Contact email</span>
                  <input value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className="app-input" type="email" />
                </label>
                <label className="block">
                  <span className="app-field-label">Stage</span>
                  <select value={stage} onChange={(e) => setStage(e.target.value as LeadStage)} className="app-input">
                    {(Object.keys(LEAD_STAGE_LABEL) as LeadStage[]).map((s) => (
                      <option key={s} value={s}>{LEAD_STAGE_LABEL[s]}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="app-field-label">Est. value (£)</span>
                  <input value={value} onChange={(e) => setValue(e.target.value)} className="app-input" type="number" min="0" inputMode="numeric" />
                </label>
              </div>

              {/* Notes — full width */}
              <div className="border-t border-[var(--border-2)] pt-4 sm:col-span-2">
                <label className="block">
                  <span className="app-field-label">Notes</span>
                  <textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="app-textarea min-h-[64px]" rows={2} />
                </label>
              </div>

              {error ? <p className="text-sm text-[var(--danger-500)] sm:col-span-2">{error}</p> : null}
            </div>
          </div>

          <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-2)] px-6 py-4">
            <Button type="button" variant="secondary" size="md" onClick={onClose}>Cancel</Button>
            <Button type="button" variant="primary" size="md" onClick={submit} disabled={createLead.isPending}>
              {createLead.isPending ? "Adding…" : "Add lead"}
            </Button>
          </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// ClientManagement — Portal overview
// ---------------------------------------------------------------------------
export function ClientManagement() {
  const router = useRouter();
  const { canManageClients, isSuperAdmin, isExternal, isPending: permsLoading } = usePermissions();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<Tab>("active");
  const [showCreate, setShowCreate] = useState(false);
  const [showNewLink, setShowNewLink] = useState(false);
  const [clientName, setClientName] = useState("");
  const [createInternalChannel, setCreateInternalChannel] = useState(true);
  const [createExternalChannel, setCreateExternalChannel] = useState(false);
  const [externalInviteeEmail, setExternalInviteeEmail] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedSlugs, setSelectedSlugs] = useState<Set<string>>(new Set());
  const [showAddLead, setShowAddLead] = useState(false);
  const activeQuery = useClientList({ search, status: "ACTIVE" });
  const leadsQuery = useClientList({ search, status: "LEAD" });
  const inactiveQuery = useClientList({ search, status: "INACTIVE" });
  const pendingQuery = useClientList({ search, status: "PENDING_REVIEW" });
  const onboardingQuery = useOnboardingLinks();
  // Deleted clients — only fetched for people who can manage clients (the route asserts it).
  const deletedQuery = useDeletedClients(canManageClients);
  const deletedCount = deletedQuery.data?.length ?? 0;
  const createClientMutation = useCreateClient();

  useEffect(() => {
    if (typeof window === "undefined") return;
    const requestedTab = new URLSearchParams(window.location.search).get("tab");
    if (
      requestedTab === "onboarding" ||
      requestedTab === "pending" ||
      requestedTab === "leads" ||
      requestedTab === "suggested" ||
      requestedTab === "inactive" ||
      requestedTab === "deleted"
    ) {
      setTab(requestedTab);
    }
  }, []);

  // Leads are Super-Admin-only — if a non-super-admin lands on it (deep link), bounce to Active.
  useEffect(() => {
    if (!permsLoading && !isSuperAdmin && tab === "leads") setTab("active");
  }, [permsLoading, isSuperAdmin, tab]);

  // Drive the right list off the selected tab.
  const listQuery =
    tab === "active" || tab === "suggested"
      ? activeQuery
      : tab === "leads"
        ? leadsQuery
        : tab === "inactive"
          ? inactiveQuery
          : pendingQuery;
  const isPending =
    tab === "onboarding" ? onboardingQuery.isPending : tab === "deleted" ? false : listQuery.isPending;
  const error = tab === "onboarding" ? onboardingQuery.error : tab === "deleted" ? null : listQuery.error;
  const data = listQuery.data;

  /**
   * SUGGESTED is a `source`, not a status — suggested clients come back inside the ACTIVE
   * list. They used to render mixed into the Active grid, which made "Active 13" a count of
   * two different things. Active and Suggested are now separate tabs over the same fetch.
   */
  const rawClients = useMemo(() => data?.clients ?? [], [data]);
  const clients = useMemo(() => {
    if (tab === "active") return partitionActiveClients(rawClients).active;
    if (tab === "suggested") return partitionActiveClients(rawClients).suggested;
    return rawClients;
  }, [rawClients, tab]);
  const onboardingLinks = useMemo(
    () => onboardingQuery.data?.links ?? [],
    [onboardingQuery.data?.links],
  );
  // Off `activeQuery`, NOT the currently-displayed list: the tab badges have to show the
  // same numbers whichever tab you are standing on.
  const activeClientsAll = useMemo(
    () => activeQuery.data?.clients ?? [],
    [activeQuery.data?.clients],
  );
  const activeSplit = useMemo(() => partitionActiveClients(activeClientsAll), [activeClientsAll]);
  const suggestedCount = activeSplit.suggested.length;
  const pendingClients = useMemo(
    () => pendingQuery.data?.clients ?? [],
    [pendingQuery.data],
  );
  const pendingCount = pendingClients.length;
  const activeCount = activeSplit.active.length;
  const leadsCount = leadsQuery.data?.clients?.length ?? 0;
  const inactiveCount = inactiveQuery.data?.clients?.length ?? 0;
  const openOnboardingCount = useMemo(
    () => onboardingLinks.filter((l) => l.status !== "LINKED").length,
    [onboardingLinks],
  );

  // Bulk selection — reset whenever the view (tab/search) changes so a stale selection can't
  // act on clients that are no longer visible.
  useEffect(() => {
    setSelectMode(false);
    setSelectedSlugs(new Set());
  }, [tab, search]);
  const toggleSelect = useCallback((slug: string) => {
    setSelectedSlugs((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }, []);
  // On the Active tab both the active grid and the bottom "Pending review" grid are selectable;
  // on the Pending tab `clients` already is the pending set.
  const selectableClients = useMemo(
    () => (tab === "active" ? [...clients, ...pendingClients] : clients),
    [tab, clients, pendingClients],
  );
  const selectedClients = useMemo(
    () => selectableClients.filter((c) => selectedSlugs.has(c.slug)),
    [selectableClients, selectedSlugs],
  );

  // §430: Enter while the create is in flight made a second client (and Slack channels). A ref,
  // not isPending, because the mutation's state lags a render behind a fast second keypress.
  const creatingClientRef = useRef(false);
  async function handleCreateClient() {
    if (creatingClientRef.current) return;
    const trimmed = clientName.trim();
    if (!trimmed) { setFormError("Client name is required."); return; }
    if (createExternalChannel && !externalInviteeEmail.trim()) {
      setFormError("Slack Connect requires the external invitee's email.");
      return;
    }
    setFormError(null);
    creatingClientRef.current = true;
    try {
      const result = await createClientMutation.mutateAsync({
        name: trimmed,
        createInternalChannel: createInternalChannel || undefined,
        createExternalChannel: createExternalChannel || undefined,
        externalInviteeEmail: createExternalChannel
          ? externalInviteeEmail.trim() || undefined
          : undefined,
      });
      setClientName("");
      setCreateInternalChannel(true);
      setCreateExternalChannel(false);
      setExternalInviteeEmail("");
      setShowCreate(false);
      router.push(`/app/portal/${result.client.slug}`);
    } catch (mutationError) {
      setFormError((mutationError as Error).message);
    } finally {
      creatingClientRef.current = false;
    }
  }

  return (
    <>
      <div className="space-y-5">

        {/* ── 01 // PORTAL (§394): the actions in the header, a few figures for the whole book,
            then one toolbar row: the views on the left, search and Select on the right. The
            "15 TOTAL" block and the "ACTIVE 15" label under the card only repeated the tab's own
            count, so they're gone. ── */}
        <section className="widget-card">
          <div className="widget-header">
            <span className="widget-header__label">
              <span className="widget-header__label--number">01</span>
              {" // PORTAL"}
            </span>
            {/* Narrower on a phone, where all five have to fit beside the label. */}
            <div className="flex shrink-0 items-center gap-1 sm:gap-2 max-sm:[&>*]:px-2">
              {/* What's late, stuck or waiting on every client (§482): the whole team's, not only managers'. */}
              {isExternal ? null : (
                <Link href="/app/portal/client-work" className="app-button app-button-tertiary app-button-xs" aria-label="Client work" title="What's late, stuck or waiting">
                  <ClipboardDocumentListIcon className="h-3.5 w-3.5" />
                  <span className="hidden xl:inline">Client work</span>
                </Link>
              )}
            {canManageClients ? (
              // Icon-only on a phone, and the three quiet ones until xl: beside the sidebar, five labels don't fit.
              <>
                {/* The portfolio board: a view of the client list, so it lives here (§4a). */}
                <Link
                  href="/app/portal/summary"
                  className="app-button app-button-tertiary app-button-xs"
                  aria-label="Summary board"
                  title="Summary board"
                >
                  <Squares2X2Icon className="h-3.5 w-3.5" />
                  <span className="hidden xl:inline">Summary board</span>
                </Link>
                <Button
                  type="button"
                  variant="tertiary"
                  size="xs"
                  onClick={() => setShowNewLink(true)}
                  aria-label="Onboarding link"
                  title="Send a new client an onboarding link"
                >
                  <LinkIcon className="h-3.5 w-3.5" />
                  <span className="hidden xl:inline">Onboarding link</span>
                </Button>
                {isSuperAdmin ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => setShowAddLead(true)}
                    aria-label="Add lead"
                    title="Add lead"
                  >
                    <UserPlusIcon className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Add lead</span>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="primary"
                  size="xs"
                  onClick={() => setShowCreate(true)}
                  aria-label="Add client"
                  title="Add client"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Add client</span>
                </Button>
              </>
            ) : null}
            </div>
          </div>

          <div className="widget-body--compact">
            <BookFigures clients={activeSplit.active} pending={pendingCount} />

            <div className="mt-4 flex flex-col gap-3 border-t border-[var(--border-2)] pt-3 lg:flex-row lg:items-center">
              {/* The divider sits outside the scroller so the phone's edge fade doesn't fade it too. */}
              <div
                role="tablist"
                aria-label="Clients"
                className="-mx-1 flex min-w-0 items-center gap-0.5 overflow-x-auto px-1 [scrollbar-width:none] max-sm:pr-6 max-sm:[mask-image:linear-gradient(to_right,#000_calc(100%-20px),transparent)]"
              >
                <TabButton active={tab === "active"} onClick={() => setTab("active")} label="Active" count={activeCount} />
                {/* Suggested sits beside Active because it is the same fetch, split by source. */}
                {suggestedCount > 0 || tab === "suggested" ? (
                  <TabButton active={tab === "suggested"} onClick={() => setTab("suggested")} label="Suggested" count={suggestedCount} />
                ) : null}
                {isSuperAdmin ? (
                  <TabButton active={tab === "leads"} onClick={() => setTab("leads")} label="Leads" count={leadsCount} />
                ) : null}
                <TabButton active={tab === "inactive"} onClick={() => setTab("inactive")} label="Inactive" count={inactiveCount} />
                {pendingCount > 0 || tab === "pending" ? (
                  <TabButton
                    active={tab === "pending"}
                    onClick={() => setTab("pending")}
                    label="Pending review"
                    count={pendingCount}
                    highlight={pendingCount > 0}
                  />
                ) : null}
                {/* Onboarding links and the bin are client-management views, hidden from
                    restricted developers; each shows only when there's something in it. */}
                {canManageClients && (openOnboardingCount > 0 || tab === "onboarding") ? (
                  <TabButton active={tab === "onboarding"} onClick={() => setTab("onboarding")} label="Onboarding links" count={openOnboardingCount} />
                ) : null}
                {canManageClients && (deletedCount > 0 || tab === "deleted") ? (
                  <TabButton active={tab === "deleted"} onClick={() => setTab("deleted")} label="Deleted" count={deletedCount} />
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-2 lg:ml-auto">
                <label className="relative min-w-0 flex-1 lg:w-64 lg:flex-none">
                  <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-3)]" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search clients"
                    aria-label="Search clients"
                    className="app-input pl-9"
                    disabled={tab === "onboarding"}
                  />
                </label>
                {canManageClients && tab !== "onboarding" && tab !== "deleted" ? (
                  <Button
                    type="button"
                    variant={selectMode ? "primary" : "secondary"}
                    size="xs"
                    onClick={() => {
                      setSelectMode((m) => !m);
                      setSelectedSlugs(new Set());
                    }}
                  >
                    {selectMode ? `Done${selectedSlugs.size ? ` · ${selectedSlugs.size}` : ""}` : "Select"}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        {/* ── Content per tab (the Select toggle now lives on the section label row) ── */}
        {isPending ? (
          <div className="widget-card">
            <div className="widget-body py-16 text-center">
              <p className="widget-data-label animate-pulse">Loading…</p>
            </div>
          </div>
        ) : error ? (
          <div className="widget-card">
            <div className="widget-body py-16 text-center">
              <p className="text-sm text-rose-700">{(error as Error).message}</p>
            </div>
          </div>
        ) : tab === "onboarding" ? (
          <OnboardingLinksList links={onboardingLinks} />
        ) : tab === "deleted" ? (
          <DeletedClientsList search={search} canPurge={isSuperAdmin} />
        ) : clients.length ? (
          <section className="space-y-3">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {clients.map((client) => (
                <ClientCard
                  key={client.id}
                  client={client}
                  selectable={selectMode}
                  selected={selectedSlugs.has(client.slug)}
                  onToggleSelect={toggleSelect}
                />
              ))}
            </div>
          </section>
        ) : (
          <div className="widget-card">
            <div className="widget-body py-20 text-center">
              <p className="text-sm font-medium text-[var(--text-2)]">
                {tab === "pending"
                  ? "Nothing waiting for review"
                  : tab === "leads"
                    ? "No leads yet"
                    : tab === "suggested"
                      ? "No suggestions right now"
                      : tab === "inactive"
                        ? "No paused clients"
                        : "No clients yet"}
              </p>
              <p className="mt-1 text-sm text-[var(--text-4)]">
                {tab === "pending"
                  ? "Submitted onboardings will show up here for you and Harry to approve."
                  : tab === "leads"
                    ? "Click “Add lead” above to track a prospect or follow-up."
                    : tab === "suggested"
                      ? "Clients Foundry has spotted but you haven’t confirmed yet will appear here."
                      : tab === "inactive"
                        ? "Pause an active client (e.g. between project phases) to park it here."
                        : "Click “Add client” above, or send an onboarding link to a new prospect."}
              </p>
            </div>
          </div>
        )}

        {/* ── Pending review — shown at the bottom of the Active view whenever
            there are submitted onboardings awaiting a move to workflow. ── */}
        {tab === "active" && pendingClients.length > 0 && (
          <section className="space-y-3 pt-1">
            <div className="flex items-center gap-2">
              <span className="widget-data-label">Pending review</span>
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800">
                {pendingClients.length}
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {pendingClients.map((client) => (
                <ClientCard
                  key={client.id}
                  client={client}
                  selectable={selectMode}
                  selected={selectedSlugs.has(client.slug)}
                  onToggleSelect={toggleSelect}
                />
              ))}
            </div>
          </section>
        )}
      </div>

      {/* ── Bulk-action bar (visible while clients are selected) ── */}
      {selectMode && selectedClients.length > 0 && (
        <ClientBatchBar selected={selectedClients} onClear={() => setSelectedSlugs(new Set())} />
      )}

      {/* ── Add lead modal ── */}
      {showAddLead ? <AddLeadModal onClose={() => setShowAddLead(false)} /> : null}

      {/* ── New onboarding link modal ── */}
      {showNewLink ? (
        <NewOnboardingLinkModal onClose={() => setShowNewLink(false)} />
      ) : null}

      {/* ── Create client modal ── */}
      <Modal
        open={showCreate}
        onClose={() => { setShowCreate(false); setFormError(null); }}
        title="Add client"
        panelClassName="w-full max-w-[560px]"
      >
        <div className="space-y-5 p-6">
          <label className="block">
            <span className="app-field-label mb-1.5">Client name</span>
            <input
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void handleCreateClient(); }}
              className="app-input"
              placeholder="Acme Health"
              autoFocus
            />
          </label>
          {/* Slack channel provisioning — best-effort; Slack failures don't block creation. */}
          <div>
            <p className="widget-data-label mb-2">Slack channels (optional)</p>
            <div className="space-y-2.5">
              <label className="flex items-start gap-2.5 text-sm text-[var(--text-1)]">
                <input
                  type="checkbox"
                  checked={createInternalChannel}
                  onChange={(e) => setCreateInternalChannel(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-700)]"
                />
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span>Create internal channel</span>
                  <SlackChannelName name={`${clientName.trim() ? slugifyForPreview(clientName) : "{slug}"}-internal`} />
                </span>
              </label>
              <label className="flex items-start gap-2.5 text-sm text-[var(--text-1)]">
                <input
                  type="checkbox"
                  checked={createExternalChannel}
                  onChange={(e) => setCreateExternalChannel(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-700)]"
                />
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span>Create Slack Connect channel</span>
                  <SlackChannelName name={`${clientName.trim() ? slugifyForPreview(clientName) : "{slug}"}`} />
                </span>
              </label>
              {createExternalChannel ? (
                <label className="block pl-[26px]">
                  <span className="sr-only">Client contact to invite</span>
                  <input
                    value={externalInviteeEmail}
                    onChange={(e) => setExternalInviteeEmail(e.target.value)}
                    className="app-input"
                    placeholder="client-contact@theirdomain.com"
                    type="email"
                  />
                </label>
              ) : null}
            </div>
            <p className="app-field-hint mt-2">
              If Slack fails, the client is still created. Retry from Edit client.
            </p>
          </div>
          {formError ? <p className="text-sm text-[var(--danger-500)]">{formError}</p> : null}
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-2)] px-6 py-4">
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => { setShowCreate(false); setFormError(null); }}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            loading={createClientMutation.isPending}
            onClick={() => void handleCreateClient()}
          >
            Save client
          </Button>
        </div>
      </Modal>
    </>
  );
}

/**
 * A Slack channel name as one unbreakable pill. It wrapped mid-name in the old dialog
 * ("#leisuretech-" / "internal"); now the whole pill moves to the next line instead.
 */
function SlackChannelName({ name }: { name: string }) {
  return (
    <code className="max-w-full truncate whitespace-nowrap rounded-[4px] bg-[var(--surface-1)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--text-3)]" title={`#${name}`}>
      #{name}
    </code>
  );
}

// ---------------------------------------------------------------------------
// NewOnboardingLinkModal — mint a link + copy the URL
// ---------------------------------------------------------------------------
function NewOnboardingLinkModal({ onClose }: { onClose: () => void }) {
  const [label, setLabel] = useState("");
  const [formId, setFormId] = useState("");
  const [link, setLink] = useState<OnboardingLinkRecord | null>(null);
  const [copied, setCopied] = useState(false);
  const createMutation = useCreateOnboardingLink();
  const formsQuery = useOnboardingForms();
  const forms = formsQuery.data?.forms ?? [];
  const defaultFormName = forms.find((f) => f.isDefault)?.name ?? "Standard onboarding";

  const publicLink = usePublicLink();
  const fullUrl = useMemo(() => {
    if (!link) return "";
    if (typeof window === "undefined") return `/onboarding/${link.accessToken}`;
    return publicLink("onboarding", link.accessToken);
  }, [link, publicLink]);

  // §430: a ref guard so Enter during the request can't mint two links, and a catch so a failure
  // isn't an unhandled rejection (the message already shows from createMutation.error).
  const creatingRef = useRef(false);
  const handleCreate = async () => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    try {
      const result = await createMutation.mutateAsync({
        label: label.trim() || undefined,
        formId: formId || undefined,
      });
      setLink(result.link);
    } catch {
      // Shown below the form from createMutation.error.
    } finally {
      creatingRef.current = false;
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard write blocked — user can select the input manually.
    }
  };

  return (
    <Modal open onClose={onClose} title="New onboarding link" panelClassName="w-full max-w-[560px]">
          <div className="p-6">
            {!link ? (
              <>
                <h2 className="text-xl font-semibold tracking-[-0.03em] text-[var(--text-1)]">
                  Mint an onboarding link
                </h2>
                <p className="mt-1 text-sm text-[var(--text-3)]">
                  We&apos;ll generate a private URL you can send to the client. Their answers
                  will appear here under <em>Pending review</em> when they submit.
                </p>
                <div className="mt-5 space-y-4">
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-medium text-[var(--text-2)]">
                      Onboarding form
                    </span>
                    <select
                      value={formId}
                      onChange={(e) => setFormId(e.target.value)}
                      className="app-input"
                    >
                      <option value="">{defaultFormName} (default)</option>
                      {forms
                        .filter((f) => !f.isDefault)
                        .map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                    </select>
                    <span className="app-field-hint mt-1">
                      Edit forms in Settings → Onboarding.
                    </span>
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-medium text-[var(--text-2)]">
                      Label <span className="text-[var(--text-4)]">(optional)</span>
                    </span>
                    <input
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void handleCreate(); }}
                      className="app-input"
                      placeholder="Acme — Tuesday call"
                      autoFocus
                    />
                    <span className="app-field-hint mt-1">
                      Only you see this. Helps you remember which link you sent where.
                    </span>
                  </label>
                  {createMutation.error ? (
                    <p className="text-sm text-rose-700">
                      {(createMutation.error as Error).message}
                    </p>
                  ) : null}
                </div>
                <div className="mt-6 flex justify-end gap-2">
                  <Button type="button" variant="secondary" size="md" onClick={onClose}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    loading={createMutation.isPending}
                    onClick={() => void handleCreate()}
                  >
                    Create link
                  </Button>
                </div>
              </>
            ) : (
              <>
                <h2 className="text-xl font-semibold tracking-[-0.03em] text-[var(--text-1)]">
                  Link ready
                </h2>
                <p className="mt-1 text-sm text-[var(--text-3)]">
                  Send this to the client. They can come back to it any time before you
                  move them to workflow.
                </p>

                {link.label ? (
                  <div className="mt-5">
                    <span className="widget-data-label">Label</span>
                    <p className="mt-1 text-sm font-medium text-[var(--text-1)]">
                      {link.label}
                    </p>
                  </div>
                ) : null}

                <div className="mt-4">
                  <span className="widget-data-label">Onboarding link</span>
                  <div className="mt-1 flex items-center gap-2 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2">
                    <code className="flex-1 truncate font-mono text-[12px] text-[var(--text-2)]">
                      {fullUrl}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="app-button app-button-utility app-button-xs"
                    >
                      <ClipboardDocumentIcon className="h-3.5 w-3.5" />
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>

                <div className="mt-6 flex items-center justify-between gap-2">
                  <a
                    href={fullUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="app-button app-button-tertiary app-button-sm"
                  >
                    <LinkIcon className="h-4 w-4" />
                    Preview
                  </a>
                  <Button type="button" variant="primary" size="md" onClick={onClose}>
                    Done
                  </Button>
                </div>
              </>
            )}
          </div>
    </Modal>
  );
}
