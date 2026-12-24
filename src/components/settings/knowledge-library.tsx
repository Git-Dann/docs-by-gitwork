"use client";

/**
 * Dispatch → Library (§245): the files Dispatch reads, uploaded by Super Admins.
 * Dan, 9 Dec 2026, from a Figma reference: "a UI similar to this, where we can upload information
 * to be used". Drop files in; each is read (scans and pictures by Claude) and split into passages
 * Dispatch can search and quote; the table shows each file's state, who it's read for and how
 * often Dispatch has used it.
 *
 * Redesigned 10 Dec 2026 (§288), Dan: "this library will need some love too… not nice visually and
 * i am scared to upload anything because i think the ui will look bad". So:
 *  - an empty library opens on the drop zone beside what's worth adding, not a bare dashed box;
 *  - who a file is read for is two cards that say what each means, not a toggle and a paragraph;
 *  - with files: four figures, then the table, its rare actions in one ⋯ menu per row;
 *  - every dialog is padded (they weren't: `Modal` leaves the body to its caller);
 *  - how it works is three steps, not a list of sentences.
 *
 * Links as sources of truth (§303), Dan: "allow me to add resources, not only files, but URLS
 * sources of truth I want it to reference". "Add a link" beside the upload: Foundry fetches the
 * page, reads it like a file and fetches it again weekly. Any entry can be tied to one client, and
 * given a weight (Pin · Normal · Lower · Exclude), from Afterdesk's "Source priority" design.
 *
 * Groups and several links at once (§305), Dan: "can we make sure we can group these things too…
 * and do multi upload for URLs… also the modal needs to close after I have added a link". Any
 * entry can go in a named group; the table shows each group under its own heading, folded or open.
 * "Add links" takes one link per line, and closes itself once every link went in.
 */

import { useMemo, useState, type ComponentType, type ReactNode, type SVGProps } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  ArrowUpTrayIcon,
  BookOpenIcon,
  CheckIcon,
  ChatBubbleBottomCenterTextIcon,
  CurrencyPoundIcon,
  DocumentMagnifyingGlassIcon,
  EllipsisHorizontalIcon,
  EyeIcon,
  FolderIcon,
  ChevronDownIcon,
  GlobeAltIcon,
  LinkIcon,
  LockClosedIcon,
  MagnifyingGlassIcon,
  ScaleIcon,
  ScissorsIcon,
  TrashIcon,
  UserGroupIcon,
  WrenchScrewdriverIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { AnimatedFileUpload, uploadWithProgress, type UploadFileItem } from "@/components/ui/easyui/animated-file-upload";
import { SettingsCard } from "@/components/settings/settings-card";
import { Button } from "@/components/ui/button";
import { buttonStyles } from "@/components/ui/button-styles";
import { Modal } from "@/components/ui/modal";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { useToast } from "@/components/ui/toast";
import { LoadingState } from "@/components/ui/motion/loading-state";
import { apiFetch } from "@/lib/api";
import { useClientList } from "@/hooks/use-proposals";
import { cn, formatRelative } from "@/lib/format";
import {
  ACCEPT_ATTR,
  ACCEPTED_HINT,
  KIND_LABEL,
  LIBRARY_MAX_BYTES,
  PRIORITY_LABEL,
  PRIORITY_MEANS,
  PRIORITY_ORDER,
  STATUS_LABEL,
  formatBytes,
  type LibraryAudience,
  type LibraryKind,
  type LibraryPriority,
  type LibraryStatus,
} from "@/lib/dispatch/library";
import { linkName } from "@/lib/dispatch/web-page";
import type { LibraryList, LibraryRow } from "@/server/dispatch/library";

export const LIBRARY_KEY = ["dispatch-library"];
const MONO = { fontFamily: "var(--font-mono)" } as const;
const JSON_HEADERS = { "Content-Type": "application/json" };
type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const STATUS_DOT: Record<LibraryStatus, string> = {
  ready: "widget-status-dot--success",
  processing: "widget-status-dot--info",
  review: "widget-status-dot--warning",
  failed: "widget-status-dot--danger",
};

/** Who Dispatch reads a file for: the same two words, icon and line everywhere on this page. */
const AUDIENCE: Record<LibraryAudience, { label: string; icon: Icon; means: string }> = {
  admins: { label: "Admins only", icon: LockClosedIcon, means: "Admins and Super Admins, and never in a Slack channel." },
  everyone: { label: "Everyone", icon: UserGroupIcon, means: "Anyone at Gitwork who can use Dispatch, anywhere it answers." },
};
const AUDIENCE_ORDER: LibraryAudience[] = ["admins", "everyone"];

/** What a status filter can be: one status, or both of the ones that need a person. */
type StatusFilter = LibraryStatus | "all" | "attention";
const needsLook = (s: LibraryStatus) => s === "review" || s === "failed";

type MatchMode = "version" | "both" | "ask";
type Conflict = { file: File; existing: { id: string; title: string; version: number } };

function StatusText({ status, detail }: { status: LibraryStatus; detail?: string | null }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-2)]" title={detail ?? undefined}>
      <span aria-hidden className={cn("widget-status-dot", STATUS_DOT[status])} />
      {STATUS_LABEL[status]}
    </span>
  );
}

/** A file's type as a small page with its extension on it. */
function KindTile({ kind }: { kind: LibraryKind }) {
  const ext = kind === "slides" ? "PPT" : kind === "excel" ? "XLS" : kind === "word" ? "DOC" : kind === "image" ? "IMG" : kind === "text" ? "TXT" : kind === "web" ? "WEB" : kind.toUpperCase();
  return (
    <span
      aria-hidden
      className="relative inline-flex h-9 w-8 shrink-0 items-end justify-center rounded-[5px] border border-[var(--border-1)] bg-[var(--surface-0)] pb-1 text-[8.5px] font-semibold tracking-[0.04em] text-[var(--brand-700)]"
      style={MONO}
    >
      <span className="absolute right-[-1px] top-[-1px] h-2.5 w-2.5 rounded-bl-[3px] border-b border-l border-[var(--border-1)] bg-[var(--surface-1)]" />
      {ext}
    </span>
  );
}

/** Beside a title: only a weight that isn't Normal says anything. */
function WeightTag({ priority }: { priority: LibraryPriority | undefined }) {
  if (!priority || priority === "normal") return null;
  return (
    <span
      title={PRIORITY_MEANS[priority]}
      className={cn(
        "shrink-0 rounded-[4px] px-1 text-[10px] font-medium uppercase tracking-[0.04em]",
        priority === "pin" ? "bg-[var(--surface-brand)] text-[var(--brand-700)]" : priority === "exclude" ? "bg-[var(--danger-50)] text-[var(--danger-700)]" : "bg-[var(--surface-1)] text-[var(--text-3)]",
      )}
      style={MONO}
    >
      {PRIORITY_LABEL[priority]}
    </span>
  );
}

