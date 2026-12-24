"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { EyeIcon, PencilSquareIcon, ViewColumnsIcon } from "@heroicons/react/24/outline";
import {
  useCreateHandbookArticle,
  useUpdateHandbookArticle,
  type HandbookInput,
} from "@/hooks/use-handbook";
import Link from "next/link";
import { Button, buttonStyles } from "@/components/ui/button";
import { cn } from "@/lib/format";
import { usePermissions } from "@/hooks/use-permissions";
import { ArticleMarkdown } from "@/components/handbook/article-markdown";
import { ArticleHero } from "@/components/handbook/article-hero";
import { ConfirmDialog } from "@/components/settings/documents/confirm-dialog";
import { useLeaveGuard } from "@/components/settings/documents/use-leave-guard";
import { HANDBOOK_CATEGORY_SUGGESTIONS, HANDBOOK_LIMITS, estimateReadMinutes } from "@/lib/handbook";
import type { HandbookRecord, HandbookStatus } from "@/server/handbook";

type Mode = "write" | "split" | "preview";

// What saving does, for each status.
const STATUSES: { id: HandbookStatus; label: string; hint: string }[] = [
  { id: "DRAFT", label: "Draft", hint: "Only Admins see a draft." },
  { id: "PUBLISHED", label: "Published", hint: "Everyone in the business can read it once you save." },
  { id: "ARCHIVED", label: "Archived", hint: "Out of the handbook. Admins can still find it under Archived." },
];

const labelClass = "block font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-3)]";

const PLACEHOLDER = [
  "Open with a strong one- or two-sentence lede — it gets a drop cap.",
  "",
  "## A section",
  "",
  "Write in Markdown. Use blocks for structure:",
  "",
  "::: check EVERY CHANGE INCLUDES",
  "- Happy-path testing",
  "- Edge cases handled",
  ":::",
  "",
  "> [!TIP]",
  "> One thing that really matters.",
].join("\n");

