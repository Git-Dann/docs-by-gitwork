"use client";

/**
 * The Portal client page's Projects card (CLAUDE.md §150): each piece of work for the client with
 * its dates, how far the work has got and, for people who may see money, its budget against what
 * has been spent. It sets the height of its row on the client page (Integrations beside it fills
 * that height, §129.1), and that height is bounded: one compact line per project, five a page.
 */

import { useState } from "react";
import { PlusIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { PROJECT_STATUS_LABELS, percentText, type ProjectStatus } from "@/lib/project-budget";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { Pager } from "@/components/ui/pager";
import { useClientProjects } from "@/hooks/use-projects";
import { ProjectDetailDialog, ProjectFormDialog, VERDICT_DOT, VERDICT_TONE, projectDates } from "@/components/projects/project-dialogs";
import type { ProjectDTO } from "@/types/projects";

const MONO = { fontFamily: "var(--font-mono)" } as const;
/** Five compact rows a page: what bounds this card's height. The shared Pager takes the rest. */
const PROJECTS_PAGE_SIZE = 5;

const STATUS_TONE: Record<ProjectStatus, string> = {
  PLANNED: "text-[var(--text-3)]",
  ACTIVE: "text-[var(--brand-700)]",
  ON_HOLD: "text-[var(--warning-text)]",
  DONE: "text-[var(--success-text)]",
};

function Bar({ share, tone = "brand", label }: { share: number | null; tone?: "brand" | "muted" | "danger"; label: string }) {
  const pct = share == null ? 0 : Math.min(1, Math.max(0, share)) * 100;
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)]" role="img" aria-label={`${label}: ${percentText(share)}`}>
      <span
        className={cn(
          "block h-full rounded-full",
          tone === "brand" ? "bg-[var(--brand-500)]" : tone === "danger" ? "bg-[var(--danger-500)]" : "bg-[var(--text-4)]",
        )}
        style={{ width: `${pct}%` }}
      />
    </span>
  );
}

/** One line: label, bar, percent. Keeps a project to a single compact row (§193.1). */
function MiniMeter({ label, share, tone }: { label: string; share: number | null; tone?: "brand" | "muted" | "danger" }) {
  return (
    <div className="grid grid-cols-[42px_minmax(0,1fr)_32px] items-center gap-1.5">
      <span className="text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={MONO}>
        {label}
      </span>
      <Bar share={share} tone={tone} label={label} />
      <span className="text-right text-[11px] tabular-nums text-[var(--text-3)]">{percentText(share)}</span>
    </div>
  );
}

/** Everything the compact row leaves out, for the hover title; the dialog has the rest. */
function rowDetail(p: ProjectDTO): string {
  const m = p.money;
  const parts = [
    projectDates(p),
    ...(m ? [m.verdict.text] : []),
    p.progress.tasks ? `Work done ${p.progress.done}/${p.progress.tasks}` : "No tasks yet",
    `Time gone ${percentText(p.timeShare)}`,
  ];
  if (m) {
    parts.push(
      `${m.spent == null ? "Spend unknown" : formatMoney(m.spent, m.currency)} of ${m.budget == null ? "no budget" : formatMoney(m.budget, m.currency)}`,
    );
  }
  return parts.join(" · ");
}

/**
 * A project on one compact line: name and status on the left, two thin meters on the right, at
 * every width (a narrow card shows the budget verdict as its dot alone, so the line still fits). A
 * fixed row height is what keeps the card (and the Integrations card beside it) to a bounded
 * height: five rows a page, never more. The full picture is one click away in the dialog.
 */
