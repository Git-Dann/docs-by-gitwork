"use client";

import Link from "next/link";
import { useState } from "react";
import {
  PlusIcon,
  MagnifyingGlassIcon,
  BookOpenIcon,
  StarIcon as StarOutline,
  ClockIcon,
  ChevronDownIcon,
  ExclamationTriangleIcon,
} from "@heroicons/react/24/outline";
import { StarIcon as StarSolid } from "@heroicons/react/24/solid";
import { useHandbookList, useToggleHandbookFeatured } from "@/hooks/use-handbook";
import { useDebounced } from "@/hooks/use-debounced";
import { usePermissions } from "@/hooks/use-permissions";
import { cn, formatDate } from "@/lib/format";
import { Button, buttonStyles } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useWorkspaceIdentity } from "@/components/brand/workspace-identity-context";
import type { HandbookListItem, HandbookStatus } from "@/server/handbook";
import { hueFor } from "@/components/handbook/cover-hue";
import { Skeleton } from "@/components/ui/motion/skeleton";

type Scope = "all" | "featured" | "drafts" | "archived";

const SCOPE_LABEL: Record<Scope, string> = {
  all: "All articles",
  featured: "Pinned",
  drafts: "Drafts",
  archived: "Archived",
};

const SCOPE_EMPTY: Record<Scope, string> = {
  all: "The handbook is empty",
  featured: "Nothing pinned yet",
  drafts: "No drafts",
  archived: "Nothing archived",
};

function inScope(a: HandbookListItem, scope: Scope): boolean {
  if (scope === "archived") return a.status === "ARCHIVED";
  if (a.status === "ARCHIVED") return false;
  if (scope === "featured") return a.featured;
  if (scope === "drafts") return a.status === "DRAFT";
  return true;
}

/** The sections in a list of articles, A to Z, each with how many it holds. */
export function sectionCounts(articles: HandbookListItem[]): { category: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const a of articles) counts.set(a.category, (counts.get(a.category) ?? 0) + 1);
  return [...counts].map(([category, count]) => ({ category, count })).sort((a, b) => a.category.localeCompare(b.category));
}

// Published is the normal state, so only the other two get a badge.
const STATUS_BADGE: Partial<Record<HandbookStatus, { label: string; tone: string }>> = {
  DRAFT: { label: "Draft", tone: "bg-[var(--warning-50)] text-[var(--text-2)] border-transparent" },
  ARCHIVED: { label: "Archived", tone: "bg-[var(--surface-1)] text-[var(--text-3)] border-[var(--border-2)]" },
};

function RailItem({
  active,
  onClick,
  label,
  count,
  dense,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count?: number;
  dense?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex w-full items-center justify-between gap-2 rounded-[6px] border px-2.5 text-left text-[13px] transition",
        dense ? "py-1.5" : "py-2",
        active
          ? "border-[var(--brand-300)] bg-[var(--surface-brand)] font-medium text-[var(--brand-800)]"
          : "border-transparent text-[var(--text-2)] hover:bg-[var(--surface-1)]",
      )}
    >
      <span className="min-w-0 truncate">{label}</span>
      {count !== undefined ? (
        <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--text-3)]">{count}</span>
      ) : null}
    </button>
  );
}