function csvToArray(value: string): string[] {
  return value
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

export function HandbookForm({
  article,
  onSaved,
  onCancel,
}: {
  article?: HandbookRecord;
  onSaved?: (id: string) => void;
  /** Where Cancel goes when the form is open in place of the article. */
  onCancel?: () => void;
}) {
  const router = useRouter();
  const { canManageHandbook } = usePermissions();
  const create = useCreateHandbookArticle();
  const update = useUpdateHandbookArticle(article?.id ?? "");
  const isEdit = Boolean(article);

  const [title, setTitle] = useState(article?.title ?? "");
  const [summary, setSummary] = useState(article?.summary ?? "");
  const [category, setCategory] = useState(article?.category ?? "");
  const [tags, setTags] = useState((article?.tags ?? []).join(", "));
  const [keywords, setKeywords] = useState((article?.keywords ?? []).join(", "));
  const [status, setStatus] = useState<HandbookStatus>(article?.status ?? "PUBLISHED");
  const [content, setContent] = useState(article?.content ?? "");
  const [mode, setMode] = useState<Mode>("split");
  const [error, setError] = useState<string | null>(null);

  const [leaving, setLeaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const saving = create.isPending || update.isPending;

  const fields = JSON.stringify([title, summary, category, tags, keywords, status, content]);
  const [opened] = useState(fields);
  const dirty = fields !== opened && !saved;
  useLeaveGuard(dirty);

  function leave() {
    if (onCancel) onCancel();
    else router.push("/app/handbook");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError("A title is required.");
      return;
    }
    const payload: HandbookInput = {
      title: title.trim(),
      summary: summary.trim() || null,
      category: category.trim() || null,
      content,
      tags: csvToArray(tags),
      keywords: csvToArray(keywords),
      status,
    };
    try {
      const result = isEdit ? await update.mutateAsync(payload) : await create.mutateAsync(payload);
      setSaved(true);
      if (onSaved) onSaved(result.id);
      else router.push(`/app/handbook/${result.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save the article.");
    }
  }

  const modes: { id: Mode; label: string; icon: typeof EyeIcon; lgOnly?: boolean }[] = [
    { id: "write", label: "Write", icon: PencilSquareIcon },
    { id: "split", label: "Split", icon: ViewColumnsIcon, lgOnly: true },
    { id: "preview", label: "Preview", icon: EyeIcon },
  ];

  // Writing the Handbook is for Admins. The middleware and the API both enforce it; this just
  // avoids showing an editor that would fail to save.
  if (!canManageHandbook) {
    return (
      <div className="mx-auto max-w-xl">
        <section className="widget-card">
          <div className="widget-header">
            <span className="widget-header__label">
              <span className="widget-header__label--number">01</span>
              {" // READ-ONLY"}
            </span>
          </div>
          <div className="px-6 py-10 text-center">
            <h2 className="text-xl font-semibold text-[var(--text-1)]">The Handbook is read-only for your role</h2>
            <p className="mx-auto mt-2 max-w-sm text-sm text-[var(--text-3)]">
              Only Admins can create or edit articles. You can read everything that&apos;s published.
            </p>
            <Link href="/app/handbook" className={cn("mt-5 inline-flex", buttonStyles({ variant: "secondary", size: "md" }))}>
              Back to the Handbook
            </Link>
          </div>
        </section>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-6xl space-y-5">
      {/* 01 // ARTICLE DETAILS */}
      <section className="widget-card">
        <div className="widget-header">
          <span className="widget-header__label">
            <span className="widget-header__label--number">01</span>
            {isEdit ? " // EDIT ARTICLE" : " // NEW ARTICLE"}
          </span>
          <span className="widget-header__status">{STATUSES.find((o) => o.id === status)?.label.toUpperCase()}</span>
        </div>
        <div className="space-y-5 px-5 py-5">
          <div>
            <label className={labelClass} htmlFor="hb-title">Title</label>
            <input
              id="hb-title"
              className={"app-input mt-1.5"}
              value={title}
              maxLength={HANDBOOK_LIMITS.title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Our release process"
              autoFocus={!isEdit}
            />
          </div>
          <div>
            <label className={labelClass} htmlFor="hb-summary">Summary</label>
            <input
              id="hb-summary"
              className={"app-input mt-1.5"}
              value={summary}
              maxLength={HANDBOOK_LIMITS.summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="One line shown on the card and under the title."
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className={labelClass} htmlFor="hb-category">Section</label>
              <input
                id="hb-category"
                list="hb-category-options"
                className={"app-input mt-1.5"}
                value={category}
                maxLength={HANDBOOK_LIMITS.category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Release & Deploys"
              />
              <datalist id="hb-category-options">
                {HANDBOOK_CATEGORY_SUGGESTIONS.map((c) => <option key={c} value={c} />)}
              </datalist>
            </div>
            <div>
              <label className={labelClass} htmlFor="hb-status">Status</label>
              <select
                id="hb-status"
                className="app-select mt-1.5 w-full text-sm"
                value={status}
                onChange={(e) => setStatus(e.target.value as HandbookStatus)}
              >
                {STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass} htmlFor="hb-tags">Tags</label>
              <input
                id="hb-tags"
                className={"app-input mt-1.5"}
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="git, ci, deploys"
              />
            </div>
          </div>
          <div>
            <label className={labelClass} htmlFor="hb-keywords">
              Hidden search tags
              <span className="ml-1 font-sans font-normal normal-case tracking-normal text-[var(--text-3)]">optional</span>
            </label>
            <input
              id="hb-keywords"
              className={"app-input mt-1.5"}
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder="shipping, release, rollback, pipeline"
            />
            <p className="mt-1 text-[11px] text-[var(--text-3)]">
              Extra words people might search for. Terms related to the title, section and tags are already covered.
            </p>
          </div>
        </div>
      </section>

      {/* 02 // CONTENT — editor with a real Write / Split / Preview toggle */}
      <section className="widget-card">
        <div className="widget-header">
          <span className="widget-header__label">
            <span className="widget-header__label--number">02</span>
            {" // CONTENT"}
          </span>
          <div className="flex items-center gap-1 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5">
            {modes.map((m) => {
              const Icon = m.icon;
              const active = mode === m.id;
              // Split needs two columns. Below lg it shows the editor alone, so Write is lit.
              const activeBelowLg = active || (mode === "split" && m.id === "write");
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  aria-pressed={active}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-1 text-[11px] font-medium transition",
                    m.lgOnly && "hidden lg:inline-flex",
                    active
                      ? "bg-[var(--surface-0)] text-[var(--text-1)] shadow-[var(--shadow-xs)]"
                      : "text-[var(--text-3)] hover:text-[var(--text-1)]",
                    activeBelowLg && !active && "max-lg:bg-[var(--surface-0)] max-lg:text-[var(--text-1)] max-lg:shadow-[var(--shadow-xs)]",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Formatting hint */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border-2)] bg-[var(--surface-1)] px-5 py-2 font-mono text-[10px] text-[var(--text-3)]">
          <span className="font-semibold uppercase tracking-[0.1em] text-[var(--text-3)]">Blocks</span>
          {["::: steps", "::: check", "::: avoid", "::: grid", "::: pills", "::: stats", "> [!TIP]", "| table |", "```code```"].map((t) => (
            <code key={t} className="rounded bg-[var(--surface-2)] px-1.5 py-0.5 text-[var(--text-3)]">{t}</code>
          ))}
        </div>

        {/* Panes — fixed height, each fills + scrolls internally (no clipping) */}
        <div className={cn("grid h-[62vh] min-h-[460px]", mode === "split" && "lg:grid-cols-2")}>
          {mode !== "preview" && (
            <div className={cn("h-full min-h-0", mode === "split" && "border-[var(--border-2)] lg:border-r")}>
              <textarea
                aria-label="Article content, in Markdown"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={PLACEHOLDER}
                spellCheck={false}
                className="h-full w-full resize-none bg-[var(--surface-0)] px-5 py-4 font-mono text-[13px] leading-6 text-[var(--text-1)] outline-none placeholder:text-[var(--text-4)]"
              />
            </div>
          )}
          {mode !== "write" && (
            <div className={cn("handbook-reader h-full min-h-0 overflow-y-auto", mode === "split" && "hidden lg:block")} style={{ background: "var(--hb-cream)" }}>
              {title.trim() || summary.trim() ? (
                <ArticleHero title={title} summary={summary} category={category.trim()} readMinutes={estimateReadMinutes(content)} status={status} />
              ) : null}
              <div className="px-6 py-8 sm:px-8">
                <div className="mx-auto max-w-3xl">
                  <ArticleMarkdown content={content} />
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {error && (
        <p role="alert" className="rounded-[6px] border border-[var(--danger-200)] bg-[var(--danger-50)] px-3 py-2 text-sm text-[var(--danger-700)]">
          {error}
        </p>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] px-4 py-3">
        <p className="text-xs text-[var(--text-3)]">{STATUSES.find((o) => o.id === status)?.hint}</p>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => (dirty ? setLeaving(true) : leave())}
          >
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="md" loading={saving}>
            {isEdit ? "Save changes" : "Create article"}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={leaving}
        title={isEdit ? "Discard your changes?" : "Discard this article?"}
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onClose={() => setLeaving(false)}
        onConfirm={leave}
      >
        {isEdit ? "The article stays as it was before you started editing." : "Nothing you've written here has been saved."}
      </ConfirmDialog>
    </form>
  );
}