function ProjectRow({ p, onOpen }: { p: ProjectDTO; onOpen: () => void }) {
  const m = p.money;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        title={rowDetail(p)}
        className="grid w-full grid-cols-[minmax(0,1fr)_minmax(104px,160px)] items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[var(--surface-1)] @md:gap-4"
        data-project-row
      >
        <div className="min-w-0">
          <p className="truncate text-[14px] font-medium text-[var(--text-1)]">{p.name}</p>
          <p className="mt-0.5 flex min-w-0 items-center gap-x-2 overflow-hidden whitespace-nowrap text-[11px] text-[var(--text-4)]">
            {/* The budget verdict's dot leads the line so a narrow card can never clip it; its words
                follow the dates when there is room, and are always in the row's title. */}
            {m ? <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", VERDICT_DOT[m.verdict.tone])} title={m.verdict.text} aria-hidden /> : null}
            <span className={cn("shrink-0 uppercase tracking-[0.08em]", STATUS_TONE[p.status])} style={MONO}>
              {PROJECT_STATUS_LABELS[p.status]}
            </span>
            <span className="truncate">{projectDates(p)}</span>
            {m ? <span className={cn("hidden shrink-0 font-medium @md:inline", VERDICT_TONE[m.verdict.tone])}>{m.verdict.text}</span> : null}
          </p>
        </div>
        <div className="grid min-w-0 gap-1.5">
          <MiniMeter label="Work" share={p.progress.share} />
          {m ? (
            <MiniMeter label="Budget" share={m.burned} tone={m.burned != null && m.burned > 1 ? "danger" : "brand"} />
          ) : (
            <MiniMeter label="Time" share={p.timeShare} tone="muted" />
          )}
        </div>
      </button>
    </li>
  );
}

export function ClientProjectsCard({
  number,
  slug,
  clientId,
  canManage,
}: {
  number: string;
  slug: string;
  clientId: string;
  canManage: boolean;
}) {
  const q = useClientProjects(slug);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const projects = q.data?.projects ?? [];
  const [page, setPage] = useState(0);
  // A list that shrank (a project archived) never leaves us on a page past its end.
  const current = Math.min(page, Math.max(0, Math.ceil(projects.length / PROJECTS_PAGE_SIZE) - 1));

  return (
    <section className="widget-card @container flex h-full flex-col" data-projects-card aria-label="Projects">
      <div className="widget-header">
        <span className="widget-header__label">
          {/* No number inside Edit client (§394), where it isn't one of the page's cards. */}
          {number ? (
            <>
              <span className="widget-header__label--number">{number}</span>
              {" // PROJECTS"}
            </>
          ) : (
            "PROJECTS"
          )}
        </span>
        {canManage ? (
          <button type="button" onClick={() => setCreating(true)} className="app-button app-button-secondary app-button-xs">
            <PlusIcon className="h-3.5 w-3.5" />
            New project
          </button>
        ) : null}
      </div>

      {q.isPending ? (
        <div className="space-y-2 p-4">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : q.isError ? (
        <p className="px-4 py-5 text-sm text-[var(--text-3)]">
          Couldn&apos;t load the projects just now.{" "}
          <button type="button" onClick={() => void q.refetch()} className="app-button app-button-hyperlink">
            Try again
          </button>
        </p>
      ) : projects.length === 0 ? (
        <p className="px-4 py-5 text-sm text-[var(--text-3)]">
          No projects yet. A project ties a piece of work together: the proposal it came from, its dates, its releases and tasks
          {q.data?.canSeeMoney ? ", and its budget against what's been spent." : "."}
        </p>
      ) : (
        <>
          <ul className="flex-1 divide-y divide-[var(--border-1)]">
            {projects.slice(current * PROJECTS_PAGE_SIZE, (current + 1) * PROJECTS_PAGE_SIZE).map((p) => (
              <ProjectRow key={p.id} p={p} onOpen={() => setOpenId(p.id)} />
            ))}
          </ul>
          {projects.length > PROJECTS_PAGE_SIZE ? (
            <div className="mt-auto border-t border-[var(--border-1)] px-4 py-1.5">
              <Pager page={current} pageSize={PROJECTS_PAGE_SIZE} total={projects.length} onPage={setPage} label="Project pages" />
            </div>
          ) : null}
        </>
      )}

      {q.data?.canSeeMoney && projects.length > 0 ? (
        <p className="border-t border-[var(--border-1)] px-4 py-2.5 text-[11px] text-[var(--text-4)]">
          Spend is what the developers on this client cost at rate-card rates over each project&apos;s dates up to today. Not invoices.
        </p>
      ) : null}

      {creating ? (
        <ProjectFormDialog slug={slug} clientId={clientId} project={null} onClose={() => setCreating(false)} onSaved={(id) => setOpenId(id)} />
      ) : null}
      {openId ? <ProjectDetailDialog slug={slug} clientId={clientId} projectId={openId} canManage={canManage} onClose={() => setOpenId(null)} /> : null}
    </section>
  );
}
