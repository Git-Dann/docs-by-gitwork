"use client";

/**
 * Settings → Knowledge base → Library (§245): the files Dispatch reads, uploaded by Super Admins.
 * Dan, 9 Dec 2026, from a Figma reference: "a UI similar to this, where we can upload information
 * to be used". Drop files in; each is read (scans and pictures by Claude) and split into passages
 * Dispatch can search and quote; the table shows each file's state, who it's read for and how
 * often Dispatch has used it.
 */

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  EyeIcon,
  MagnifyingGlassIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { AnimatedFileUpload, uploadWithProgress, type UploadFileItem } from "@/components/ui/easyui/animated-file-upload";
import { SettingsCard } from "@/components/settings/settings-card";
import { Button } from "@/components/ui/button";
import { buttonStyles } from "@/components/ui/button-styles";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { LoadingState } from "@/components/ui/motion/loading-state";
import { apiFetch } from "@/lib/api";
import { cn, formatRelative } from "@/lib/format";
import {
  ACCEPT_ATTR,
  ACCEPTED_HINT,
  KIND_LABEL,
  LIBRARY_MAX_BYTES,
  STATUS_LABEL,
  formatBytes,
  type LibraryAudience,
  type LibraryKind,
  type LibraryStatus,
} from "@/lib/dispatch/library";
import type { LibraryList, LibraryRow } from "@/server/dispatch/library";

export const LIBRARY_KEY = ["dispatch-library"];
const MONO = { fontFamily: "var(--font-mono)" } as const;
const JSON_HEADERS = { "Content-Type": "application/json" };

const STATUS_DOT: Record<LibraryStatus, string> = {
  ready: "widget-status-dot--success",
  processing: "widget-status-dot--info",
  review: "widget-status-dot--warning",
  failed: "widget-status-dot--danger",
};
const AUDIENCE_LABEL: Record<LibraryAudience, string> = { admins: "Admins", everyone: "Everyone" };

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

function KindChip({ kind }: { kind: LibraryKind }) {
  return (
    <span className="inline-flex h-6 min-w-[44px] shrink-0 items-center justify-center rounded-[4px] border border-[var(--border-2)] bg-[var(--surface-1)] px-1.5 text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-3)]" style={MONO}>
      {kind === "slides" ? "PPT" : kind === "excel" ? "XLSX" : kind === "word" ? "DOCX" : kind === "image" ? "IMG" : kind.toUpperCase()}
    </span>
  );
}