function ArticleCard({
  article,
  onTogglePin,
}: {
  article: HandbookListItem;
  /** Absent for readers, who see a pinned article's star but can't move it. */
  onTogglePin?: () => void;
}) {
  const hue = hueFor(`${article.category}:${article.title}`);
  const badge = STATUS_BADGE[article.status];
  return (
    <article className="relative overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] transition focus-within:border-[var(--brand-400)] hover:border-[var(--border-1)] hover:shadow-[rgba(0,0,0,0.04)_0px_2px_8px]">
      {/* Generated editorial cover */}
      <div
        className="flex h-32 flex-col px-5 pb-5 pt-4"
        style={{ background: `linear-gradient(135deg, ${hue.from} 0%, ${hue.to} 100%)` }}
      >
        <span
          className="truncate pr-9 font-mono text-[10px] font-semibold uppercase tracking-[0.12em]"
          style={{ color: hue.ink }}
        >
          {article.category}
        </span>
        <h3
          className="mt-auto line-clamp-2 text-[22px] leading-[1.15] tracking-[-0.02em]"
          style={{ fontFamily: "var(--font-display)", color: hue.ink }}
        >
          {/* Stretched over the whole card, so all of it opens the article. */}
          <Link href={`/app/handbook/${article.id}`} className="outline-none after:absolute after:inset-0">
            {article.title}
          </Link>
        </h3>
      </div>
      {onTogglePin ? (
        <button
          type="button"
          onClick={onTogglePin}
          aria-pressed={article.featured}
          aria-label={article.featured ? `Unpin ${article.title}` : `Pin ${article.title} to the top`}
          title={article.featured ? "Unpin" : "Pin to top"}
          className="absolute right-3 top-3 z-10 rounded-[6px] bg-white/60 p-1.5 transition hover:bg-white/90"
          // The cover stays light in dark mode, so the star can't use a class the theme repaints.
          style={{ color: article.featured ? "#B45309" : hue.ink }}
        >
          {article.featured ? <StarSolid className="h-4 w-4" /> : <StarOutline className="h-4 w-4" />}
        </button>
      ) : article.featured ? (
        <span className="absolute right-3 top-3 p-1.5" style={{ color: "#B45309" }} title="Pinned">
          <StarSolid className="h-4 w-4" aria-label="Pinned" />
        </span>
      ) : null}

      <div className="px-5 py-3.5">
        <p className="line-clamp-2 min-h-[2.5rem] text-xs leading-5 text-[var(--text-3)]">
          {article.summary || "No summary yet."}
        </p>
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            {badge ? (
              <span
                className={cn(
                  "inline-flex items-center rounded-[4px] border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.08em]",
                  badge.tone,
                )}
              >
                {badge.label}
              </span>
            ) : null}
            {article.readMinutes ? (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--text-3)]">
                <ClockIcon className="h-3 w-3" />
                {article.readMinutes} min
              </span>
            ) : null}
          </span>
          <span className="widget-timestamp">{formatDate(article.updatedAt)}</span>
        </div>
      </div>
    </article>
  );
}

/** What the content pane says when there are no cards to show. */
function LibraryMessage({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof BookOpenIcon;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <Icon className="mb-4 h-10 w-10 text-[var(--text-4)]" />
      <h3 className="text-2xl leading-none tracking-[-0.02em] text-[var(--text-1)]" style={{ fontFamily: "var(--font-display)" }}>
        {title}
      </h3>
      {children}
    </div>
  );
}

