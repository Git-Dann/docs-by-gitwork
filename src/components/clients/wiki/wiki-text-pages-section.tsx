"use client";

/**
 * Pages (§180): free-text pages in a client's wiki — FAQs, sources of truth, descriptions — written
 * in a WYSIWYG editor (wiki-text-page-editor.tsx) and read the way every wiki page is read
 * (`WikiMarkdown`).
 *
 * One component for both audiences, like the Board:
 *   - "client": their wiki link. Add, edit and delete pages (deleting is soft; Gitwork can put a
 *     page back). Team-only pages never reach them.
 *   - "team":   the internal wiki. The same, plus marking a page team-only and restoring a
 *     deleted one.
 *
 * Two people on one page: a save carries the version it started from, and the server refuses it
 * (409) if someone saved in between, so nobody's words are silently overwritten.
 *
 * Links (§399): the open page goes in the address (`?page=`), each page has "Copy link", and each
 * heading (an FAQ question too) has a small link of its own (`?at=`). All of them give the
 * `/wiki/<client>?section=pages&page=…&at=…` link that opens here for the team and the client
 * alike (src/lib/wiki-forward.ts). A link to a heading scrolls to it, opening a question it names.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUturnLeftIcon, DocumentTextIcon, LockClosedIcon, PencilSquareIcon, PlusIcon, QuestionMarkCircleIcon, TrashIcon, ChevronDownIcon } from "@heroicons/react/24/outline";
import { useQueryClient } from "@tanstack/react-query";
import { cn, formatRelative } from "@/lib/format";
import { apiFetch } from "@/lib/api";
import { WikiMarkdown } from "@/lib/wiki-markdown";
import { useToast } from "@/components/ui/toast";
import { WikiPageActions } from "./wiki-page-header";
import { WikiTextPageEditor } from "./wiki-text-page-editor";
import { FAQ_TEMPLATE } from "@/lib/wiki-pages/faq-template";
import { plainQuestion, splitQuestions } from "@/lib/wiki-pages/faq-accordion";
import { anchorElementId, anchorsInOrder } from "@/lib/wiki-pages/anchors";
import { wikiHeadingTexts } from "@/lib/wiki-markdown";
import { wikiPageLink } from "@/lib/wiki-forward";
import { useCopyWikiLink, WikiCopyLinkButton, WikiHeadingLink } from "./wiki-copy-link";
import type { WikiTextPage, WikiTextPagesSection } from "@/types/wiki-text-pages";

export type TextPagesTarget = { mode: "public"; token: string } | { mode: "internal"; slug: string };

function baseUrl(target: TextPagesTarget): string {
  return target.mode === "public"
    ? `/api/wiki/${encodeURIComponent(target.token)}/text-pages`
    : `/api/clients/${encodeURIComponent(target.slug)}/wiki/text-pages`;
}

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

type PageDraft = { pageId: string; title: string; content: string; teamOnly: boolean; baseUpdatedAt: string };
/** Writing not yet saved, by wiki, for as long as the tab is open. */
const unsavedDrafts = new Map<string, PageDraft>();

type Deleted = { id: string; title: string; deletedAt: string; deletedByName: string | null };