export function KnowledgeLibrary() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: LIBRARY_KEY, queryFn: () => apiFetch<LibraryList>("/api/dispatch/library"), staleTime: 30_000 });
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<LibraryKind | "all">("all");
  const [status, setStatus] = useState<LibraryStatus | "all">("all");
  const [audience, setAudience] = useState<LibraryAudience | "all">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [uploadOpen, setUploadOpen] = useState(false);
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
        (status === "all" || f.status === status) &&
        (audience === "all" || f.audience === audience) &&
        words.every((w) => `${f.title} ${f.fileName}`.toLowerCase().includes(w)),
    );
  }, [files, search, kind, status, audience]);
  const kinds = useMemo(() => [...new Set(files.map((f) => f.kind))], [files]);
  const filtered = search || kind !== "all" || status !== "all" || audience !== "all";
  const allShownSelected = shown.length > 0 && shown.every((f) => selected.has(f.id));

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

  const setAudienceFor = (ids: string[], a: LibraryAudience) =>
    run("audience", async () => {
      for (const id of ids) await apiFetch(`/api/dispatch/library/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ audience: a }) });
    }, a === "everyone" ? "Dispatch reads it for everyone at Gitwork" : "Dispatch reads it for Admins only");

  async function remove(ids: string[]) {
    await run("delete", () => apiFetch("/api/dispatch/library", { method: "DELETE", headers: JSON_HEADERS, body: JSON.stringify({ ids }) }), ids.length === 1 ? "Deleted" : `${ids.length} files deleted`);
    setSelected((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
    setConfirmDelete(null);
    if (previewId && ids.includes(previewId)) setPreviewId(null);
  }

  if (q.isLoading) return <LoadingState label="Opening the library…" variant="block" />;
  if (q.error || !q.data) {
    return (
      <SettingsCard number="01" title="Library">
        <p className="text-sm text-[var(--text-3)]">{q.error instanceof Error ? q.error.message : "The library didn't load."}</p>
      </SettingsCard>
    );
  }
  const { totals } = q.data;
  const counts: { s: LibraryStatus; n: number }[] = [
    { s: "ready", n: totals.ready },
    { s: "processing", n: totals.processing },
    { s: "review", n: totals.review },
    { s: "failed", n: totals.failed },
  ];

  return (
    <div className="space-y-5">
      <SettingsCard
        number="01"
        title="Library"
        right={
          <Button type="button" variant="primary" size="sm" onClick={() => setUploadOpen(true)}>
            Upload files
          </Button>
        }
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
          <p className="text-sm text-[var(--text-3)]">
            Files Dispatch can read and quote: policies, contracts, price lists, manuals, handbooks.{" "}
            <span className="tabular-nums" style={MONO}>
              {totals.files} file{totals.files === 1 ? "" : "s"} · {totals.passages.toLocaleString("en-GB")} passages
            </span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {counts
              .filter((c) => c.n > 0)
              .map((c) => (
                <button
                  key={c.s}
                  type="button"
                  aria-pressed={status === c.s}
                  onClick={() => setStatus(status === c.s ? "all" : c.s)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-0.5 text-xs text-[var(--text-2)] transition",
                    status === c.s ? "border-[var(--brand-600)] bg-[var(--surface-1)]" : "border-[var(--border-2)] hover:bg-[var(--surface-1)]",
                  )}
                >
                  <span aria-hidden className={cn("widget-status-dot", STATUS_DOT[c.s])} />
                  <span className="tabular-nums" style={MONO}>
                    {c.n}
                  </span>{" "}
                  {STATUS_LABEL[c.s].toLowerCase()}
                </button>
              ))}
          </div>
        </div>

        {files.length === 0 ? (
          <div className="mt-4">
            <UploadBox onDone={refresh} />
          </div>
        ) : (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <label className="relative min-w-[200px] flex-1">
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
              <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as LibraryStatus | "all")} className="app-select-compact w-auto">
                <option value="all">Any status</option>
                {(Object.keys(STATUS_LABEL) as LibraryStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
              <select aria-label="Who Dispatch reads it for" value={audience} onChange={(e) => setAudience(e.target.value as LibraryAudience | "all")} className="app-select-compact w-auto">
                <option value="all">Read for anyone</option>
                <option value="admins">Admins only</option>
                <option value="everyone">Everyone at Gitwork</option>
              </select>
              {filtered ? (
                <button
                  type="button"
                  className="text-xs font-medium text-[var(--brand-700)] hover:underline"
                  onClick={() => {
                    setSearch("");
                    setKind("all");
                    setStatus("all");
                    setAudience("all");
                  }}
                >
                  Clear
                </button>
              ) : null}
            </div>

            {selected.size ? (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[8px] bg-[var(--text-1)] px-3 py-2 text-sm text-[var(--surface-0)]">
                <span className="font-medium tabular-nums">{selected.size} selected</span>
                <button type="button" disabled={!!busy} className="inline-flex items-center gap-1.5 hover:underline disabled:opacity-60" onClick={() => void reread([...selected])}>
                  <ArrowPathIcon className="h-4 w-4" aria-hidden /> Read again
                </button>
                <button type="button" disabled={!!busy} className="hover:underline disabled:opacity-60" onClick={() => void setAudienceFor([...selected], "everyone")}>
                  Open to everyone
                </button>
                <button type="button" disabled={!!busy} className="hover:underline disabled:opacity-60" onClick={() => void setAudienceFor([...selected], "admins")}>
                  Admins only
                </button>
                <button type="button" disabled={!!busy} className="inline-flex items-center gap-1.5 hover:underline disabled:opacity-60" onClick={() => setConfirmDelete([...selected])}>
                  <TrashIcon className="h-4 w-4" aria-hidden /> Delete
                </button>
                <button type="button" aria-label="Clear the selection" className="ml-auto" onClick={() => setSelected(new Set())}>
                  <XMarkIcon className="h-4 w-4" aria-hidden />
                </button>
              </div>
            ) : null}

            <div className="app-table-shell mt-3 overflow-x-auto">
              <table className="app-table min-w-[760px]">
                <thead>
                  <tr>
                    <th className="w-[36px]">
                      <input
                        type="checkbox"
                        aria-label="Select every file shown"
                        checked={allShownSelected}
                        onChange={() => setSelected(allShownSelected ? new Set() : new Set(shown.map((f) => f.id)))}
                      />
                    </th>
                    <th className="text-left">Name</th>
                    <th className="text-left w-[152px]">Read for</th>
                    <th className="w-[80px] text-right">Used</th>
                    <th className="text-left w-[110px]">Updated</th>
                    <th className="text-left w-[130px]">Status</th>
                    <th className="w-[120px]">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((f) => (
                    <tr key={f.id} className={selected.has(f.id) ? "bg-[var(--surface-1)]" : undefined}>
                      <td>
                        <input type="checkbox" aria-label={`Select ${f.title}`} checked={selected.has(f.id)} onChange={() => toggle(f.id)} />
                      </td>
                      <td>
                        <button type="button" onClick={() => setPreviewId(f.id)} className="flex min-w-0 items-center gap-2.5 text-left">
                          <KindChip kind={f.kind} />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium text-[var(--text-1)]" title={f.title}>
                              {f.title}
                              {f.version > 1 ? <span className="ml-1.5 text-xs font-normal text-[var(--text-4)]">v{f.version}</span> : null}
                            </span>
                            <span className="block truncate text-xs text-[var(--text-4)]" title={f.fileName}>
                              {f.fileName} · {formatBytes(f.sizeBytes)}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td>
                        <select
                          aria-label={`Who Dispatch reads ${f.title} for`}
                          value={f.audience}
                          disabled={!!busy}
                          onChange={(e) => void setAudienceFor([f.id], e.target.value as LibraryAudience)}
                          className="app-select-compact w-[136px]"
                        >
                          <option value="admins">Admins only</option>
                          <option value="everyone">Everyone</option>
                        </select>
                      </td>
                      <td className="text-right tabular-nums text-sm text-[var(--text-2)]" style={MONO} title={f.lastCitedAt ? `Last used ${formatRelative(f.lastCitedAt)}` : "Not used yet"}>
                        {f.citedCount ? `${f.citedCount}×` : "—"}
                      </td>
                      <td className="text-xs text-[var(--text-3)]">{formatRelative(f.updatedAt)}</td>
                      <td>
                        <StatusText status={f.status} detail={f.statusDetail} />
                      </td>
                      <td>
                        <div className="flex items-center justify-end gap-0.5">
                          <IconAction label={`Preview ${f.title}`} onClick={() => setPreviewId(f.id)} icon={EyeIcon} />
                          <a
                            href={`/api/dispatch/library/${f.id}/file`}
                            aria-label={`Download ${f.title}`}
                            title="Download"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
                          >
                            <ArrowDownTrayIcon className="h-4 w-4" aria-hidden />
                          </a>
                          <IconAction label={`Delete ${f.title}`} onClick={() => setConfirmDelete([f.id])} icon={TrashIcon} />
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!shown.length ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-sm text-[var(--text-3)]">
                        No file matches. <button type="button" className="font-medium text-[var(--brand-700)] hover:underline" onClick={() => { setSearch(""); setKind("all"); setStatus("all"); setAudience("all"); }}>Clear the filters</button>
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

      <SettingsCard number="02" title="How Dispatch uses them">
        <ul className="space-y-1.5 text-sm text-[var(--text-2)]">
          <li>Each file is read once when it&rsquo;s uploaded, and split into passages of about a page. Scans and pictures are read by Claude, on your Anthropic key.</li>
          <li>When someone asks about a policy, a price, a contract or a manual, Dispatch searches the passages and quotes the file by name.</li>
          <li>
            <strong className="font-medium text-[var(--text-1)]">Admins only</strong> (the default) means Admins and Super Admins, and never in a Slack channel.{" "}
            <strong className="font-medium text-[var(--text-1)]">Everyone</strong> means anyone at Gitwork who can use Dispatch, anywhere it answers.
          </li>
          <li>Uploading a file with the same name again saves it as a new version: it keeps its settings and its count.</li>
        </ul>
      </SettingsCard>

      <UploadDialog open={uploadOpen} onClose={() => setUploadOpen(false)} onDone={refresh} />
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
      </Modal>
    </div>
  );
}

function IconAction({ label, onClick, icon: Icon }: { label: string; onClick: () => void; icon: typeof EyeIcon }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label.split(" ")[0]}
      onClick={onClick}
      className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
    >
      <Icon className="h-4 w-4" aria-hidden />
    </button>
  );
}

type UploadReply = { file?: LibraryRow; conflict?: Conflict["existing"] };

/** The drop zone, its two choices, and what became of each file. Used inline when the library is empty, and in the dialog. */
function UploadBox({ onDone }: { onDone: () => unknown }) {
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
    <div>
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
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block text-xs text-[var(--text-3)]">
          Dispatch reads them for
          <select value={audience} onChange={(e) => setAudience(e.target.value as LibraryAudience)} className="app-select-compact mt-1 w-full">
            <option value="admins">Admins and Super Admins only</option>
            <option value="everyone">Everyone at Gitwork</option>
          </select>
        </label>
        <label className="block text-xs text-[var(--text-3)]">
          If a file with the same name is already here
          <select value={match} onChange={(e) => setMatch(e.target.value as MatchMode)} className="app-select-compact mt-1 w-full">
            <option value="version">Save it as a new version</option>
            <option value="both">Keep both</option>
            <option value="ask">Ask me each time</option>
          </select>
        </label>
      </div>

      {conflicts.length || results.length ? (
        <ul className="mt-4 space-y-2" aria-live="polite">
          {conflicts.map((c) => (
            <li key={`c-${c.file.name}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[8px] border border-[var(--warning-500)] px-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-[var(--text-1)]">{c.file.name}</span>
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
            <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[8px] border border-[var(--border-2)] px-3 py-2.5 text-sm">
              <KindChip kind={f.kind} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-[var(--text-1)]">
                  {f.title}
                  {f.version > 1 ? <span className="ml-1.5 text-xs font-normal text-[var(--text-4)]">v{f.version}</span> : null}
                </span>
                <span className="block text-xs text-[var(--text-3)]">
                  {f.status === "ready" ? `Ready · ${f.charCount.toLocaleString("en-GB")} characters read` : (f.statusDetail ?? STATUS_LABEL[f.status])}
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

function UploadDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => unknown }) {
  return (
    <Modal open={open} onClose={onClose} title="Upload to the library" panelClassName="max-w-[640px]">
      <p className="-mt-1 mb-4 text-sm text-[var(--text-3)]">Each file is ready for Dispatch as soon as it says Ready. Only Super Admins can add or change files.</p>
      <UploadBox onDone={onDone} />
      <div className="mt-5 flex justify-end">
        <Button type="button" variant="primary" onClick={onClose}>
          Done
        </Button>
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
    <Modal open onClose={onClose} title="What Dispatch reads" panelClassName="max-w-[760px]">
      {!f ? (
        <LoadingState label="Opening the file…" variant="block" />
      ) : (
        <div>
          <label className="block text-xs text-[var(--text-3)]">
            Title
            <span className="mt-1 flex gap-2">
              <input value={value} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void rename()} className="app-input-compact flex-1" />
              {title !== null && value.trim() !== f.title ? (
                <Button type="button" variant="primary" size="sm" loading={saving} onClick={() => void rename()}>
                  Save
                </Button>
              ) : null}
            </span>
          </label>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-4">
            {[
              ["File", `${f.fileName}`],
              ["Type", `${KIND_LABEL[f.kind]} · ${formatBytes(f.sizeBytes)}`],
              ["Version", `v${f.version}`],
              ["Read for", AUDIENCE_LABEL[f.audience]],
              ["Uploaded by", f.uploadedBy ?? "—"],
              ["Updated", formatRelative(f.updatedAt)],
              ["Used by Dispatch", f.citedCount ? `${f.citedCount}×, last ${formatRelative(f.lastCitedAt!)}` : "Not yet"],
              ["Read", `${f.charCount.toLocaleString("en-GB")} characters`],
            ].map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-[var(--text-4)]">{k}</dt>
                <dd className="truncate text-[var(--text-2)]" title={v}>
                  {v}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <StatusText status={f.status} />
            {f.statusDetail ? <span className="text-xs text-[var(--text-3)]">{f.statusDetail}</span> : null}
          </div>
          <pre className="mt-3 max-h-[min(46vh,420px)] overflow-auto whitespace-pre-wrap break-words rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-3 text-xs leading-relaxed text-[var(--text-2)]" style={MONO}>
            {preview.text || "No text was read from this file."}
            {preview.total > preview.text.length ? `\n\n… and ${(preview.total - preview.text.length).toLocaleString("en-GB")} more characters.` : ""}
          </pre>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={onDelete}>
              Delete
            </Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => { onReread(); void q.refetch(); }}>
              Read again
            </Button>
            <a href={`/api/dispatch/library/${id}/file`} className={buttonStyles({ variant: "secondary", className: "inline-flex items-center gap-1.5" })}>
              <ArrowDownTrayIcon className="h-4 w-4" aria-hidden /> Download
            </a>
          </div>
        </div>
      )}
    </Modal>
  );
}