export function HandbookLibrary() {
  const { canManageHandbook } = usePermissions();
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [category, setCategory] = useState<string | null>(null);
  // Mobile: the rail (4 scopes + up to a dozen sections) is collapsed by default so the article
  // grid is reachable without scrolling past the whole nav. Always open on lg+ (see markup).
  const [railOpen, setRailOpen] = useState(false);
  const { companyName } = useWorkspaceIdentity();
  const toast = useToast();

  // Editors load the archive too, so its count is there before they open it. Everything after the
  // search is worked out from this one list, so the counts always agree with the cards.
  const q = useDebounced(search.trim(), 250);
  const { data, isPending, isError, error, refetch, isFetching } = useHandbookList({
    q,
    includeArchived: canManageHandbook,
  });
  const { mutate: toggleFeatured } = useToggleHandbookFeatured();

  const articles = data?.articles ?? [];
  const live = articles.filter((a) => inScope(a, "all"));
  const sections = sectionCounts(live);
  const shown = articles.filter((a) => inScope(a, scope) && (!category || a.category === category));
  const scopes: Scope[] = canManageHandbook ? ["all", "featured", "drafts", "archived"] : ["all", "featured"];

  // Run a selection, then collapse the rail on mobile so results are visible immediately.
  const pick = (nextScope: Scope, nextCategory: string | null) => {
    setScope(nextScope);
    setCategory(nextCategory);
    setRailOpen(false);
  };
  const clear = () => {
    setSearch("");
    pick("all", null);
  };
  const togglePin = (a: HandbookListItem) =>
    toggleFeatured(
      { id: a.id, featured: !a.featured },
      { onError: (err) => toast.error(a.featured ? "Couldn't unpin it" : "Couldn't pin it", err.message) },
    );

  return (
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header__label">
          <span className="widget-header__label--number">01</span>
          {" // HANDBOOK"}
        </span>
        <span className="widget-header__status">
          {live.length} {live.length === 1 ? "ARTICLE" : "ARTICLES"} · {sections.length}{" "}
          {sections.length === 1 ? "SECTION" : "SECTIONS"}
        </span>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border-2)] px-4 py-3">
        <div className="relative min-w-[200px] flex-1">
          <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search the handbook…"
            aria-label="Search the handbook"
            className="app-input"
            style={{ paddingLeft: 36 }}
          />
        </div>
        {canManageHandbook ? (
          <Link href="/app/handbook/new" className={buttonStyles({ variant: "primary", size: "sm" })}>
            <PlusIcon className="h-4 w-4" />
            New article
          </Link>
        ) : null}
      </div>

      {/* Two-pane body: rail + content */}
      <div className="grid lg:grid-cols-[212px_1fr]">
        {/* Rail */}
        <aside className="border-b border-[var(--border-2)] p-3 lg:border-b-0 lg:border-r">
          {/* Mobile disclosure toggle — collapses the long filter list so content shows first */}
          <button
            type="button"
            onClick={() => setRailOpen((o) => !o)}
            aria-expanded={railOpen}
            className="flex w-full items-center justify-between gap-2 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2 text-[13px] font-medium text-[var(--text-1)] lg:hidden"
          >
            <span className="min-w-0 truncate">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">Browse · </span>
              {category ?? SCOPE_LABEL[scope]}
            </span>
            <ChevronDownIcon className={cn("h-4 w-4 shrink-0 text-[var(--text-3)] transition", railOpen && "rotate-180")} />
          </button>

          {/* Filter list — collapsed on mobile unless toggled; always shown on lg+ */}
          <div className={cn("space-y-4 lg:mt-0 lg:block", railOpen ? "mt-3 block" : "hidden")}>
            <div className="space-y-1">
              {scopes.map((id) => (
                <RailItem
                  key={id}
                  label={SCOPE_LABEL[id]}
                  count={articles.filter((a) => inScope(a, id)).length}
                  active={scope === id && !category}
                  onClick={() => pick(id, null)}
                />
              ))}
            </div>

            {sections.length > 0 && (
              <div>
                <p className="px-2.5 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-3)]">
                  Sections
                </p>
                <div className="space-y-0.5">
                  {sections.map((c) => (
                    <RailItem
                      key={c.category}
                      dense
                      label={c.category}
                      count={c.count}
                      active={category === c.category}
                      onClick={() => pick("all", category === c.category ? null : c.category)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Content */}
        <div className="p-4">
          {isPending ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-52 rounded-[10px] border border-[var(--border-2)]" />
              ))}
            </div>
          ) : isError ? (
            <LibraryMessage icon={ExclamationTriangleIcon} title="The handbook didn't load">
              <p className="mt-2 max-w-sm text-sm text-[var(--text-3)]">{error.message}</p>
              <Button type="button" variant="secondary" size="sm" className="mt-4" loading={isFetching} onClick={() => refetch()}>
                Try again
              </Button>
            </LibraryMessage>
          ) : shown.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((a) => (
                <ArticleCard key={a.id} article={a} onTogglePin={canManageHandbook ? () => togglePin(a) : undefined} />
              ))}
            </div>
          ) : q || category ? (
            <LibraryMessage icon={MagnifyingGlassIcon} title="Nothing matches">
              <p className="mt-2 max-w-sm text-sm text-[var(--text-3)]">
                Nothing{q ? ` for “${q}”` : ""} in {category ?? SCOPE_LABEL[scope].toLowerCase()}.
              </p>
              <Button type="button" variant="secondary" size="sm" className="mt-4" onClick={clear}>
                Show all articles
              </Button>
            </LibraryMessage>
          ) : (
            <LibraryMessage icon={BookOpenIcon} title={SCOPE_EMPTY[scope]}>
              {scope === "all" && canManageHandbook ? (
                <>
                  <p className="mt-3 max-w-md text-sm text-[var(--text-3)]">
                    How {companyName} works, written down in one place everyone can search. Write the first article.
                  </p>
                  <Link href="/app/handbook/new" className={cn("mt-5", buttonStyles({ variant: "primary", size: "md" }))}>
                    <PlusIcon className="h-4 w-4" />
                    New article
                  </Link>
                </>
              ) : null}
            </LibraryMessage>
          )}
        </div>
      </div>
    </section>
  );
}