const PRIORITY_SHORT: Record<LibraryPriority, string> = { pin: "first", normal: "by match", lower: "fallback", exclude: "never" };

/** Pin · Normal · Lower · Exclude, as one small segmented control (§303). In the preview dialog only. */
export function WeightControl({
  value,
  onChange,
  disabled,
  label,
}: {
  value: LibraryPriority;
  onChange: (p: LibraryPriority) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-[7px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5">
      {PRIORITY_ORDER.map((p) => {
        const on = value === p;
        return (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            title={PRIORITY_MEANS[p]}
            onClick={() => !on && onChange(p)}
            className={cn(
              "rounded-[5px] px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-50",
              on
                ? p === "exclude"
                  ? "bg-[var(--surface-0)] text-[var(--danger-700)] shadow-sm"
                  : p === "pin"
                    ? "bg-[var(--surface-0)] text-[var(--brand-700)] shadow-sm"
                    : "bg-[var(--surface-0)] text-[var(--text-1)] shadow-sm"
                : "text-[var(--text-4)] hover:text-[var(--text-2)]",
            )}
          >
            {PRIORITY_LABEL[p]}
          </button>
        );
      })}
    </div>
  );
}

/** The clients a source can be tied to, as a plain select. "Every client" unties it. */
export function ClientSelect({ value, onChange, className, disabled }: { value: string | null; onChange: (id: string | null) => void; className?: string; disabled?: boolean }) {
  const q = useClientList();
  const clients = useMemo(() => [...(q.data?.clients ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [q.data]);
  return (
    <select aria-label="Client" value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value || null)} className={cn("app-select-compact", className)}>
      <option value="">Every client (company-wide)</option>
      {clients.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

function AudienceTag({ audience }: { audience: LibraryAudience }) {
  const a = AUDIENCE[audience];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-[var(--text-2)]" title={a.means}>
      <a.icon aria-hidden className="h-3.5 w-3.5 text-[var(--text-4)]" />
      {a.label}
    </span>
  );
}

export function KnowledgeLibrary() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: LIBRARY_KEY, queryFn: () => apiFetch<LibraryList>("/api/dispatch/library"), staleTime: 30_000 });
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<LibraryKind | "all">("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [audience, setAudience] = useState<LibraryAudience | "all">("all");
  // Groups (§305): "all", "none" (not in a group) or a group's name.
  const [group, setGroup] = useState<string>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [grouping, setGrouping] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [uploadOpen, setUploadOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }), queryClient.invalidateQueries({ queryKey: ["dispatch-knowledge"] })]);
  const files = useMemo(() => q.data?.files ?? [], [q.data]);
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return files.filter(
      (f) =>
        (kind === "all" || f.kind === kind) &&
        (status === "all" || (status === "attention" ? needsLook(f.status) : f.status === status)) &&
        (audience === "all" || f.audience === audience) &&
        (group === "all" || (group === "none" ? !f.group : f.group === group)) &&
        words.every((w) => `${f.title} ${f.fileName}`.toLowerCase().includes(w)),
    );
  }, [files, search, kind, status, audience, group]);
  const groups = useMemo(() => [...new Set(files.flatMap((f) => (f.group ? [f.group] : [])))].sort((a, b) => a.localeCompare(b)), [files]);
  // With groups and no group picked, the table is split under a heading per group, ungrouped last.
  const sections = useMemo(() => {
    if (!groups.length || group !== "all") return [{ key: "", name: null as string | null, rows: shown }];
    const by = new Map<string, LibraryRow[]>();
    for (const f of shown) by.set(f.group ?? "", [...(by.get(f.group ?? "") ?? []), f]);
    return [...groups, ""].filter((g) => by.has(g)).map((g) => ({ key: g, name: g || "Not in a group", rows: by.get(g) ?? [] }));
  }, [shown, groups, group]);
  const kinds = useMemo(() => [...new Set(files.map((f) => f.kind))], [files]);
  const filtered = search || kind !== "all" || status !== "all" || audience !== "all" || group !== "all";
  const allShownSelected = shown.length > 0 && shown.every((f) => selected.has(f.id));
  const clearFilters = () => {
    setSearch("");
    setKind("all");
    setStatus("all");
    setAudience("all");
    setGroup("all");
  };

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function run(label: string, fn: () => Promise<unknown>, done: string) {
    setBusy(label);
    try {
      await fn();
      await refresh();
      toast.success(done);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  }

  const reread = (ids: string[]) =>
    run("reread", async () => {
      for (const id of ids) await apiFetch(`/api/dispatch/library/${id}/reread`, { method: "POST" });
    }, ids.length === 1 ? "Read again" : `${ids.length} files read again`);

  const setPriorityFor = (id: string, p: LibraryPriority) =>
    run("priority", () => apiFetch(`/api/dispatch/library/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ priority: p }) }), `${PRIORITY_LABEL[p]}: ${PRIORITY_MEANS[p]}`);

  const setAudienceFor = (ids: string[], a: LibraryAudience) =>
    run("audience", async () => {
      for (const id of ids) await apiFetch(`/api/dispatch/library/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ audience: a }) });
    }, a === "everyone" ? "Dispatch reads it for everyone at Gitwork" : "Dispatch reads it for Admins only");

  const setGroupFor = (ids: string[], g: string | null) =>
    run("group", async () => {
      for (const id of ids) await apiFetch(`/api/dispatch/library/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ group: g }) });
    }, g ? `Moved to ${g}` : "Taken out of its group");

  async function remove(ids: string[]) {
    await run("delete", () => apiFetch("/api/dispatch/library", { method: "DELETE", headers: JSON_HEADERS, body: JSON.stringify({ ids }) }), ids.length === 1 ? "Deleted" : `${ids.length} files deleted`);
    setSelected((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
    setConfirmDelete(null);
    if (previewId && ids.includes(previewId)) setPreviewId(null);
  }

  if (q.isLoading) return <LoadingState label="Opening the library…" variant="block" />;
  if (q.error || !q.data) {
    return (
      <SettingsCard title="Library">
        <p className="text-sm text-[var(--text-3)]">{q.error instanceof Error ? q.error.message : "The library didn't load."}</p>
      </SettingsCard>
    );
  }
  const { totals } = q.data;
  const attention = totals.review + totals.failed;
  const empty = files.length === 0;

  return (
    <div className="space-y-6">
      <SettingsCard
        title="Library"
        description="Files and web pages Dispatch can read and quote when someone asks: policies, contracts, price lists, manuals, a client's API docs and specs."
        right={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setLinkOpen(true)}>
              <LinkIcon aria-hidden className="h-4 w-4" />
              Add links
            </Button>
            {empty ? null : (
              <Button type="button" variant="primary" size="sm" onClick={() => setUploadOpen(true)}>
                <ArrowUpTrayIcon aria-hidden className="h-4 w-4" />
                Upload files
              </Button>
            )}
          </div>
        }
      >
        {empty ? (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
            <UploadBox onDone={refresh} hasFiles={false} />
            <WorthAdding />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--border-2)] sm:grid-cols-4">
              <Figure label="Files" value={totals.files} />
              <Figure label="Passages" value={totals.passages} hint="About a page each. Dispatch searches these." />
              <Figure
                label="Ready"
                value={totals.ready}
                tone="success"
                pressed={status === "ready"}
                onClick={() => setStatus(status === "ready" ? "all" : "ready")}
              />
              <Figure
                label="Needs a look"
                value={attention}
                tone={attention ? "warning" : undefined}
                pressed={status === "attention"}
                onClick={attention ? () => setStatus(status === "attention" ? "all" : "attention") : undefined}
              />
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <label className="relative min-w-[180px] flex-1">
                <span className="sr-only">Search the library by name</span>
                <MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name" className="app-input-compact w-full pl-8" />
              </label>
              <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as LibraryKind | "all")} className="app-select-compact w-auto">
                <option value="all">Any type</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </select>
              <select aria-label="Who Dispatch reads it for" value={audience} onChange={(e) => setAudience(e.target.value as LibraryAudience | "all")} className="app-select-compact w-auto">
                <option value="all">Read for anyone</option>
                {AUDIENCE_ORDER.map((a) => (
                  <option key={a} value={a}>
                    {AUDIENCE[a].label}
                  </option>
                ))}
              </select>
              {groups.length ? (
                <select aria-label="Group" value={group} onChange={(e) => setGroup(e.target.value)} className="app-select-compact w-auto">
                  <option value="all">Any group</option>
                  {groups.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                  <option value="none">Not in a group</option>
                </select>
              ) : null}
              {filtered ? (
                <button type="button" className="px-1 text-xs font-medium text-[var(--brand-700)] hover:underline" onClick={clearFilters}>
                  Clear
                </button>
              ) : null}
            </div>

            {selected.size ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[10px] border border-[var(--brand-300)] bg-[var(--surface-brand)] px-3 py-2">
                <span className="mr-1 text-sm font-medium tabular-nums text-[var(--brand-800)]">{selected.size} selected</span>
                <Button type="button" variant="secondary" size="xs" disabled={!!busy} onClick={() => void reread([...selected])}>
                  <ArrowPathIcon aria-hidden className="h-3.5 w-3.5" />
                  Read again
                </Button>
                {AUDIENCE_ORDER.map((a) => {
                  const A = AUDIENCE[a];
                  return (
                    <Button key={a} type="button" variant="secondary" size="xs" disabled={!!busy} onClick={() => void setAudienceFor([...selected], a)}>
                      <A.icon aria-hidden className="h-3.5 w-3.5" />
                      {a === "admins" ? "Admins only" : "For everyone"}
                    </Button>
                  );
                })}
                <Button type="button" variant="secondary" size="xs" disabled={!!busy} onClick={() => setGrouping([...selected])}>
                  <FolderIcon aria-hidden className="h-3.5 w-3.5" />
                  Group
                </Button>
                <Button type="button" variant="danger" size="xs" disabled={!!busy} onClick={() => setConfirmDelete([...selected])}>
                  <TrashIcon aria-hidden className="h-3.5 w-3.5" />
                  Delete
                </Button>
                <button type="button" aria-label="Clear the selection" className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--brand-800)] hover:bg-[var(--surface-0)]" onClick={() => setSelected(new Set())}>
                  <XMarkIcon className="h-4 w-4" aria-hidden />
                </button>
              </div>
            ) : null}

            <div className="app-table-shell mt-3 overflow-x-auto">
              <table className="app-table min-w-[760px]">
                <thead>
                  <tr>
                    <th className="w-[40px]">
                      <input
                        type="checkbox"
                        aria-label="Select every file shown"
                        checked={allShownSelected}
                        onChange={() => setSelected(allShownSelected ? new Set() : new Set(shown.map((f) => f.id)))}
                      />
                    </th>
                    <th className="text-left">Name</th>
                    <th className="w-[130px] text-left">Read for</th>
                    <th className="w-[72px] text-right">Used</th>
                    <th className="w-[110px] text-left">Updated</th>
                    <th className="w-[140px] text-left">Status</th>
                    <th className="w-[52px]">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sections.map((sec) => (
                    <GroupRows
                      key={sec.key}
                      name={sec.name}
                      count={sec.rows.length}
                      open={!collapsed.has(sec.key)}
                      onToggle={() =>
                        setCollapsed((prev) => {
                          const next = new Set(prev);
                          if (next.has(sec.key)) next.delete(sec.key);
                          else next.add(sec.key);
                          return next;
                        })
                      }
                    >
                  {sec.rows.map((f) => (
                    <tr key={f.id} className={selected.has(f.id) ? "bg-[var(--surface-brand-soft)]" : undefined}>
                      <td>
                        <input type="checkbox" aria-label={`Select ${f.title}`} checked={selected.has(f.id)} onChange={() => toggle(f.id)} />
                      </td>
                      <td>
                        <button type="button" onClick={() => setPreviewId(f.id)} className="group flex min-w-0 max-w-full items-center gap-3 text-left">
                          <KindTile kind={f.kind} />
                          <span className="min-w-0">
                            <span className="flex min-w-0 items-baseline gap-1.5">
                              <span className="truncate text-sm font-medium text-[var(--text-1)] group-hover:text-[var(--brand-700)]" title={f.title}>
                                {f.title}
                              </span>
                              {f.version > 1 ? (
                                <span className="shrink-0 text-[10.5px] text-[var(--text-4)]" style={MONO}>
                                  v{f.version}
                                </span>
                              ) : null}
                              <WeightTag priority={f.priority} />
                            </span>
                            <span className="block truncate text-xs text-[var(--text-4)]" title={f.sourceUrl ?? f.fileName}>
                              {f.sourceUrl ? (
                                <>
                                  <GlobeAltIcon aria-hidden className="-mt-px mr-1 inline h-3.5 w-3.5" />
                                  {linkName(f.sourceUrl)}
                                  {f.fetchedAt ? ` · fetched ${formatRelative(f.fetchedAt)}` : ""}
                                </>
                              ) : (
                                `${f.fileName} · ${formatBytes(f.sizeBytes)}`
                              )}
                              {f.client ? <span className="text-[var(--text-3)]"> · for {f.client.name}</span> : null}
                            </span>
                            {needsLook(f.status) && f.statusDetail ? (
                              <span
                                className={cn("mt-0.5 block max-w-[440px] truncate text-xs", f.status === "failed" ? "text-[var(--danger-700)]" : "text-[var(--warning-text)]")}
                                title={f.statusDetail}
                              >
                                {f.statusDetail}
                              </span>
                            ) : null}
                          </span>
                        </button>
                      </td>
                      <td>
                        <AudienceTag audience={f.audience} />
                      </td>

                      <td className="text-right tabular-nums text-sm text-[var(--text-2)]" style={MONO} title={f.lastCitedAt ? `Last used ${formatRelative(f.lastCitedAt)}` : "Not used yet"}>
                        {f.citedCount ? `${f.citedCount}×` : "—"}
                      </td>
                      <td className="text-xs text-[var(--text-3)]">{formatRelative(f.updatedAt)}</td>
                      <td>
                        <StatusText status={f.status} detail={f.statusDetail} />
                      </td>
                      <td className="text-right">
                        <RowMenu
                          file={f}
                          disabled={!!busy}
                          onPreview={() => setPreviewId(f.id)}
                          onReread={() => void reread([f.id])}
                          onAudience={(a) => void setAudienceFor([f.id], a)}
                          onPriority={(p) => void setPriorityFor(f.id, p)}
                          onGroup={() => setGrouping([f.id])}
                          onDelete={() => setConfirmDelete([f.id])}
                        />
                      </td>
                    </tr>
                  ))}
                    </GroupRows>
                  ))}
                  {!shown.length ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-sm text-[var(--text-3)]">
                        No file matches.{" "}
                        <button type="button" className="font-medium text-[var(--brand-700)] hover:underline" onClick={clearFilters}>
                          Clear the filters
                        </button>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-[var(--text-4)]">
              Showing {shown.length} of {files.length}. &ldquo;Used&rdquo; counts the times Dispatch has quoted or read a file.
            </p>
          </>
        )}
      </SettingsCard>

      <SettingsCard title="How Dispatch uses them">
        <ol className="grid gap-3 sm:grid-cols-3">
          <Step n={1} icon={ArrowUpTrayIcon} title="You add a file or a link">
            Choose who it&rsquo;s read for, and tie it to a client if it&rsquo;s theirs. A link is fetched again every week, so it stays the source of truth.
          </Step>
          <Step n={2} icon={ScissorsIcon} title="It's read once">
            Split into passages of about a page. Scans and pictures are read by AI, on your own Anthropic, OpenAI or Gemini key.
          </Step>
          <Step n={3} icon={ChatBubbleBottomCenterTextIcon} title="Dispatch quotes it">
            When someone asks about a policy, a price, a contract or a manual, it searches the passages and names the file.
          </Step>
        </ol>
      </SettingsCard>

      <UploadDialog open={uploadOpen} onClose={() => setUploadOpen(false)} onDone={refresh} />
      <LinkDialog open={linkOpen} onClose={() => setLinkOpen(false)} onDone={refresh} groups={groups} />
      <GroupDialog
        ids={grouping}
        current={grouping?.length === 1 ? (files.find((f) => f.id === grouping[0])?.group ?? null) : null}
        groups={groups}
        busy={busy === "group"}
        onClose={() => setGrouping(null)}
        onSave={async (g) => {
          if (!grouping) return;
          await setGroupFor(grouping, g);
          setGrouping(null);
          setSelected(new Set());
        }}
      />
      {previewId ? (
        <PreviewDialog
          id={previewId}
          onClose={() => setPreviewId(null)}
          onReread={() => void reread([previewId])}
          onDelete={() => setConfirmDelete([previewId])}
          onRenamed={refresh}
          busy={!!busy}
        />
      ) : null}
      <Modal open={!!confirmDelete} onClose={() => setConfirmDelete(null)} title={confirmDelete?.length === 1 ? "Delete this file?" : `Delete ${confirmDelete?.length ?? 0} files?`}>
        <div className="p-5">
          <p className="text-sm text-[var(--text-2)]">
            Dispatch stops reading {confirmDelete?.length === 1 ? "it" : "them"} straight away, and the upload is gone for good. Download a copy first if you might need it.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setConfirmDelete(null)}>
              Keep
            </Button>
            <Button type="button" variant="danger" loading={busy === "delete"} onClick={() => confirmDelete && void remove(confirmDelete)}>
              Delete
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/** One figure in the frame along the top: a mono number over a small label; a filter when clickable. */
function Figure({
  label,
  value,
  hint,
  tone,
  pressed,
  onClick,
}: {
  label: string;
  value: number;
  hint?: string;
  tone?: "success" | "warning";
  pressed?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className={cn("block text-[22px] font-medium leading-none tabular-nums", tone === "warning" ? "text-[var(--warning-text)]" : tone === "success" ? "text-[var(--success-text)]" : "text-[var(--text-1)]")} style={MONO}>
        {value.toLocaleString("en-GB")}
      </span>
      <span className="mt-1.5 block text-xs text-[var(--text-3)]">{label}</span>
    </>
  );
  const cls = "block px-4 py-3 text-left";
  if (!onClick) {
    return (
      <div className={cn(cls, "bg-[var(--surface-0)]")} title={hint}>
        {body}
      </div>
    );
  }
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick} title={pressed ? "Show every file" : `Show only: ${label.toLowerCase()}`} className={cn(cls, "transition-colors", pressed ? "bg-[var(--surface-brand-soft)]" : "bg-[var(--surface-0)] hover:bg-[var(--surface-1)]")}>
      {body}
    </button>
  );
}

function Step({ n, icon: StepIcon, title, children }: { n: number; icon: Icon; title: string; children: ReactNode }) {
  return (
    <li className="rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-4">
      <div className="flex items-center justify-between">
        <span aria-hidden className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[var(--brand-100)] bg-[var(--surface-brand-soft)] text-[var(--brand-700)]">
          <StepIcon className="h-4 w-4" />
        </span>
        <span className="text-[10px] tracking-[0.12em] text-[var(--text-4)]" style={MONO}>
          {String(n).padStart(2, "0")}
        </span>
      </div>
      <p className="mt-3 text-sm font-semibold text-[var(--text-1)]">{title}</p>
      <p className="mt-1 text-xs leading-[1.5] text-[var(--text-3)]">{children}</p>
    </li>
  );
}

/** Beside the empty drop zone: what's worth putting here, so the first upload isn't a guess. */
function WorthAdding() {
  const items: { icon: Icon; title: string; eg: string }[] = [
    { icon: BookOpenIcon, title: "Handbooks and policies", eg: "Staff handbook, leave, expenses" },
    { icon: ScaleIcon, title: "Contracts and templates", eg: "MSA, NDA, statements of work" },
    { icon: CurrencyPoundIcon, title: "Prices and rates", eg: "Rate card, day rates, price list" },
    { icon: WrenchScrewdriverIcon, title: "Manuals and how-tos", eg: "Onboarding, runbooks, checklists" },
  ];
  return (
    <div>
      <p className="text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]" style={MONO}>
        Worth adding
      </p>
      <ul className="mt-2.5 space-y-3">
        {items.map((it) => (
          <li key={it.title} className="flex items-start gap-3">
            <span aria-hidden className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] text-[var(--text-3)]">
              <it.icon className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-[var(--text-1)]">{it.title}</span>
              <span className="block text-xs text-[var(--text-3)]">{it.eg}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-[var(--text-4)]">Up to {Math.round(LIBRARY_MAX_BYTES / 1_048_576)} MB a file. Only Super Admins can add or change files.</p>
    </div>
  );
}

/** A row's rare actions, in one quiet menu (DESIGN.md → "Which control, in Settings"). */
function RowMenu({
  file: f,
  disabled,
  onPreview,
  onReread,
  onAudience,
  onPriority,
  onGroup,
  onDelete,
}: {
  file: LibraryRow;
  disabled: boolean;
  onPreview: () => void;
  onReread: () => void;
  onAudience: (a: LibraryAudience) => void;
  onPriority: (p: LibraryPriority) => void;
  onGroup: () => void;
  onDelete: () => void;
}) {
  const other: LibraryAudience = f.audience === "admins" ? "everyone" : "admins";
  const Other = AUDIENCE[other];
  const row = (icon: Icon, label: string, onClick: () => void, danger = false) => {
    const I = icon;
    return (
      <MenuItem>
        <button type="button" disabled={disabled} onClick={onClick} className={cn(menuItem, "gap-2.5 disabled:opacity-50", danger && "text-[var(--danger-700)]")}>
          <I aria-hidden className="h-4 w-4 shrink-0" />
          {label}
        </button>
      </MenuItem>
    );
  };
  return (
    <Menu>
      <MenuButton
        aria-label={`Actions for ${f.title}`}
        className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)] data-[open]:bg-[var(--surface-1)]"
      >
        <EllipsisHorizontalIcon aria-hidden className="h-5 w-5" />
      </MenuButton>
      <MenuItems anchor="bottom end" className={cn(menuPanel, "w-[210px]")}>
        {row(EyeIcon, "Preview", onPreview)}
        <MenuItem>
          {f.sourceUrl ? (
            <a href={f.sourceUrl} target="_blank" rel="noopener noreferrer" className={cn(menuItem, "gap-2.5")}>
              <GlobeAltIcon aria-hidden className="h-4 w-4 shrink-0" />
              Open the page
            </a>
          ) : (
            <a href={`/api/dispatch/library/${f.id}/file`} className={cn(menuItem, "gap-2.5")}>
              <ArrowDownTrayIcon aria-hidden className="h-4 w-4 shrink-0" />
              Download
            </a>
          )}
        </MenuItem>
        {row(ArrowPathIcon, f.sourceUrl ? "Fetch again" : "Read again", onReread)}
        {row(Other.icon, other === "everyone" ? "Read for everyone" : "Read for Admins only", () => onAudience(other))}
        {row(FolderIcon, f.group ? "Move to another group" : "Add to a group", onGroup)}
        <div className="my-1 h-px bg-[var(--border-2)]" />
        <div className="px-2.5 pb-1 pt-1.5 text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]" style={MONO}>
          Weight
        </div>
        {PRIORITY_ORDER.map((p) => (
          <MenuItem key={p}>
            <button
              type="button"
              disabled={disabled || f.priority === p}
              onClick={() => onPriority(p)}
              title={PRIORITY_MEANS[p]}
              className={cn(menuItem, "gap-2.5 disabled:opacity-100", f.priority === p && "font-medium text-[var(--text-1)]")}
            >
              <span aria-hidden className="inline-flex w-4 justify-center">
                {f.priority === p ? <CheckIcon className="h-4 w-4 text-[var(--brand-700)]" /> : null}
              </span>
              {PRIORITY_LABEL[p]}
              <span className="ml-auto text-[11px] text-[var(--text-4)]">{PRIORITY_SHORT[p]}</span>
            </button>
          </MenuItem>
        ))}
        <div className="my-1 h-px bg-[var(--border-2)]" />
        {row(TrashIcon, "Delete", onDelete, true)}
      </MenuItems>
    </Menu>
  );
}

/** Who Dispatch reads the upload for, as two cards that say what each means. */
function AudiencePicker({ value, onChange, name = "library-audience", legend = "Dispatch reads them for" }: { value: LibraryAudience; onChange: (a: LibraryAudience) => void; name?: string; legend?: string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium text-[var(--text-2)]">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {AUDIENCE_ORDER.map((a) => {
          const A = AUDIENCE[a];
          const on = value === a;
          return (
            <label
              key={a}
              className={cn(
                "flex cursor-pointer items-start gap-2.5 rounded-[10px] border px-3 py-2.5 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand-300)]",
                on ? "border-[var(--brand-300)] bg-[var(--surface-brand)]" : "border-[var(--border-2)] bg-[var(--surface-0)] hover:border-[var(--border-1)]",
              )}
            >
              <input type="radio" name={name} value={a} checked={on} onChange={() => onChange(a)} className="sr-only" />
              <A.icon aria-hidden className={cn("mt-0.5 h-4 w-4 shrink-0", on ? "text-[var(--brand-700)]" : "text-[var(--text-4)]")} />
              <span className="min-w-0">
                <span className={cn("block text-sm font-medium", on ? "text-[var(--brand-800)]" : "text-[var(--text-1)]")}>
                  {A.label}
                  {a === "admins" ? <span className="ml-1.5 text-xs font-normal text-[var(--text-4)]">default</span> : null}
                </span>
                <span className="block text-xs text-[var(--text-3)]">{A.means}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

type UploadReply = { file?: LibraryRow; conflict?: Conflict["existing"] };

/**
 * The drop zone, who the files are read for, and what became of each file. Inline when the library
 * is empty (where a name can't clash yet, so the clash choice is left out), and in the dialog.
 */
function UploadBox({ onDone, hasFiles }: { onDone: () => unknown; hasFiles: boolean }) {
  const [audience, setAudience] = useState<LibraryAudience>("admins");
  const [match, setMatch] = useState<MatchMode>("version");
  const [results, setResults] = useState<LibraryRow[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [resolving, setResolving] = useState<string | null>(null);

  function form(file: File, onMatch: MatchMode) {
    const f = new FormData();
    f.append("file", file);
    f.append("audience", audience);
    f.append("onMatch", onMatch);
    return f;
  }

  async function send(file: File, onMatch: MatchMode, onProgress: (p: number) => void) {
    // At 99% the bytes are up and the server is reading the file: show that as "Processing".
    const reply = (await uploadWithProgress("/api/dispatch/library", form(file, onMatch), (p) => onProgress(p >= 99 ? 100 : p))) as UploadReply;
    if (reply.conflict) setConflicts((c) => [...c.filter((x) => x.file.name !== file.name), { file, existing: reply.conflict! }]);
    if (reply.file) setResults((r) => [reply.file!, ...r.filter((x) => x.id !== reply.file!.id)]);
    void onDone();
  }

  async function resolve(c: Conflict, onMatch: "version" | "both") {
    setResolving(c.file.name + onMatch);
    try {
      await send(c.file, onMatch, () => undefined);
      setConflicts((all) => all.filter((x) => x !== c));
    } finally {
      setResolving(null);
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <AnimatedFileUpload
        multiple
        maxFiles={20}
        accept={ACCEPT_ATTR}
        maxSize={LIBRARY_MAX_BYTES}
        dropTitle="Drop files here, or browse"
        dropSubtitle={ACCEPTED_HINT}
        removeCompletedAfterMs={900}
        uploadHandler={async (item: UploadFileItem, onProgress) => {
          if (!item.rawFile) throw new Error("The file couldn't be read");
          await send(item.rawFile, match, onProgress);
        }}
      />
      <AudiencePicker value={audience} onChange={setAudience} />
      {hasFiles ? (
        <label className="block max-w-[360px] text-xs font-medium text-[var(--text-2)]">
          If a file with the same name is already here
          <select value={match} onChange={(e) => setMatch(e.target.value as MatchMode)} className="app-select-compact mt-1.5 w-full font-normal">
            <option value="version">Save it as a new version</option>
            <option value="both">Keep both</option>
            <option value="ask">Ask me each time</option>
          </select>
        </label>
      ) : null}

      {conflicts.length || results.length ? (
        <ul className="space-y-2" aria-live="polite">
          {conflicts.map((c) => (
            <li key={`c-${c.file.name}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] border border-[var(--warning-500)] bg-[var(--warning-50)] px-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-[var(--text-1)]" title={c.file.name}>
                  {c.file.name}
                </span>
                <span className="block text-xs text-[var(--text-3)]">
                  &ldquo;{c.existing.title}&rdquo; (v{c.existing.version}) is already in the library.
                </span>
              </span>
              <Button type="button" size="sm" variant="secondary" loading={resolving === c.file.name + "both"} onClick={() => void resolve(c, "both")}>
                Keep both
              </Button>
              <Button type="button" variant="primary" size="sm" loading={resolving === c.file.name + "version"} onClick={() => void resolve(c, "version")}>
                Save as v{c.existing.version + 1}
              </Button>
            </li>
          ))}
          {results.map((f) => (
            <li key={f.id} className="flex items-center gap-3 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2.5 text-sm">
              <KindTile kind={f.kind} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate font-medium text-[var(--text-1)]" title={f.title}>
                    {f.title}
                  </span>
                  {f.version > 1 ? (
                    <span className="shrink-0 text-[10.5px] text-[var(--text-4)]" style={MONO}>
                      v{f.version}
                    </span>
                  ) : null}
                </span>
                <span className="block truncate text-xs text-[var(--text-3)]" title={f.statusDetail ?? undefined}>
                  {f.status === "ready" ? `${f.charCount.toLocaleString("en-GB")} characters read · ${AUDIENCE[f.audience].label}` : (f.statusDetail ?? STATUS_LABEL[f.status])}
                </span>
              </span>
              <StatusText status={f.status} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The links in what was pasted: one per line (commas and spaces split too), without repeats. */
export function splitLinks(text: string): string[] {
  const looksLikeLink = (t: string) => t.includes("://") || /^[\w-]+(\.[\w-]+)+(\/|$)/.test(t);
  const out: string[] = [];
  for (const line of text.split(/\n+/)) {
    const tokens = line.split(/[\s,]+/).filter(Boolean);
    const links = tokens.filter(looksLikeLink);
    // A line with no address in it is kept whole, so it's reported as not a link, not split into words.
    if (links.length) out.push(...links);
    else if (line.trim()) out.push(line.trim());
  }
  return [...new Set(out)].slice(0, LINKS_AT_ONCE);
}
const LINKS_AT_ONCE = 20;

type LinkResult = { url: string; state: "waiting" | "reading" | "added" | "failed"; file?: LibraryRow; reason?: string };

/**
 * Add one link or several (§305, Dan: "do multi upload for URLs… the modal needs to close after I
 * have added a link"). Each is read in turn, with its own line. When every one went in, the dialog
 * closes and says so; any that failed stay, with why, so they can be fixed and tried again.
 */
function LinkDialog({ open, onClose, onDone, groups }: { open: boolean; onClose: () => void; onDone: () => unknown; groups: string[] }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [group, setGroup] = useState("");
  const [clientId, setClientId] = useState<string | null>(null);
  const [audience, setAudience] = useState<LibraryAudience>("admins");
  const [saving, setSaving] = useState(false);
  const [results, setResults] = useState<LinkResult[]>([]);
  const links = splitLinks(text);
  const one = links.length <= 1;

  function close() {
    setText("");
    setTitle("");
    setResults([]);
    onClose();
  }

  async function add() {
    if (!links.length) return;
    setSaving(true);
    const out: LinkResult[] = links.map((url) => ({ url, state: "waiting" }));
    setResults([...out]);
    for (let i = 0; i < out.length; i++) {
      out[i] = { ...out[i], state: "reading" };
      setResults([...out]);
      try {
        const reply = await apiFetch<{ file: LibraryRow; again: boolean }>("/api/dispatch/library/link", {
          method: "POST",
          headers: JSON_HEADERS,
          body: JSON.stringify({ url: out[i].url, title: one ? title.trim() || undefined : undefined, audience, clientId, group: group.trim() || undefined }),
        });
        out[i] = { ...out[i], state: "added", file: reply.file };
      } catch (err) {
        out[i] = { ...out[i], state: "failed", reason: err instanceof Error ? err.message : "It couldn't be added." };
      }
      setResults([...out]);
    }
    setSaving(false);
    void onDone();
    const added = out.filter((r) => r.state === "added");
    const failed = out.filter((r) => r.state === "failed");
    if (!failed.length) {
      toast.success(added.length === 1 ? `Added: ${added[0].file?.title ?? "the link"}` : `${added.length} links added`);
      close();
      return;
    }
    // Leave only what failed in the box, to fix and try again.
    setText(failed.map((r) => r.url).join("\n"));
    if (added.length) toast.success(`${added.length} added. ${failed.length} couldn't be: see why below.`);
  }

  return (
    <Modal open={open} onClose={saving ? () => undefined : close} title="Add links" panelClassName="w-full max-w-[600px]">
      <div className="max-h-[calc(100dvh-140px)] overflow-y-auto p-5">
        <p className="mb-4 text-sm text-[var(--text-3)]">
          Pages Dispatch should treat as sources of truth: API docs, a spec, a style guide, a supplier&rsquo;s terms. Each is read now and fetched again every week. Public pages only.
        </p>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label className="block text-xs font-medium text-[var(--text-2)]">
            Addresses <span className="font-normal text-[var(--text-4)]">(one per line, up to {LINKS_AT_ONCE})</span>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void add();
                }
              }}
              placeholder={"https://docs.example.com/api\nhttps://docs.example.com/webhooks"}
              rows={4}
              autoComplete="off"
              spellCheck={false}
              disabled={saving}
              className="app-input mt-1.5 w-full resize-y py-2 font-normal"
              style={{ minHeight: 96 }}
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            {one ? (
              <label className="block text-xs font-medium text-[var(--text-2)]">
                Title <span className="font-normal text-[var(--text-4)]">(optional)</span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={saving} placeholder="The page's own title" className="app-input mt-1.5 w-full font-normal" />
              </label>
            ) : null}
            <label className="block text-xs font-medium text-[var(--text-2)]">
              Group <span className="font-normal text-[var(--text-4)]">(optional)</span>
              <input
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                disabled={saving}
                list="library-groups"
                maxLength={60}
                placeholder={groups[0] ?? "e.g. Apple docs"}
                className="app-input mt-1.5 w-full font-normal"
              />
              <datalist id="library-groups">
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </label>
            <label className="block text-xs font-medium text-[var(--text-2)]">
              For
              <ClientSelect value={clientId} onChange={setClientId} disabled={saving} className="mt-1.5 w-full font-normal" />
            </label>
          </div>
          <AudiencePicker value={audience} onChange={setAudience} name="link-audience" legend="Dispatch reads them for" />
          {results.length ? (
            <ul className="space-y-1.5" aria-live="polite">
              {results.map((r) => (
                <li key={r.url} className="flex items-start gap-2.5 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2 text-sm">
                  <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center">
                    {r.state === "reading" ? (
                      <ArrowPathIcon aria-hidden className="h-4 w-4 animate-spin text-[var(--brand-700)]" />
                    ) : r.state === "added" ? (
                      <CheckIcon aria-hidden className="h-4 w-4 text-[var(--success-text)]" />
                    ) : r.state === "failed" ? (
                      <XMarkIcon aria-hidden className="h-4 w-4 text-[var(--danger-700)]" />
                    ) : (
                      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[var(--text-4)]" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[var(--text-1)]" title={r.url}>
                      {r.file?.title ?? linkName(r.url)}
                    </span>
                    <span className={cn("block text-xs", r.state === "failed" ? "text-[var(--danger-700)]" : "text-[var(--text-4)]")}>
                      {r.state === "waiting" ? "Waiting" : r.state === "reading" ? "Reading the page…" : r.state === "failed" ? r.reason : r.file?.status === "ready" ? `${r.file.charCount.toLocaleString("en-GB")} characters read` : (r.file?.statusDetail ?? "Added")}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={close} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving} disabled={!links.length}>
              <LinkIcon aria-hidden className="h-4 w-4" />
              {saving ? "Reading…" : links.length > 1 ? `Add ${links.length} links` : "Add the link"}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

/** A group's heading row and its rows (§305). No heading when the table isn't grouped. */
function GroupRows({ name, count, open, onToggle, children }: { name: string | null; count: number; open: boolean; onToggle: () => void; children: ReactNode }) {
  if (name === null) return <>{children}</>;
  return (
    <>
      <tr className="bg-[var(--surface-1)]">
        <td colSpan={7} className="!py-1.5">
          <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-2 text-left text-xs font-medium text-[var(--text-2)] hover:text-[var(--text-1)]">
            <ChevronDownIcon aria-hidden className={cn("h-3.5 w-3.5 text-[var(--text-4)] transition-transform", !open && "-rotate-90")} />
            <FolderIcon aria-hidden className="h-4 w-4 text-[var(--text-4)]" />
            {name}
            <span className="tabular-nums text-[var(--text-4)]" style={MONO}>
              {count}
            </span>
          </button>
        </td>
      </tr>
      {open ? children : null}
    </>
  );
}

/** Put entries in a group, move them, or take them out of one. */
function GroupDialog({
  ids,
  current,
  groups,
  busy,
  onClose,
  onSave,
}: {
  ids: string[] | null;
  current: string | null;
  groups: string[];
  busy: boolean;
  onClose: () => void;
  onSave: (group: string | null) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [seenFor, setSeenFor] = useState<string[] | null>(null);
  // A fresh dialog starts on the entry's own group.
  if (ids !== seenFor) {
    setSeenFor(ids);
    setName(current ?? "");
  }
  const n = ids?.length ?? 0;
  return (
    <Modal open={!!ids} onClose={onClose} title={n === 1 ? "Group" : `Group ${n} entries`} panelClassName="w-full max-w-[460px]">
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void onSave(name.trim());
        }}
      >
        <label className="block text-xs font-medium text-[var(--text-2)]">
          Group name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" placeholder="e.g. Apple docs" className="app-input mt-1.5 w-full font-normal" />
        </label>
        {groups.length ? (
          <div>
            <p className="mb-1.5 text-xs text-[var(--text-3)]">Or pick one</p>
            <div className="flex flex-wrap gap-1.5">
              {groups.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setName(g)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
                    name === g ? "border-[var(--brand-300)] bg-[var(--surface-brand-soft)] text-[var(--brand-700)]" : "border-[var(--border-2)] text-[var(--text-2)] hover:bg-[var(--surface-1)]",
                  )}
                >
                  <FolderIcon aria-hidden className="h-3.5 w-3.5" />
                  {g}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {current || n > 1 ? (
            <Button type="button" variant="tertiary" size="sm" disabled={busy} onClick={() => void onSave(null)}>
              Take out of its group
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={busy} disabled={!name.trim()}>
              Save
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function UploadDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => unknown }) {
  return (
    <Modal open={open} onClose={onClose} title="Upload to the library" panelClassName="w-full max-w-[640px]">
      <div className="max-h-[calc(100dvh-140px)] overflow-y-auto p-5">
        <p className="mb-4 text-sm text-[var(--text-3)]">Each file is ready for Dispatch as soon as it says Ready.</p>
        <UploadBox onDone={onDone} hasFiles />
        <div className="mt-5 flex justify-end">
          <Button type="button" variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}

type PreviewReply = { file: LibraryRow; preview: { text: string; total: number } };

function PreviewDialog({
  id,
  onClose,
  onReread,
  onDelete,
  onRenamed,
  busy,
}: {
  id: string;
  onClose: () => void;
  onReread: () => void;
  onDelete: () => void;
  onRenamed: () => unknown;
  busy: boolean;
}) {
  const toast = useToast();
  const q = useQuery({ queryKey: [...LIBRARY_KEY, id], queryFn: () => apiFetch<PreviewReply>(`/api/dispatch/library/${id}`) });
  const [title, setTitle] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const f = q.data?.file;
  const preview = q.data?.preview ?? { text: "", total: 0 };
  const value = title ?? f?.title ?? "";

  async function patch(body: Record<string, unknown>, done: string) {
    try {
      await apiFetch(`/api/dispatch/library/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(body) });
      await Promise.all([q.refetch(), onRenamed()]);
      toast.success(done);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't save.");
    }
  }

  async function rename() {
    if (!f || !value.trim() || value.trim() === f.title) return;
    setSaving(true);
    try {
      await apiFetch(`/api/dispatch/library/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ title: value.trim() }) });
      await Promise.all([q.refetch(), onRenamed()]);
      setTitle(null);
      toast.success("Renamed");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't save.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="What Dispatch reads" panelClassName="w-full max-w-[760px]">
      <div className="max-h-[calc(100dvh-140px)] overflow-y-auto p-5">
        {!f ? (
          <LoadingState label="Opening the file…" variant="block" />
        ) : (
          <div>
            <div className="flex items-start gap-3">
              <KindTile kind={f.kind} />
              <label className="block min-w-0 flex-1 text-xs text-[var(--text-3)]">
                <span className="sr-only">Title</span>
                <span className="flex gap-2">
                  <input value={value} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void rename()} className="app-input-compact flex-1 font-medium" aria-label="Title" />
                  {title !== null && value.trim() !== f.title ? (
                    <Button type="button" variant="primary" size="sm" loading={saving} onClick={() => void rename()}>
                      Save
                    </Button>
                  ) : null}
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <StatusText status={f.status} detail={f.statusDetail} />
                  {f.statusDetail ? <span className="text-[var(--text-3)]">{f.statusDetail}</span> : null}
                </span>
              </label>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--border-2)] sm:grid-cols-4">
              {[
                f.sourceUrl ? ["Page", linkName(f.sourceUrl)] : ["File", f.fileName],
                ["Type", `${KIND_LABEL[f.kind]} · ${formatBytes(f.sizeBytes)}`],
                ["Version", `v${f.version}`],
                ["Read for", AUDIENCE[f.audience].label],
                [f.sourceUrl ? "Added by" : "Uploaded by", f.uploadedBy ?? "—"],
                f.sourceUrl ? ["Fetched", f.fetchedAt ? formatRelative(f.fetchedAt) : "Not yet"] : ["Updated", formatRelative(f.updatedAt)],
                ["Used by Dispatch", f.citedCount ? `${f.citedCount}×, last ${formatRelative(f.lastCitedAt!)}` : "Not yet"],
                ["Read", `${f.charCount.toLocaleString("en-GB")} characters`],
              ].map(([k, v]) => (
                <div key={k} className="min-w-0 bg-[var(--surface-0)] px-3 py-2">
                  <dt className="text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]" style={MONO}>
                    {k}
                  </dt>
                  <dd className="mt-0.5 truncate text-xs text-[var(--text-1)]" title={v}>
                    {v}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-[var(--text-2)]">
                For
                <ClientSelect
                  value={f.client?.id ?? null}
                  disabled={busy}
                  onChange={(c) => void patch({ clientId: c }, c ? "Tied to that client" : "For every client")}
                  className="mt-1.5 w-full font-normal"
                />
                <span className="mt-1 block font-normal text-[var(--text-4)]">Tied to a client, it&rsquo;s read only for people who can open that client.</span>
              </label>
              <div className="text-xs font-medium text-[var(--text-2)]">
                Weight
                <div className="mt-1.5">
                  <WeightControl value={f.priority} disabled={busy} label="Weight" onChange={(p) => void patch({ priority: p }, `${PRIORITY_LABEL[p]}: ${PRIORITY_MEANS[p]}`)} />
                </div>
                <span className="mt-1 block font-normal text-[var(--text-4)]">{PRIORITY_MEANS[f.priority]}</span>
              </div>
            </div>
            <div className="mt-4 flex items-center gap-1.5 text-xs text-[var(--text-3)]">
              <DocumentMagnifyingGlassIcon aria-hidden className="h-4 w-4 text-[var(--text-4)]" />
              The text Dispatch searches
            </div>
            <pre className="mt-1.5 max-h-[min(40vh,360px)] overflow-auto whitespace-pre-wrap break-words rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] p-4 text-xs leading-relaxed text-[var(--text-2)]" style={MONO}>
              {preview.text || "No text was read from this file."}
              {preview.total > preview.text.length ? `\n\n… and ${(preview.total - preview.text.length).toLocaleString("en-GB")} more characters.` : ""}
            </pre>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button type="button" variant="danger" disabled={busy} onClick={onDelete}>
                <TrashIcon aria-hidden className="h-4 w-4" />
                Delete
              </Button>
              <span className="flex-1" />
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  onReread();
                  void q.refetch();
                }}
              >
                <ArrowPathIcon aria-hidden className="h-4 w-4" />
                {f.sourceUrl ? "Fetch again" : "Read again"}
              </Button>
              {f.sourceUrl ? (
                <a href={f.sourceUrl} target="_blank" rel="noopener noreferrer" className={buttonStyles({ variant: "secondary" })}>
                  <GlobeAltIcon className="h-4 w-4" aria-hidden />
                  Open the page
                </a>
              ) : (
                <a href={`/api/dispatch/library/${id}/file`} className={buttonStyles({ variant: "secondary" })}>
                  <ArrowDownTrayIcon className="h-4 w-4" aria-hidden />
                  Download
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