export function WikiTextPagesSection({
  section,
  target,
  audience,
  linkSlug,
  initialPageId = null,
  initialAnchor = null,
  onPagesChange,
}: {
  section: WikiTextPagesSection;
  target: TextPagesTarget;
  audience: "client" | "team";
  /** The client's slug, for "Copy link" (§399). */
  linkSlug: string;
  /** A shared link's page (`?page=`) and heading on it (`?at=`). */
  initialPageId?: string | null;
  initialAnchor?: string | null;
  /** The client's page keeps the list, so an edit is still there on coming back to Pages. */
  onPagesChange?: (pages: WikiTextPage[]) => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const copyLink = useCopyWikiLink();
  const [pages, setPages] = useState<WikiTextPage[]>(section.pages);
  useEffect(() => setPages(section.pages), [section.pages]);
  useEffect(() => onPagesChange?.(pages), [pages, onPagesChange]);
  // Going to another section mid-edit doesn't lose the writing: it's kept until the page is saved
  // or cancelled, and coming back to Pages opens on it.
  const draftKey = `${target.mode}:${linkSlug}`;
  const [resumed] = useState(() => {
    const kept = unsavedDrafts.get(draftKey) ?? null;
    return kept && section.pages.some((p) => p.id === kept.pageId) ? kept : null;
  });
  const keepDraft = useCallback(
    (draft: PageDraft | null) => {
      if (draft) unsavedDrafts.set(draftKey, draft);
      else unsavedDrafts.delete(draftKey);
    },
    [draftKey],
  );
  const [openId, setOpenId] = useState<string | null>(
    resumed ? resumed.pageId : initialPageId && section.pages.some((p) => p.id === initialPageId) ? initialPageId : section.pages[0]?.id ?? null,
  );
  const open = pages.find((p) => p.id === openId) ?? pages[0] ?? null;
  // The heading a shared link named, until someone opens another page.
  const [anchor, setAnchor] = useState<string | null>(initialPageId && openId === initialPageId ? initialAnchor : null);
  // Where the link landed, scrolled to once. Copying a heading's link later changes `anchor` (the
  // address follows it) but never scrolls the page out from under the reader.
  const [landing] = useState(anchor);

  // The open page (and the heading, while it stands) go in the address, so a link copied from the
  // browser opens here too. Only while Pages is the page on show: this component is.
  useEffect(() => {
    if (!open) return;
    const url = new URL(window.location.href);
    url.searchParams.set("page", open.id);
    if (anchor) url.searchParams.set("at", anchor);
    else url.searchParams.delete("at");
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url.href);
  }, [open, anchor]);

  const choosePage = (id: string) => {
    setOpenId(id);
    setAnchor(null);
  };
  const linkTo = (page: WikiTextPage, at?: string) => wikiPageLink(window.location.origin, linkSlug, page.id, at);
  const linkNote = (page: WikiTextPage) =>
    page.teamOnly
      ? "A team-only page: only the Gitwork team can open it."
      : audience === "team"
        ? "It opens here for the Gitwork team and for the client's signed-in users."
        : "It opens here for anyone who can sign in to this wiki.";
  const [editing, setEditing] = useState(Boolean(resumed));
  const stopEditing = () => {
    keepDraft(null);
    setEditing(false);
  };
  const [busy, setBusy] = useState(false);

  // The team's wiki is a cached query: mark it stale so the dashboard and sidebar catch up, and
  // fetch it on leaving, or coming back here would show the page as it was before the edit.
  const changed = useRef(false);
  const internalSlug = target.mode === "internal" ? target.slug : null;
  useEffect(
    () => () => {
      if (internalSlug && changed.current) void queryClient.invalidateQueries({ queryKey: ["client-wiki", internalSlug], exact: true });
    },
    [internalSlug, queryClient],
  );
  const touched = () => {
    changed.current = true;
    if (target.mode === "internal") void queryClient.invalidateQueries({ queryKey: ["client-wiki", target.slug], exact: true, refetchType: "none" });
  };
  const place = (page: WikiTextPage) => setPages((prev) => (prev.some((p) => p.id === page.id) ? prev.map((p) => (p.id === page.id ? page : p)) : [...prev, page]));

  async function addPage(start: { title: string; content: string } = { title: "Untitled page", content: "" }) {
    if (editing && unsavedDrafts.has(draftKey) && !window.confirm("Leave without saving your changes?")) return;
    setBusy(true);
    try {
      const { page } = await apiFetch<{ page: WikiTextPage }>(baseUrl(target), send("POST", start));
      place(page);
      choosePage(page.id);
      setEditing(true);
      touched();
    } catch (err) {
      toast.error("Couldn't add the page", err instanceof Error ? err.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function removePage(page: WikiTextPage) {
    if (!window.confirm(`Delete “${page.title}”?${audience === "client" ? " Gitwork can put it back if you need it." : ""}`)) return;
    setBusy(true);
    try {
      await apiFetch(`${baseUrl(target)}/${encodeURIComponent(page.id)}`, send("DELETE"));
      setPages((prev) => prev.filter((p) => p.id !== page.id));
      setOpenId(null);
      stopEditing();
      touched();
      toast.success("Page deleted", audience === "client" ? "Gitwork has been told, and can put it back." : "It's in Deleted pages below.");
    } catch (err) {
      toast.error("Couldn't delete the page", err instanceof Error ? err.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-text-pages>
      <WikiPageActions>
        <button
          type="button"
          className="app-button app-button-secondary app-button-sm inline-flex items-center gap-1.5"
          onClick={() => void addPage(FAQ_TEMPLATE)}
          disabled={busy}
          title="A page laid out as questions and answers, with an example to write over"
          data-text-pages-add-faq
        >
          <QuestionMarkCircleIcon className="h-4 w-4" />
          New FAQ
        </button>
        <button
          type="button"
          className="app-button app-button-primary app-button-sm inline-flex items-center gap-1.5"
          onClick={() => void addPage()}
          disabled={busy}
          data-text-pages-add
        >
          <PlusIcon className="h-4 w-4" />
          New page
        </button>
      </WikiPageActions>

      {pages.length === 0 ? (
        <div className="widget-card flex flex-col items-center gap-2 px-6 py-12 text-center">
          <DocumentTextIcon className="h-8 w-8 text-[var(--text-4)]" />
          <p className="text-[14px] font-semibold text-[var(--text-1)]">No pages yet</p>
          <p className="max-w-sm text-[13px] text-[var(--text-3)]">
            Write anything that doesn&rsquo;t fit elsewhere: FAQs, sources of truth, how things work, who to ask.
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => void addPage()} disabled={busy}>
              Write the first page
            </button>
            <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => void addPage(FAQ_TEMPLATE)} disabled={busy}>
              Start an FAQ
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
          {/* Page list: a column on a wide screen, a picker on a phone. */}
          <nav aria-label="Pages" className="hidden md:block">
            <ul className="space-y-0.5">
              {pages.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (editing && p.id !== open?.id && !window.confirm("Leave without saving your changes?")) return;
                      choosePage(p.id);
                      stopEditing();
                    }}
                    aria-current={p.id === open?.id ? "page" : undefined}
                    className={cn(
                      "flex w-full items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-left text-[13px]",
                      p.id === open?.id ? "bg-[var(--surface-1)] font-semibold text-[var(--text-1)]" : "text-[var(--text-2)] hover:bg-[var(--surface-1)]",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{p.title}</span>
                    {p.teamOnly ? <LockClosedIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" aria-label="Team only" /> : null}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <select
            className="app-select h-9 w-full text-[16px] md:hidden"
            aria-label="Page"
            value={open?.id ?? ""}
            onChange={(e) => {
              if (editing && !window.confirm("Leave without saving your changes?")) return;
              choosePage(e.target.value);
              stopEditing();
            }}
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
                {p.teamOnly ? " (team only)" : ""}
              </option>
            ))}
          </select>

          {open ? (
            editing ? (
              <PageEditor
                key={open.id}
                page={open}
                target={target}
                audience={audience}
                resume={unsavedDrafts.get(draftKey)}
                onDraft={keepDraft}
                onSaved={(page) => {
                  place(page);
                  stopEditing();
                  touched();
                  toast.success("Page saved", page.title);
                }}
                onCancel={() => stopEditing()}
                onDelete={() => void removePage(open)}
              />
            ) : (
              <article className="widget-card min-w-0 px-5 py-4" data-text-page={open.id}>
                <header className="mb-2 flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="break-words text-[20px] font-bold text-[var(--text-1)]">{open.title}</h2>
                    <p className="mt-0.5 text-[12px] text-[var(--text-4)]">
                      {open.teamOnly ? (
                        <span className="mr-2 inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-2)] px-1.5 py-px text-[11px] text-[var(--text-3)]">
                          <LockClosedIcon className="h-3 w-3" />
                          Team only
                        </span>
                      ) : null}
                      Updated {formatRelative(open.updatedAt)}
                      {open.updatedByName ? ` by ${open.updatedByName}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <WikiCopyLinkButton url={() => linkTo(open)} note={linkNote(open)} title="Copy a link that opens on this page" />
                    <button type="button" className="app-button app-button-secondary app-button-sm inline-flex items-center gap-1.5" onClick={() => setEditing(true)} data-text-page-edit>
                      <PencilSquareIcon className="h-4 w-4" />
                      Edit
                    </button>
                  </div>
                </header>
                {open.content.trim() ? (
                  <PageBody
                    key={open.id}
                    content={open.content}
                    target={open.id === initialPageId ? landing : null}
                    onCopyHeading={(at) => {
                      setAnchor(at);
                      void copyLink(linkTo(open, at), linkNote(open));
                    }}
                  />
                ) : (
                  <p className="py-6 text-[13px] italic text-[var(--text-4)]">This page is empty. Choose Edit to write it.</p>
                )}
              </article>
            )
          ) : null}
        </div>
      )}

      {audience === "team" && target.mode === "internal" ? (
        <DeletedPages slug={target.slug} onRestored={(page) => { place(page); choosePage(page.id); touched(); }} />
      ) : null}
    </div>
  );
}

function PageEditor({
  page,
  target,
  audience,
  resume,
  onDraft,
  onSaved,
  onCancel,
  onDelete,
}: {
  page: WikiTextPage;
  target: TextPagesTarget;
  audience: "client" | "team";
  /** Unsaved writing from before they went to another section. */
  resume: PageDraft | undefined;
  /** The unsaved writing as it changes; null once there's none. */
  onDraft: (draft: PageDraft | null) => void;
  onSaved: (page: WikiTextPage) => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  // Read once, on opening: after that the draft is this editor's own.
  const [start] = useState(() => (resume?.pageId === page.id ? resume : null));
  const [title, setTitle] = useState(start?.title ?? page.title);
  const [content, setContent] = useState(start?.content ?? page.content);
  const [teamOnly, setTeamOnly] = useState(start?.teamOnly ?? page.teamOnly);
  // The version the writing started from, so a teammate's save in between is still noticed.
  const [base] = useState(start?.baseUpdatedAt ?? page.updatedAt);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = title !== page.title || content !== page.content || teamOnly !== page.teamOnly;

  useEffect(() => {
    onDraft(dirty ? { pageId: page.id, title, content, teamOnly, baseUpdatedAt: base } : null);
  }, [dirty, page.id, title, content, teamOnly, base, onDraft]);

  // Don't lose an unsaved page to a closed tab.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save() {
    if (!title.trim()) return setError("Give the page a title.");
    setError(null);
    setSaving(true);
    try {
      const body = {
        title: title.trim(),
        content,
        baseUpdatedAt: base,
        ...(audience === "team" && teamOnly !== page.teamOnly ? { teamOnly } : {}),
      };
      const { page: saved } = await apiFetch<{ page: WikiTextPage }>(`${baseUrl(target)}/${encodeURIComponent(page.id)}`, send("PATCH", body));
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the page.");
    } finally {
      setSaving(false);
    }
  }

  const saveKeys = useMemo(
    () => (e: React.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [title, content, teamOnly],
  );

  return (
    <div className="min-w-0 space-y-3" onKeyDown={saveKeys} data-text-page-editing={page.id}>
      <input
        className="app-input h-10 w-full px-3 text-[16px] font-semibold sm:text-[18px]"
        value={title}
        maxLength={120}
        aria-label="Page title"
        placeholder="Page title"
        onChange={(e) => setTitle(e.target.value)}
      />
      <WikiTextPageEditor value={start?.content ?? page.content} onChange={setContent} ariaLabel={`${title || "Page"} content`} />
      {error ? <p className="text-[13px] text-red-700">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="app-button app-button-tertiary app-button-sm inline-flex items-center gap-1.5 text-red-700" onClick={onDelete} disabled={saving}>
          <TrashIcon className="h-4 w-4" />
          Delete page
        </button>
        {audience === "team" ? (
          <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-2)]" title="Only Gitwork sees a team-only page. The client's wiki never carries it.">
            <input type="checkbox" checked={teamOnly} onChange={(e) => setTeamOnly(e.target.checked)} data-text-page-team-only />
            Team only
          </label>
        ) : null}
        <span className="ml-auto" />
        <button
          type="button"
          className="app-button app-button-secondary app-button-sm"
          onClick={() => {
            if (dirty && !window.confirm("Discard your changes?")) return;
            onCancel();
          }}
          disabled={saving}
        >
          Cancel
        </button>
        <button type="button" className="app-button app-button-primary app-button-sm" onClick={() => void save()} disabled={saving || !dirty} data-text-page-save>
          {saving ? "Saving…" : "Save page"}
        </button>
      </div>
    </div>
  );
}

/** The team's list of deleted pages, read when opened, each with Restore. */
function DeletedPages({ slug, onRestored }: { slug: string; onRestored: (page: WikiTextPage) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<Deleted[] | null>(null);
  const load = async () => {
    try {
      const res = await apiFetch<{ deleted: Deleted[] }>(`/api/clients/${encodeURIComponent(slug)}/wiki/text-pages`);
      setRows(res.deleted);
    } catch (err) {
      toast.error("Couldn't load deleted pages", err instanceof Error ? err.message : "Please try again.");
    }
  };
  return (
    <details className="text-[12px] text-[var(--text-3)]" onToggle={(e) => (e.currentTarget.open && rows === null ? void load() : undefined)}>
      <summary className="cursor-pointer select-none">Deleted pages</summary>
      {rows === null ? (
        <p className="mt-2 text-[var(--text-4)]">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="mt-2 text-[var(--text-4)]">Nothing deleted.</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[var(--text-2)]">{r.title}</span>
              <span className="shrink-0 text-[var(--text-4)]">
                {formatRelative(r.deletedAt)}
                {r.deletedByName ? ` by ${r.deletedByName}` : ""}
              </span>
              <button
                type="button"
                className="app-button app-button-tertiary app-button-sm inline-flex h-7 items-center gap-1 px-2"
                onClick={async () => {
                  try {
                    const { page } = await apiFetch<{ page: WikiTextPage }>(
                      `/api/clients/${encodeURIComponent(slug)}/wiki/text-pages/${encodeURIComponent(r.id)}/restore`,
                      send("POST"),
                    );
                    setRows((prev) => (prev ?? []).filter((x) => x.id !== r.id));
                    onRestored(page);
                    toast.success("Page restored", page.title);
                  } catch (err) {
                    toast.error("Couldn't restore the page", err instanceof Error ? err.message : "Please try again.");
                  }
                }}
              >
                <ArrowUturnLeftIcon className="h-3.5 w-3.5" />
                Restore
              </button>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

/**
 * A page as it reads (§184): Markdown as usual, except that a question heading (an H2 or H3
 * ending in "?") folds open to show its answer. Closed by default, so an FAQ reads as a list of
 * questions; each row is a native <details>, so it works with the keyboard and without script.
 */
function PageBody({
  content,
  target,
  onCopyHeading,
}: {
  content: string;
  /** The heading a shared link named: scrolled to, and opened if it is a question. */
  target: string | null;
  onCopyHeading: (anchor: string) => void;
}) {
  const chunks = useMemo(() => splitQuestions(content), [content]);
  // Every heading's anchor, in reading order across the whole page (§399): a text chunk's H1–H3s,
  // then a question block's questions, so two headings with the same words never share one.
  const anchors = useMemo(() => {
    const texts = chunks.flatMap((c) => (c.kind === "text" ? wikiHeadingTexts(c.markdown) : c.items.map((it) => it.question)));
    const all = anchorsInOrder(texts);
    let n = 0;
    return chunks.map((c) => {
      const count = c.kind === "text" ? wikiHeadingTexts(c.markdown).length : c.items.length;
      const ids = all.slice(n, n + count);
      n += count;
      return ids;
    });
  }, [chunks]);

  // Arriving on a heading: scroll to it once, opening its question, and mark it for a moment.
  const root = useRef<HTMLDivElement>(null);
  const landed = useRef<string | null>(null);
  useEffect(() => {
    if (!target || landed.current === target) return;
    const el = root.current?.querySelector<HTMLElement>(`#${CSS.escape(anchorElementId(target))}`);
    if (!el) return;
    landed.current = target;
    const fold = el.closest("details");
    if (fold) fold.open = true;
    el.scrollIntoView({ block: "start", behavior: "smooth" });
    el.setAttribute("data-wiki-landed", "");
    const t = window.setTimeout(() => el.removeAttribute("data-wiki-landed"), 2400);
    return () => window.clearTimeout(t);
  }, [target]);

  return (
    <div ref={root} className="min-w-0 space-y-4 break-words">
      {chunks.map((chunk, i) =>
        chunk.kind === "text" ? (
          <WikiMarkdown
            key={i}
            content={chunk.markdown}
            className="min-w-0 break-words"
            anchors={{
              ids: anchors[i],
              elementId: anchorElementId,
              link: (id, text) => <WikiHeadingLink label={plainQuestion(text)} onCopy={() => onCopyHeading(id)} />,
            }}
          />
        ) : (
          <div key={i} className="divide-y divide-[var(--border-1)] border-y border-[var(--border-1)]" data-text-page-faq>
            {chunk.items.map((item, j) => (
              <details key={j} className="group">
                <summary
                  id={anchors[i][j] ? anchorElementId(anchors[i][j]) : undefined}
                  className="group/h flex scroll-mt-24 cursor-pointer list-none items-start gap-3 py-3 text-[15px] font-semibold text-[var(--text-1)] hover:text-[var(--accent)] [&::-webkit-details-marker]:hidden"
                >
                  <span className="min-w-0 flex-1">
                    {plainQuestion(item.question)}
                    {anchors[i][j] ? (
                      <WikiHeadingLink label={plainQuestion(item.question)} onCopy={() => onCopyHeading(anchors[i][j])} />
                    ) : null}
                  </span>
                  <ChevronDownIcon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-3)] transition-transform group-open:rotate-180" />
                </summary>
                <div className="pb-4 pr-7">
                  {item.answer ? (
                    <WikiMarkdown content={item.answer} className="min-w-0 break-words" />
                  ) : (
                    <p className="text-[13px] italic text-[var(--text-4)]">No answer yet.</p>
                  )}
                </div>
              </details>
            ))}
          </div>
        ),
      )}
    </div>
  );
}
