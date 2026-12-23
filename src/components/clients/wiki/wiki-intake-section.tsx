"use client";

import { Modal } from "@/components/ui/modal";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowTopRightOnSquareIcon,
  ArrowUpTrayIcon,
  ArrowUturnLeftIcon,
  BugAntIcon,
  ChatBubbleLeftIcon,
  CheckIcon,
  ChevronRightIcon,
  ClipboardDocumentIcon,
  MagnifyingGlassIcon,
  PaperClipIcon,
  PencilSquareIcon,
  PhotoIcon,
  PlusIcon,
  RectangleStackIcon,
  SquaresPlusIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import type { WikiCommentScope, WikiIntakeCommentRecord, WikiIntakeItemRecord } from "@/lib/api";
import { SortButton } from "@/components/ui/sort-header";
import { useStoredSort } from "@/hooks/use-stored-sort";
import { dateValue, sortRows } from "@/lib/table-sort";
import { wikiIntakeCommentImageSrc } from "@/lib/api";
import { RequestImportModal } from "@/components/clients/wiki/request-import-modal";
import { fuzzySearch, normalise } from "@/lib/fuzzy-search";
import { REQUEST_MAX_TITLE, fitRequestTitle } from "@/lib/wiki-request-title";
import {
  STAGE_HINT,
  STAGE_LABEL,
  STAGE_ORDER,
  STAGE_STYLE,
  type RequestStage,
} from "@/lib/wiki-request-stage";
import {
  DEFAULT_INTAKE_CATEGORIES,
  displayCategory,
  type IntakeCategory,
} from "@/lib/wiki-intake-categories";
import {
  useCreatePublicWikiIntakeItem,
  useCreateWikiIntakeItem,
  useDeleteWikiIntakeItem,
  usePromoteWikiIntakeItem,
  useUpdateWikiIntakeItem,
  useUploadWikiIntakeItemImage,
  useUploadPublicWikiIntakeItemImage,
  useUpdatePublicWikiIntakeItem,
  useDeletePublicWikiIntakeItem,
  useAddWikiIntakeComment,
  useAddPublicWikiIntakeComment,
  useEditWikiIntakeComment,
  useDeleteWikiIntakeComment,
  useImportWikiIntakeItems,
  useWikiMentionables,
} from "@/hooks/use-wiki";
import { RequestThread } from "@/components/clients/wiki/request-thread";
import { useToast } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/motion/spinner";
import { WikiPageActions } from "./wiki-page-header";
import type { WikiBoardRelease } from "@/types/wiki-board";
import { useBoardRefresh } from "@/hooks/use-wiki-board";

/** A full-width labelled action in a request's details card. */
const sideBtn =
  "inline-flex w-full items-center gap-2 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2.5 py-1.5 text-left text-[12px] font-semibold text-[var(--text-2)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)] disabled:opacity-60";

const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";

type Priority = "LOW" | "MEDIUM" | "HIGH";

const PRIORITY_STYLE: Record<Priority, string> = {
  HIGH: "bg-red-50 text-red-700",
  MEDIUM: "bg-[var(--surface-1)] text-[var(--text-3)]",
  LOW: "bg-[var(--surface-1)] text-[var(--text-4)]",
};

/** The dev-facing label taxonomy, mirrored from TASK_LABELS/TASK_LABEL_LABELS
 *  (`src/types/tasks.ts`) so a request lands on the board already categorised
 *  the way devs filter. Kept as a literal list rather than imported so this
 *  client component doesn't pull the whole task types module into the public
 *  wiki bundle — `dev-label-parity.test.ts` keeps the two in step. */
type DevLabel = "BACKEND" | "FRONTEND" | "UI_UX" | "RESEARCH" | "DESIGN" | "SUPPORT";
const DEV_LABELS: DevLabel[] = ["BACKEND", "FRONTEND", "UI_UX", "RESEARCH", "DESIGN", "SUPPORT"];
/**
 * Statuses a client may still edit or withdraw themselves. Mirrors
 * CLIENT_MUTABLE_STATUSES in src/server/wiki.ts — the server is the gate, this
 * only decides whether to offer the button.
 */
const CLIENT_EDITABLE = ["NEW", "TRIAGED"];
const DEV_LABEL_LABEL: Record<DevLabel, string> = {
  BACKEND: "Backend",
  FRONTEND: "Frontend",
  UI_UX: "UI/UX Done",
  RESEARCH: "Research",
  DESIGN: "Design",
  SUPPORT: "Support",
};

/** 25, not the old 10. This is a tracker now — a page that fits on one screen of a
 *  laptop is worth more than a shorter one you have to click through. */
const PAGE_SIZE = 25;

/**
 * Requests still needing attention.
 *
 * "Mark dealt with" sets status CLOSED, and until now a dealt-with request stayed
 * in the list forever — so the page grew monotonically and the things actually
 * outstanding got harder to find with every one you resolved. Dealt-with items
 * are hidden by default and revealed by the toggle beside the category tabs;
 * nothing is deleted, and the count is always shown so it never looks like work
 * went missing.
 */
export function visibleIntakeItems<T extends { status: string }>(
  items: readonly T[],
  showDealtWith: boolean,
): T[] {
  return showDealtWith ? [...items] : items.filter((i) => i.status !== "CLOSED");
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/**
 * Tab-separated, one row per request — what pastes straight into Google Sheets or
 * Excel as real columns.
 *
 * The reason this exists: clients keep parallel spreadsheets because ours was not
 * one. Rather than pretend nobody will ever want the data elsewhere, the export is
 * one click and lands in the shape they already work in.
 */
export function requestsAsTsv(
  rows: readonly WikiIntakeItemRecord[],
  categories: readonly IntakeCategory[],
): string {
  const head = ["Request", "Category", "Priority", "Stage", "Requested by", "Logged", "Updated"];
  const body = rows.map((item) =>
    [
      item.title,
      displayCategory(categories as IntakeCategory[], item),
      item.priority,
      STAGE_LABEL[item.stage],
      item.requestedBy ?? "",
      item.createdAt.slice(0, 10),
      item.updatedAt.slice(0, 10),
    ]
      // A tab or newline inside a title would split one row into several columns or
      // several rows — silently, and only for the request that happened to contain one.
      .map((cell) => String(cell).replace(/[\t\r\n]+/g, " "))
      .join("\t"),
  );
  return [head.join("\t"), ...body].join("\n");
}

/** The stage chip. Carries its own explanation, because "Reviewing" means two
 *  different-looking things (not triaged yet / task has gone) and a client reading
 *  the column deserves to know which. */
function StageChip({ stage, title }: { stage: RequestStage; title?: string }) {
  // `stage` is server-derived and required by the type, so this should be unreachable —
  // except for one real case: a React Query cache populated by the deploy BEFORE this
  // field existed. Without the guard those rows rendered a chip with no text and a
  // literal `undefined` in its class list, which reads as a broken column rather than as
  // stale data. An em-dash says what is true: we do not know yet.
  if (!STAGE_LABEL[stage]) {
    return <span className="text-[11px] text-[var(--text-4)]">—</span>;
  }
  return (
    <span
      title={title ?? STAGE_HINT[stage]}
      className={`inline-block max-w-full truncate rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] ${STAGE_STYLE[stage]}`}
      style={{ fontFamily: MONO }}
    >
      {STAGE_LABEL[stage]}
    </span>
  );
}

/** The New request popup's fields: labelled, 16px on a phone so iOS doesn't zoom on focus. */
const formLabel = "block text-[12px] font-medium text-[var(--text-2)]";
const formInput = "app-input w-full text-base sm:text-[14px]";
const formSelect = "app-select w-full text-base sm:text-[14px]";

export function WikiIntakeSection({
  slug,
  token,
  items,
  mode,
  categories = DEFAULT_INTAKE_CATEGORIES,
  firstNumber = 1,
  planTaskIds,
  onOpenOnPlan,
  focusItemId,
  releases = [],
  onItemsChange,
}: {
  slug: string;
  token?: string;
  items: WikiIntakeItemRecord[];
  mode: "internal" | "public";
  /** The client's own categories — defaults to the built-in four. */
  categories?: IntakeCategory[];
  /** The first card's number — 2 when an "01 // ACTION NEEDED" card sits above. */
  firstNumber?: number;
  /**
   * The tasks this viewer can open on the Plan (§205). A request whose task is one of them says
   * "On the plan" and links to its card; one whose task the viewer can't see there doesn't.
   */
  planTaskIds?: ReadonlySet<string>;
  /** Open this task's card on the Plan. */
  onOpenOnPlan?: (taskId: string) => void;
  /** Open on this request, expanded (from a card's "From a request"). */
  focusItemId?: string | null;
  /** The plan's releases (§239): a request can be given one, and shows on the Timeline under it. */
  releases?: WikiBoardRelease[];
  /** Client's page: the list as it stands, whenever it changes. */
  onItemsChange?: (items: WikiIntakeItemRecord[]) => void;
}) {
  const num = (i: number) => String(firstNumber + i).padStart(2, "0");
  const isInternal = mode === "internal";
  const createInternal = useCreateWikiIntakeItem(slug);
  const createPublic = useCreatePublicWikiIntakeItem(token ?? "");
  const updateItem = useUpdateWikiIntakeItem(slug);
  const { undo: undoToast, error: errorToast } = useToast();
  const deleteItem = useDeleteWikiIntakeItem(slug);
  const promoteItem = usePromoteWikiIntakeItem(slug);
  const uploadImageInternal = useUploadWikiIntakeItemImage(slug);
  const uploadImagePublic = useUploadPublicWikiIntakeItemImage(token ?? "");
  const updatePublic = useUpdatePublicWikiIntakeItem(token ?? "");
  const deletePublic = useDeletePublicWikiIntakeItem(token ?? "");
  const addCommentInternal = useAddWikiIntakeComment(slug);
  const addCommentPublic = useAddPublicWikiIntakeComment(token ?? "");
  const commentScope: WikiCommentScope = isInternal ? { slug } : { token: token ?? "" };
  const editCommentMutation = useEditWikiIntakeComment(commentScope);
  const deleteCommentMutation = useDeleteWikiIntakeComment(commentScope);
  const importItems = useImportWikiIntakeItems(slug);

  const [localItems, setLocalItems] = useState(items);
  // The client's page holds the list, so a request they've just sent is still there when they
  // come back to this section.
  useEffect(() => {
    if (!isInternal) onItemsChange?.(localItems);
  }, [isInternal, localItems, onItemsChange]);
  /** Which rows are expanded. A grid row is a summary; everything the old card
   *  showed (description, screenshot, links, device/OS, replies) lives here. */
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(focusItemId ? [focusItemId] : []));
  /** The mention roster is fetched the first time anyone opens a reply box, not on
   *  page load — most visits never reply. */
  const [wantMentionables, setWantMentionables] = useState(false);
  const mentionables = useWikiMentionables(
    isInternal ? { mode: "internal", slug } : { mode: "public", token: token ?? "" },
    wantMentionables,
  );
  const [categoryId, setCategoryId] = useState<string>(categories[0]?.id ?? "FEEDBACK");
  const [priority, setPriority] = useState<Priority>("MEDIUM");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [label, setLabel] = useState<DevLabel | "">("");
  const [device, setDevice] = useState("");
  const [osVersion, setOsVersion] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The screenshot open in the viewer — a request's own or one attached to a reply. */
  const [viewingImageSrc, setViewingImageSrc] = useState<string | null>(null);
  /** Which row's delete is armed — see the two-step delete in the actions below. */
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  /** Which of their own requests the client is editing, and the draft values. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{ title: string; description: string; priority: Priority }>(
    { title: "", description: "", priority: "MEDIUM" },
  );
  /** Keyed by item id: a failed Withdraw happens with no edit panel open, so a
   *  bare string would have nowhere to render and the failure would be silent. */
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const releaseById = useMemo(() => new Map(releases.map((r) => [r.id, r])), [releases]);
  const releaseLabel = (id: string | null) => {
    const r = id ? releaseById.get(id) : undefined;
    return r ? (r.version ?? r.label) : null;
  };
  /** A release as the picker lists it: "v2.0.4 · Week 2", since one version can span releases (§214). */
  const releaseOptionLabel = (id: string | null) => {
    const r = id ? releaseById.get(id) : undefined;
    if (!r) return "No release";
    const v = r.version ?? r.label;
    return r.name && r.name !== v ? `${v} · ${r.name}` : v;
  };
  /** The team can always set a request's release; the client only while they can still edit it. */
  const canSetRelease = (item: WikiIntakeItemRecord) => isInternal || CLIENT_EDITABLE.includes(item.status);
  const [savingReleaseId, setSavingReleaseId] = useState<string | null>(null);
  // The Timeline shows a request under its release, so re-read the plan once one is set.
  const refreshBoard = useBoardRefresh(isInternal ? { mode: "internal", slug } : { mode: "public", token: token ?? "" });
  async function setItemRelease(item: WikiIntakeItemRecord, releaseId: string | null) {
    setRowError(null);
    setSavingReleaseId(item.id);
    try {
      const saved = isInternal
        ? await updateItem.mutateAsync({ id: item.id, data: { releaseId } })
        : await updatePublic.mutateAsync({ id: item.id, patch: { releaseId } });
      setLocalItems((prev) => prev.map((i) => (i.id === saved.id ? { ...i, ...saved } : i)));
      refreshBoard();
    } catch (err) {
      setRowError({ id: item.id, message: err instanceof Error ? err.message : "Could not set its release." });
    } finally {
      setSavingReleaseId(null);
    }
  }
  const [activeTab, setActiveTab] = useState<string>("ALL");
  const { sort: requestSort, sortBy: sortRequestsBy } = useStoredSort(
    `foundry.requests.sort.v1`,
    ["request", "category", "priority", "stage", "from", "updated"] as const,
    { priority: "desc", updated: "desc" },
  );
  const [stageFilter, setStageFilter] = useState<RequestStage | "ALL">("ALL");
  const [search, setSearch] = useState("");
  /** Off by default: the list should show what still needs doing. */
  const [showDealtWith, setShowDealtWith] = useState(false);
  const [page, setPage] = useState(1);
  /** Bulk selection — internal only. */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [copied, setCopied] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // A new order starts from the first page.
  function sortRequestsFromPageOne(key: "request" | "category" | "priority" | "stage" | "from" | "updated") {
    sortRequestsBy(key);
    setPage(1);
  }

  function selectTab(tab: string) {
    setActiveTab(tab);
    setPage(1);
  }

  /** A request belongs to a tab by its categoryId. Requests raised BEFORE this
   *  client had categories carry none, so they fall back to the first category
   *  that behaves as their underlying type — otherwise switching a client onto
   *  custom categories would drop every existing request out of every tab.
   *  First-match keeps each item in exactly one tab, so the counts still sum;
   *  an item whose type no category covers stays visible under "All". */
  function inCategory(item: WikiIntakeItemRecord, id: string): boolean {
    if (item.categoryId) return item.categoryId === id;
    return categories.find((c) => c.mapsTo === item.type)?.id === id;
  }

  const allItems = isInternal ? items : localItems;
  const dealtWithCount = allItems.filter((item) => item.status === "CLOSED").length;
  /** What the tabs count and the list shows — the dealt-with filter applies to both,
   *  or a tab would read "5" above three rows. */
  const scopedItems = visibleIntakeItems(allItems, showDealtWith);
  const onPlan = (item: WikiIntakeItemRecord) =>
    Boolean(item.taskId && onOpenOnPlan && planTaskIds?.has(item.taskId));

  /**
   * Search spans EVERY category and EVERY stage, and overrides the tabs while it has
   * a value — the same rule as the course-request search, for the same reason: the
   * question is "did we already log this?", and an answer of "not under Bugs" is
   * useless for something filed as Feedback and since shipped. Each row shows its own
   * category and stage, so a hit reads correctly whichever bucket it came from.
   */
  const searching = normalise(search).length > 0;
  const searchResults = useMemo(
    () =>
      fuzzySearch(allItems, search, (item) => [
        item.title,
        item.description,
        item.requestedBy,
        item.externalRef,
      ]),
    [allItems, search],
  );

  const afterTab = searching
    ? searchResults
    : activeTab === "ALL"
      ? scopedItems
      : scopedItems.filter((item) => inCategory(item, activeTab));
  const stageFiltered =
    stageFilter === "ALL" ? afterTab : afterTab.filter((item) => item.stage === stageFilter);
  // A column header sorts the list (best match stays first while searching, until one is picked).
  const filteredItems = useMemo(() => {
    if (!requestSort) return stageFiltered;
    const rank = (item: WikiIntakeItemRecord) => {
      switch (requestSort.key) {
        case "request":
          return item.title;
        case "category":
          return displayCategory(categories, item);
        case "priority":
          return ({ LOW: 0, MEDIUM: 1, HIGH: 2 } as Record<string, number>)[item.priority] ?? null;
        case "stage":
          return STAGE_ORDER.indexOf(item.stage);
        case "from":
          return item.requestedBy;
        case "updated":
          return dateValue(item.updatedAt);
      }
    };
    return sortRows(stageFiltered, rank, requestSort.dir);
  }, [stageFiltered, requestSort, categories]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedItems = filteredItems.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  // Arriving from a card's "From a request": show that request wherever it sits (dealt with, or
  // on a later page), expanded and scrolled to, once.
  const focusDone = useRef(false);
  useEffect(() => {
    if (!focusItemId || focusDone.current) return;
    const target = allItems.find((item) => item.id === focusItemId);
    if (!target) {
      focusDone.current = true;
      return;
    }
    if (!scopedItems.some((item) => item.id === focusItemId)) {
      setShowDealtWith(true);
      return;
    }
    const index = filteredItems.findIndex((item) => item.id === focusItemId);
    if (index < 0) {
      // Hidden by the category tab or the stage filter: show everything.
      setActiveTab("ALL");
      setStageFilter("ALL");
      return;
    }
    const wantPage = Math.floor(index / PAGE_SIZE) + 1;
    if (wantPage !== currentPage) {
      setPage(wantPage);
      return;
    }
    focusDone.current = true;
    requestAnimationFrame(() =>
      document.querySelector(`[data-request-row="${CSS.escape(focusItemId)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  }, [focusItemId, allItems, scopedItems, filteredItems, currentPage]);
  const busy = createInternal.isPending || createPublic.isPending;
  const uploadingImage = uploadImageInternal.isPending || uploadImagePublic.isPending;

  /** Stages actually present, so the filter never offers an empty bucket.
   *  ⚠️ Derived from `afterTab` — the exact set the stage filter is applied to — NOT
   *  from `allItems`. Read from `allItems` this offered "Closed" whenever the client
   *  had any dealt-with request, while `scopedItems` drops CLOSED unless "Dealt with"
   *  is on (the default is off), and `deriveRequestStage` returns CLOSED only for that
   *  status. So the two sets were exactly complementary and picking it always landed on
   *  "Nothing at 'Closed' right now." The current selection is kept in the list even if
   *  nothing matches it any more, or the `<select>` would render a value it has no
   *  option for and read as blank. */
  const stagesPresent = STAGE_ORDER.filter(
    (stage) => stage === stageFilter || afterTab.some((i) => i.stage === stage),
  );
  /** ⚠️ The selection is a Set of ids that is NOT pruned when an item disappears (a
   *  delete, a filter change, a refetch), so `selected.size` overcounts and can be
   *  non-zero with nothing real behind it — a batch bar reading "1 selected" whose
   *  every button is a silent no-op. Everything user-facing counts `selectedRows`. */
  const selectedRows = allItems.filter((item) => selected.has(item.id));
  const selectedCount = selectedRows.length;
  const allVisibleSelected =
    pagedItems.length > 0 && pagedItems.every((item) => selected.has(item.id));

  function imageSrc(itemId: string, opts: { thumb?: boolean } = {}) {
    const qs = opts.thumb ? "?thumb=1" : "";
    return isInternal
      ? `/api/clients/${slug}/wiki/intake-items/${itemId}/image${qs}`
      : `/api/wiki/${token}/intake-items/${itemId}/image${qs}`;
  }

  function toggleRow(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // The New request popup (opened from the page header).
  const [logOpen, setLogOpen] = useState(false);

  async function submit() {
    setError(null);
    // Only the categoryId is sent — the server derives the underlying type from
    // it, so the client's wording and the board's behaviour can't drift apart.
    // A long title is moved, not refused: the first sentence becomes the title and the
    // full text leads the description. See `fitRequestTitle`.
    const fitted = fitRequestTitle(title, description);
    const payload = {
      categoryId,
      priority,
      title: fitted.title,
      description: fitted.description,
      label: label || null,
      device: device.trim() || null,
      osVersion: osVersion.trim() || null,
    };
    if (!payload.title) {
      setError("Add a short title first.");
      return;
    }
    try {
      const created = isInternal
        ? await createInternal.mutateAsync(payload)
        : await createPublic.mutateAsync(payload);
      // The request is in from here on, so a screenshot that won't upload must not read as "not
      // sent": sending it again would be refused as a duplicate.
      let saved = created;
      if (image) {
        try {
          saved = isInternal
            ? await uploadImageInternal.mutateAsync({ id: created.id, file: image })
            : await uploadImagePublic.mutateAsync({ id: created.id, file: image });
        } catch (err) {
          errorToast(
            "Your request is in, but the screenshot didn't upload",
            `${err instanceof Error ? `${err.message} ` : ""}Open the request to add it in a reply.`,
          );
        }
      }
      if (!isInternal) setLocalItems((prev) => [saved, ...prev]);
      setTitle("");
      setDescription("");
      setLogOpen(false);
      setPriority("MEDIUM");
      setCategoryId(categories[0]?.id ?? "FEEDBACK");
      setLabel("");
      setDevice("");
      setOsVersion("");
      setImage(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit this item.");
    }
  }

  /** Throws on failure — RequestThread shows the error under its own composer. */
  async function postComment(
    itemId: string,
    body: string,
    mentionIds: string[],
    image: File | null,
  ): Promise<string | void> {
    // The screenshot goes up WITH the reply, in one request: the server can then accept
    // a screenshot-only reply, and a failed upload fails the whole post (the composer
    // keeps the draft and the file) rather than leaving a half-posted reply behind.
    const comment = isInternal
      ? await addCommentInternal.mutateAsync({ itemId, body, mentionIds, image })
      : await addCommentPublic.mutateAsync({ itemId, body, mentionIds, image });
    if (!isInternal) {
      setLocalItems((prev) =>
        prev.map((i) => (i.id === itemId ? { ...i, comments: [...(i.comments ?? []), comment] } : i)),
      );
    }
  }

  /** The shared page holds its own copy of the list — patch it from the server's record. */
  function replaceLocalComment(itemId: string, comment: WikiIntakeCommentRecord) {
    if (isInternal) return;
    setLocalItems((prev) =>
      prev.map((i) =>
        i.id === itemId ? { ...i, comments: (i.comments ?? []).map((c) => (c.id === comment.id ? comment : c)) } : i,
      ),
    );
  }

  async function editComment(itemId: string, commentId: string, body: string, mentionIds: string[]) {
    replaceLocalComment(itemId, await editCommentMutation.mutateAsync({ itemId, commentId, body, mentionIds }));
  }

  async function deleteComment(itemId: string, commentId: string) {
    replaceLocalComment(itemId, await deleteCommentMutation.mutateAsync({ itemId, commentId }));
  }

  function commentImageSrc(itemId: string, commentId: string, opts: { thumb?: boolean } = {}) {
    return wikiIntakeCommentImageSrc(commentScope, itemId, commentId, opts);
  }

  /**
   * ⚠️ Every internal mutation goes through one of these two.
   *
   * None of the intake hooks defines an `onError`, so a bare `void x.mutateAsync(…)`
   * is an unhandled rejection with no UI consequence whatsoever: the row does not
   * change, nothing says why, and the obvious response is to click again. Delete was
   * the worst of it — the `setConfirmDeleteId(null)` after an `await` never ran, so a
   * failed delete left the row stuck on "Delete permanently?" forever.
   *
   * The PUBLIC half of this component already did this correctly and rendered into
   * `rowError`; the internal half simply never adopted it. These exist so a call site
   * cannot forget again.
   */
  async function runRowAction(id: string, fallback: string, fn: () => Promise<unknown>) {
    setRowError(null);
    try {
      await fn();
      return true;
    } catch (err) {
      setRowError({ id, message: err instanceof Error ? err.message : fallback });
      return false;
    }
  }

  /** Batch equivalent. Reports which row stopped the run rather than a bare failure:
   *  a partial batch is the confusing case, so it has to name where it got to. */
  async function runBatch(fallback: string, fn: () => Promise<void>) {
    setBatchError(null);
    setBatchBusy(true);
    try {
      await fn();
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : fallback);
    } finally {
      setBatchBusy(false);
    }
  }

  async function copySelected() {
    const text = requestsAsTsv(selectedRows.length ? selectedRows : filteredItems, categories);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* Clipboard denied (insecure context, or the user said no) — the button
         simply doesn't confirm. Nothing was lost and nothing needs undoing. */
    }
  }

  /**
   * ⚠️ These run row-by-row, so a mid-run failure leaves a PARTIAL result. The rows
   * that did succeed keep their selection cleared out from under them if we blanket
   * `setSelected(new Set())` regardless — so the selection is only cleared for rows
   * that actually completed, leaving the failed ones ticked and ready to retry.
   */
  async function batchSetStatus(status: "CLOSED" | "NEW") {
    // What each closed request was before, so Undo can put it back exactly (see setDealtWith).
    const closed: { id: string; before: WikiIntakeItemRecord["status"] }[] = [];
    await runBatch("Could not update every request.", async () => {
      const done: string[] = [];
      try {
        for (const item of selectedRows) {
          if (item.status !== status) {
            await updateItem.mutateAsync({ id: item.id, data: { status } });
            if (status === "CLOSED") closed.push({ id: item.id, before: item.status });
          }
          done.push(item.id);
        }
      } finally {
        dropFromSelection(done);
      }
    });
    // Offered even after a partial batch: the ones that did close can still come back.
    if (closed.length > 0) {
      undoToast(
        `${closed.length} request${closed.length === 1 ? "" : "s"} marked dealt with`,
        async () => {
          for (const c of closed) await updateItem.mutateAsync({ id: c.id, data: { status: c.before } });
        },
        { variant: "success" },
      );
    }
  }

  /**
   * Mark one request dealt with, or reopen it.
   *
   * Closing offers Undo, and Undo restores the status the request HAD — not NEW, which is
   * what the Reopen button sets. A PROMOTED or TRIAGED request reopened as NEW would lose
   * its place, so "undo" and "reopen" are deliberately different operations. The PATCH
   * route accepts any status, so this is the exact inverse of the close.
   */
  async function setDealtWith(item: WikiIntakeItemRecord) {
    if (item.status === "CLOSED") {
      await runRowAction(item.id, "Could not update that request.", () =>
        updateItem.mutateAsync({ id: item.id, data: { status: "NEW" } }),
      );
      return;
    }
    const before = item.status;
    const ok = await runRowAction(item.id, "Could not update that request.", () =>
      updateItem.mutateAsync({ id: item.id, data: { status: "CLOSED" } }),
    );
    if (ok) {
      undoToast("Request marked dealt with", () => updateItem.mutateAsync({ id: item.id, data: { status: before } }), {
        description: item.title,
        variant: "success",
      });
    }
  }

  async function batchPromote() {
    await runBatch("Could not create every task.", async () => {
      const done: string[] = [];
      try {
        for (const item of selectedRows) {
          // Already on the board — promoting again is a no-op server-side, but skipping
          // it here keeps the progress honest and saves a round trip per row.
          if (!item.taskId) await promoteItem.mutateAsync({ id: item.id });
          done.push(item.id);
        }
      } finally {
        dropFromSelection(done);
      }
    });
  }

  async function batchDelete() {
    await runBatch("Could not delete every request.", async () => {
      const done: string[] = [];
      try {
        for (const item of selectedRows) {
          await deleteItem.mutateAsync(item.id);
          done.push(item.id);
        }
        setConfirmBatchDelete(false);
      } finally {
        dropFromSelection(done);
      }
    });
  }

  function dropFromSelection(ids: string[]) {
    if (ids.length === 0) return;
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
  }

  /**
   * Column layout.
   *
   * Below `md` the table collapses to TWO columns — the request and its stage — and the
   * rest of each row's data moves onto a mono sub-line under the title. That is why there
   * is no `min-w` until `md`: on a phone nothing overflows, so there is nothing to scroll
   * sideways to reach. From `md` up, the full grid needs ~700px of fixed columns before
   * the title gets a pixel, so it scrolls rather than reflows (docs/mobile-playbook.md).
   *
   * ⚠️ This section renders inside `.widget-card`, which is `overflow: hidden`. A child
   * wider than the card with no scroller of its own is not merely off-screen, it is
   * UNREACHABLE — and a page-overflow check reports clean while it happens (CLAUDE.md
   * §45.2). The header row and the rows share ONE scroller so their columns stay in step.
   */
  const gridCls = isInternal
    ? "grid grid-cols-[1fr_112px] md:grid-cols-[20px_1fr_104px_74px_112px_104px_78px_96px] items-center gap-x-3 px-3"
    : "grid grid-cols-[1fr_112px] md:grid-cols-[1fr_104px_74px_112px_104px_78px] items-center gap-x-3 px-3";
  // 940px, not the ~700px the columns strictly need: at the tighter figure the 1fr title
  // is squeezed to ~120px and every request ellipses, which defeats the point of scrolling.
  const scrollInner = "md:min-w-[940px]";
  const headCell =
    "hidden md:block text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-4)]";

  return (
    <div className="space-y-4">
      {/* Logging a request is the page's main action, so it sits in the shared header and opens
          the house popup (wiki page-actions standard, CLAUDE.md §138). The form itself is the
          same one-line-first form: title, Enter to file, everything optional behind "More fields". */}
      <WikiPageActions>
        <button
          type="button"
          onClick={() => setLogOpen(true)}
          className="app-button app-button-primary app-button-sm inline-flex items-center gap-1.5"
        >
          <PlusIcon className="h-4 w-4" />
          New request
        </button>
      </WikiPageActions>
      <Modal open={logOpen} onClose={() => setLogOpen(false)} title="New request" panelClassName="app-dialog-fixed w-full max-w-xl">
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && !uploadingImage) void submit();
          }}
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            <div>
              <label htmlFor="req-title" className={formLabel}>What do you need?</label>
              <input
                id="req-title"
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="One line is enough"
                className={`${formInput} mt-1`}
              />
              {/* Said before they press Add, so nothing about the save is a surprise. */}
              {title.trim().length > REQUEST_MAX_TITLE && (
                <p className="mt-1 text-[12px] text-[var(--text-3)]">
                  That&rsquo;s longer than a title. We&rsquo;ll use the first sentence as the title and keep
                  everything you wrote in the details.
                </p>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="req-category" className={formLabel}>Category</label>
                <select id="req-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Category" className={`${formSelect} mt-1`}>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="req-priority" className={formLabel}>Priority</label>
                <select id="req-priority" value={priority} onChange={(e) => setPriority(e.target.value as Priority)} aria-label="Priority" className={`${formSelect} mt-1`}>
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                </select>
              </div>
            </div>
            {/* There is deliberately no "Requested by" field: every route into this form is
                signed in, so the submitter is stamped server-side (resolveRequestedBy). */}
            <div>
              <label htmlFor="req-details" className={formLabel}>Details <span className="font-normal text-[var(--text-4)]">(optional)</span></label>
              <textarea
                id="req-details"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What happened, what should change, or any helpful context"
                rows={4}
                className={`${formInput} mt-1 resize-y py-2.5 leading-relaxed`}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                {/* The same taxonomy the task board uses, so a promoted request arrives categorised. */}
                <label htmlFor="req-label" className={formLabel}>Label</label>
                <select id="req-label" value={label} onChange={(e) => setLabel(e.target.value as DevLabel | "")} aria-label="Label" className={`${formSelect} mt-1`}>
                  <option value="">None</option>
                  {DEV_LABELS.map((value) => (
                    <option key={value} value={value}>
                      {DEV_LABEL_LABEL[value]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="req-device" className={formLabel}>Device</label>
                <input id="req-device" value={device} onChange={(e) => setDevice(e.target.value)} placeholder="e.g. iPhone 15" className={`${formInput} mt-1`} />
              </div>
              <div>
                <label htmlFor="req-os" className={formLabel}>OS version</label>
                <input id="req-os" value={osVersion} onChange={(e) => setOsVersion(e.target.value)} placeholder="e.g. iOS 18.1" className={`${formInput} mt-1`} />
              </div>
            </div>
            {/* Screenshot: optional, attached after the request is created. */}
            <div>
              <p className={formLabel}>Screenshot <span className="font-normal text-[var(--text-4)]">(optional)</span></p>
              <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => setImage(e.target.files?.[0] ?? null)} />
              {image ? (
                <div className="mt-1 flex items-center gap-2 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2">
                  <PhotoIcon className="h-4 w-4 shrink-0 text-[var(--text-3)]" />
                  <span className="min-w-0 flex-1 truncate text-sm text-[var(--text-2)]" title={image.name}>
                    {image.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setImage(null);
                      if (fileInputRef.current) fileInputRef.current.value = "";
                    }}
                    aria-label="Remove image"
                    className="shrink-0 text-[var(--text-4)] transition hover:text-[var(--text-2)]"
                  >
                    <XMarkIcon className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-1 flex w-full items-center justify-center gap-2 rounded-[8px] border border-dashed border-[var(--border-2)] px-3 py-4 text-sm text-[var(--text-3)] transition hover:border-[var(--brand-500)] hover:text-[var(--text-1)]"
                >
                  <PhotoIcon className="h-4 w-4" />
                  Attach a screenshot
                </button>
              )}
            </div>
            {error && <p className="text-sm text-[var(--danger-500)]">{error}</p>}
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-1)] px-5 py-3">
            <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setLogOpen(false)}>
              Cancel
            </button>
            <button type="submit" disabled={busy || uploadingImage} className="app-button app-button-primary app-button-sm inline-flex items-center gap-1.5">
              <PlusIcon className="h-4 w-4" />
              {uploadingImage ? "Uploading…" : busy ? "Adding…" : "Add request"}
            </button>
          </div>
        </form>
      </Modal>

      {/* ── 02 // REQUESTS ─────────────────────────────────────────────────── */}
      <section className="widget-card">
        <div className="widget-header">
          <span className="widget-header__label" style={{ fontFamily: MONO }}>
            <span className="widget-header__label--number">{num(0)}</span>
            {" // REQUESTS"}
          </span>
          {filteredItems.length > 0 && (
            <span className="text-[11px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
              {filteredItems.length} ITEM{filteredItems.length === 1 ? "" : "S"}
            </span>
          )}
        </div>

        {/* Filters — category tabs, stage, search, dealt-with. */}
        <div className="space-y-2.5 border-b border-[var(--border-1)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {[{ id: "ALL", label: "All" }, ...categories].map((tab) => {
              const count =
                tab.id === "ALL"
                  ? scopedItems.length
                  : scopedItems.filter((item) => inCategory(item, tab.id)).length;
              const active = !searching && activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => selectTab(tab.id)}
                  title={tab.label}
                  className={[
                    "rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition",
                    active
                      ? "bg-[var(--text-1)] text-[var(--surface-0)]"
                      : "border border-[var(--border-2)] text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]",
                  ].join(" ")}
                >
                  {tab.label}{" "}
                  <span className={active ? "opacity-70" : "text-[var(--text-4)]"}>{count}</span>
                </button>
              );
            })}
            {/* Dealt-with toggle. Rendered only when there is something to reveal, or
                while it's on so it can be switched back off. Nothing is deleted: the
                count states exactly how much is hidden. */}
            {dealtWithCount > 0 || showDealtWith ? (
              <button
                type="button"
                aria-pressed={showDealtWith}
                onClick={() => {
                  setShowDealtWith((v) => !v);
                  setPage(1);
                }}
                title={
                  showDealtWith
                    ? "Hide requests already dealt with"
                    : "Show requests already dealt with"
                }
                className={[
                  "rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition",
                  showDealtWith
                    ? "bg-[var(--text-2)] text-[var(--surface-0)]"
                    : "border border-[var(--border-2)] text-[var(--text-4)] hover:bg-[var(--surface-1)]",
                ].join(" ")}
              >
                Dealt with{" "}
                <span className={showDealtWith ? "opacity-70" : "text-[var(--text-4)]"}>
                  {dealtWithCount}
                </span>
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Stage filter — the new axis, and the one a client actually scans for
                ("what's being worked on?"). Only offers stages that exist. */}
            {stagesPresent.length > 1 && (
              <select
                value={stageFilter}
                onChange={(e) => {
                  setStageFilter(e.target.value as RequestStage | "ALL");
                  setPage(1);
                }}
                aria-label="Filter by stage"
                className="app-select-compact w-full sm:w-[168px]"
              >
                <option value="ALL">Any stage</option>
                {stagesPresent.map((stage) => (
                  <option key={stage} value={stage}>
                    {STAGE_LABEL[stage]}
                  </option>
                ))}
              </select>
            )}
            <div className="relative min-w-0 flex-1 sm:max-w-[240px]">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-4)]" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Find any request…"
                aria-label="Search every request"
                className="app-input-compact w-full pl-8 pr-7"
              />
              {searching && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-[4px] p-0.5 text-[var(--text-4)] transition hover:text-[var(--text-1)]"
                >
                  <XMarkIcon className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {/* Import — internal only. A client pasting a sheet into their own wiki is
                not a thing anyone asked for, and it would bypass the per-client quota
                the public intake path is metered by. */}
            {isInternal && (
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                title="Import requests from a spreadsheet — paste, or a .csv/.tsv file"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-3)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
              >
                <ArrowUpTrayIcon className="h-3.5 w-3.5" />
                Import
              </button>
            )}
            <button
              type="button"
              onClick={() => void copySelected()}
              disabled={filteredItems.length === 0}
              title="Copy as tab-separated rows — pastes into Sheets or Excel as real columns"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-3)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)] disabled:opacity-40"
            >
              <ClipboardDocumentIcon className="h-3.5 w-3.5" />
              {copied ? "Copied" : selectedCount > 0 ? `Copy ${selectedCount}` : "Copy"}
            </button>
          </div>

          {searching && (
            <p
              className="text-[11px] uppercase tracking-[0.06em] text-[var(--text-4)]"
              style={{ fontFamily: MONO }}
            >
              {filteredItems.length} match{filteredItems.length === 1 ? "" : "es"} across all{" "}
              {allItems.length} requests
            </p>
          )}
        </div>

        {filteredItems.length === 0 ? (
          <p className="p-8 text-center text-sm text-[var(--text-4)]">
            {searching
              ? `No request matches “${search.trim()}” — searched all ${allItems.length}.`
              : !showDealtWith && dealtWithCount > 0 && allItems.length === dealtWithCount
                ? `Nothing outstanding — ${dealtWithCount} request${dealtWithCount === 1 ? "" : "s"} dealt with.`
                : stageFilter !== "ALL"
                  ? `Nothing at “${STAGE_LABEL[stageFilter]}” right now.`
                  : activeTab === "ALL"
                    ? "No bugs, feedback, or requests yet."
                    : `No ${(categories.find((c) => c.id === activeTab)?.label ?? activeTab).toLowerCase()} items yet.`}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <div className={scrollInner}>
              {/* Column header — inside the SAME scroller as the rows, or the two
                  desync the moment anyone scrolls sideways. */}
              <div
                className={`${gridCls} border-b border-[var(--border-1)] py-2`}
                style={{ fontFamily: MONO }}
              >
                {isInternal && (
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={() =>
                      setSelected(
                        allVisibleSelected ? new Set() : new Set(pagedItems.map((i) => i.id)),
                      )
                    }
                    aria-label={allVisibleSelected ? "Deselect all" : "Select all on this page"}
                    className="hidden h-3.5 w-3.5 rounded-[3px] border-[var(--border-2)] accent-[var(--brand-700)] md:block"
                  />
                )}
                <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-4)]">
                  <SortButton label="Request" k="request" sort={requestSort} onSort={sortRequestsFromPageOne} />
                </span>
                <span className={headCell}>
                  <SortButton label="Category" k="category" sort={requestSort} onSort={sortRequestsFromPageOne} />
                </span>
                <span className={headCell}>
                  <SortButton label="Priority" k="priority" sort={requestSort} onSort={sortRequestsFromPageOne} />
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-4)]">
                  <SortButton label="Stage" k="stage" sort={requestSort} onSort={sortRequestsFromPageOne} />
                </span>
                <span className={headCell}>
                  <SortButton label="From" k="from" sort={requestSort} onSort={sortRequestsFromPageOne} />
                </span>
                <span className={headCell}>
                  <SortButton label="Updated" k="updated" sort={requestSort} onSort={sortRequestsFromPageOne} />
                </span>
                {isInternal && <span className={headCell} />}
              </div>

              <div className="divide-y divide-[var(--border-1)]">
                {pagedItems.map((item) => {
                  // Guard rather than trust `comments` is present — same principle as
                  // the server-side Json-column guards.
                  const itemComments = item.comments ?? [];
                  const isOpen = expanded.has(item.id);
                  const isSelected = selected.has(item.id);
                  // A promoted request whose task can no longer be found. The stage
                  // already reads conservatively; internally it is worth saying why.
                  const taskMissing = item.status === "PROMOTED" && !item.taskStatus;
                  return (
                    <div
                      key={item.id}
                      // A stable hook for the render tests: the rows used to be <article>
                      // elements and a test counting those silently counted zero once they
                      // became grid rows. Naming the seam means it can't drift again.
                      data-request-row={item.id}
                      className={isSelected ? "bg-[var(--surface-brand)]" : ""}
                    >
                      <div className={`${gridCls} py-2.5 transition hover:bg-[var(--surface-1)]`}>
                        {isInternal && (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(item.id)}
                            aria-label={`Select ${item.title}`}
                            className="hidden h-3.5 w-3.5 rounded-[3px] border-[var(--border-2)] accent-[var(--brand-700)] md:block"
                          />
                        )}

                        {/* Request — the whole cell is the expand control. */}
                        <button
                          type="button"
                          onClick={() => toggleRow(item.id)}
                          aria-expanded={isOpen}
                          className="flex min-w-0 items-start gap-1.5 text-left"
                        >
                          <ChevronRightIcon
                            className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-4)] transition-transform ${isOpen ? "rotate-90" : ""}`}
                          />
                          <span className="min-w-0">
                            {/* Both of these truncate, so both carry a `title`. Truncated
                                text with no title and no scroller is a TRUNCATED defect
                                under audit:clipping — and here it is not pedantry: at
                                375px the sub-line really does cut off mid-name, measured. */}
                            <span
                              title={item.title}
                              className="flex min-w-0 items-center gap-1 text-[13px] font-semibold text-[var(--text-1)]"
                            >
                              {item.type === "BUG" ? (
                                <BugAntIcon className="h-3.5 w-3.5 shrink-0 text-red-600" aria-label="Bug" data-request-bug />
                              ) : null}
                              <span className="truncate">{item.title}</span>
                            </span>
                            {/* Below md there are no Category/Priority/From/Updated
                                columns, so their values ride here instead. */}
                            <span
                              title={`${displayCategory(categories, item)} · ${item.priority}${
                                item.requestedBy ? ` · ${item.requestedBy}` : ""
                              } · updated ${fmtDate(item.updatedAt)}`}
                              className="mt-0.5 block truncate text-[11px] text-[var(--text-4)] md:hidden"
                              style={{ fontFamily: MONO }}
                            >
                              {displayCategory(categories, item)} · {item.priority}
                              {item.requestedBy ? ` · ${item.requestedBy}` : ""} ·{" "}
                              {fmtDate(item.updatedAt)}
                            </span>
                            {onPlan(item) ? (
                              <span
                                className="mr-2 mt-0.5 inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.08em] text-[var(--brand-700)]"
                                style={{ fontFamily: MONO }}
                              >
                                <RectangleStackIcon className="h-3 w-3" aria-hidden />
                                On the plan
                              </span>
                            ) : null}
                            {releaseLabel(item.releaseId ?? null) ? (
                              <span
                                data-request-release={item.releaseId}
                                className="mr-2 mt-0.5 inline-flex items-center rounded-[4px] border border-[var(--border-2)] px-1 text-[10px] tracking-[0.04em] text-[var(--text-2)]"
                                style={{ fontFamily: MONO }}
                              >
                                {releaseLabel(item.releaseId ?? null)}
                              </span>
                            ) : null}
                            {itemComments.length > 0 && (
                              <span className="mt-0.5 hidden items-center gap-1 text-[11px] text-[var(--text-4)] md:inline-flex">
                                <ChatBubbleLeftIcon className="h-3 w-3" />
                                {itemComments.length}
                              </span>
                            )}
                          </span>
                        </button>

                        {/* Chip cells are flex, not block. A truncated chip is an
                            inline-block with overflow hidden, and CSS puts THAT box's
                            baseline at its bottom edge — so in a block cell the BUG and
                            NEW chips rode a few pixels above the untruncated MEDIUM one.
                            Centring in a flex box takes the baseline out of it. */}
                        <div className="hidden min-w-0 items-center md:flex" style={{ fontFamily: MONO }}>
                          {/* A client's own category can run to "Quick Design fix (V1)",
                              which does not fit 104px — truncated, so it needs a title. */}
                          <span
                            title={displayCategory(categories, item)}
                            className="inline-block max-w-full truncate rounded-[4px] bg-[var(--surface-brand)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--brand-700)]"
                          >
                            {displayCategory(categories, item)}
                          </span>
                        </div>

                        <div className="hidden min-w-0 items-center md:flex" style={{ fontFamily: MONO }}>
                          <span
                            className={`inline-block rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] ${PRIORITY_STYLE[item.priority as Priority]}`}
                          >
                            {item.priority}
                          </span>
                        </div>

                        {/* Stage — the column this whole rework exists for. It follows
                            the linked task's board column, so a client sees a request
                            move from Scheduled to In progress to Done without anybody
                            telling them. */}
                        <div className="flex min-w-0 items-center">
                          <StageChip
                            stage={item.stage}
                            title={
                              taskMissing && isInternal
                                ? "This request was promoted, but its task can no longer be found — it was probably deleted from the board."
                                : undefined
                            }
                          />
                        </div>

                        <span
                          className="hidden truncate text-[12px] text-[var(--text-3)] md:block"
                          style={{ fontFamily: MONO }}
                          title={item.requestedBy ?? undefined}
                        >
                          {item.requestedBy ?? "—"}
                        </span>

                        <span
                          className="hidden text-[12px] text-[var(--text-3)] md:block"
                          style={{ fontFamily: MONO }}
                          title={`Logged ${fmtDate(item.createdAt)}`}
                        >
                          {fmtDate(item.updatedAt)}
                        </span>

                        {isInternal && (
                          <div className="hidden justify-end gap-1 md:flex">
                            {!item.taskId ? (
                              <button
                                type="button"
                                disabled={promoteItem.isPending}
                                onClick={() =>
                                  void runRowAction(item.id, "Could not create that task.", () =>
                                    promoteItem.mutateAsync({ id: item.id }),
                                  )
                                }
                                title="Create a task on the delivery board from this request"
                                aria-label={`Create a task from ${item.title}`}
                                className="rounded-[6px] border border-[var(--border-2)] p-1.5 text-[var(--text-3)] transition hover:bg-[var(--surface-1)] hover:text-[var(--brand-700)] disabled:opacity-60"
                              >
                                {promoteItem.isPending && promoteItem.variables?.id === item.id ? (
                                  <Spinner size="md" label="Creating task" />
                                ) : (
                                  <SquaresPlusIcon className="h-4 w-4" />
                                )}
                              </button>
                            ) : (
                              <a
                                href={`/app/portal/${slug}/tasks`}
                                title="Open the delivery board"
                                aria-label={`Open the board for ${item.title}`}
                                className="rounded-[6px] border border-[var(--border-2)] p-1.5 text-[var(--text-3)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
                              >
                                <ArrowTopRightOnSquareIcon className="h-4 w-4" />
                              </a>
                            )}
                            {/* "Close" alone read as though it might close the task too.
                                It doesn't — it only files the request as dealt with. */}
                            <button
                              type="button"
                              title={
                                item.status === "CLOSED"
                                  ? "Put this request back on the open list."
                                  : "Files the request as dealt with. Any task already created from it is not affected."
                              }
                              aria-label={
                                item.status === "CLOSED"
                                  ? `Reopen ${item.title}`
                                  : `Mark ${item.title} dealt with`
                              }
                              onClick={() => void setDealtWith(item)}
                              className="rounded-[6px] border border-[var(--border-2)] p-1.5 text-[var(--text-3)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
                            >
                              {/* Create task is the stack-plus beside this one. Both
                                  used to be the same tick-in-a-circle, so the row showed
                                  two identical buttons doing different things — and the
                                  reopen glyph was a rotated plus, which reads as delete. */}
                              {item.status === "CLOSED" ? (
                                <ArrowUturnLeftIcon className="h-4 w-4" />
                              ) : (
                                <CheckIcon className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                        )}
                      </div>

                      {/* ── Expanded detail ─────────────────────────────────────
                          Two columns from lg: what was asked and the conversation
                          about it on the left, the facts and the actions on the right.
                          Before this, the facts were a stray mono "Logged … by …" line
                          and the only action was a trash can floating on its own,
                          with nothing to say whose request it was or what else you
                          could do with it. */}
                      {isOpen && (
                        <div className="border-t border-[var(--border-2)] bg-[var(--surface-1)] px-4 py-4 md:px-6">
                          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
                            <div className="min-w-0 space-y-4">
                              {/* What was asked. */}
                              {editingId === item.id ? (
                                <div className="space-y-2.5 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] p-3">
                                  <input
                                    value={editDraft.title}
                                    onChange={(e) =>
                                      setEditDraft((d) => ({ ...d, title: e.target.value }))
                                    }
                                    placeholder="Short title"
                                    aria-label="Request title"
                                    className="app-input"
                                  />
                                  <textarea
                                    value={editDraft.description}
                                    onChange={(e) =>
                                      setEditDraft((d) => ({ ...d, description: e.target.value }))
                                    }
                                    rows={3}
                                    placeholder="What happened, what should change, or any helpful context…"
                                    aria-label="Request detail"
                                    className="app-input resize-y py-2.5 leading-relaxed"
                                  />
                                  <div className="flex flex-wrap items-center gap-2">
                                    <select
                                      value={editDraft.priority}
                                      onChange={(e) =>
                                        setEditDraft((d) => ({
                                          ...d,
                                          priority: e.target.value as Priority,
                                        }))
                                      }
                                      aria-label="Priority"
                                      className="app-select-compact w-auto"
                                    >
                                      <option value="LOW">Low priority</option>
                                      <option value="MEDIUM">Medium priority</option>
                                      <option value="HIGH">High priority</option>
                                    </select>
                                    <button
                                      type="button"
                                      disabled={updatePublic.isPending || !editDraft.title.trim()}
                                      onClick={async () => {
                                        setRowError(null);
                                        try {
                                          const fitted = fitRequestTitle(
                                            editDraft.title,
                                            editDraft.description,
                                          );
                                          const saved = await updatePublic.mutateAsync({
                                            id: item.id,
                                            patch: {
                                              title: fitted.title,
                                              description: fitted.description,
                                              priority: editDraft.priority,
                                            },
                                          });
                                          setLocalItems((prev) =>
                                            prev.map((i) => (i.id === saved.id ? saved : i)),
                                          );
                                          setEditingId(null);
                                        } catch (err) {
                                          setRowError({
                                            id: item.id,
                                            message:
                                              err instanceof Error
                                                ? err.message
                                                : "Could not save that change.",
                                          });
                                        }
                                      }}
                                      className="rounded-[6px] bg-[var(--brand-600)] px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-[var(--brand-700)] disabled:opacity-60"
                                    >
                                      {updatePublic.isPending ? "Saving…" : "Save changes"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingId(null);
                                        setRowError(null);
                                      }}
                                      className="px-1 text-[12px] text-[var(--text-4)] transition hover:text-[var(--text-1)]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="space-y-3">
                                  {/* The full title — the row truncates it, and a request
                                      is often a whole sentence. */}
                                  <p className="whitespace-pre-wrap break-words text-[14px] font-semibold leading-snug text-[var(--text-1)]">
                                    {item.title}
                                  </p>
                                  {item.description ? (
                                    <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-[var(--text-2)]">
                                      {item.description}
                                    </p>
                                  ) : (
                                    <p className="text-[12px] text-[var(--text-4)]">No further detail was added.</p>
                                  )}
                                </div>
                              )}

                              {(item.externalUrl || item.attachmentUrls.length > 0 || item.hasImage) && (
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                  {item.hasImage ? (
                                    <button
                                      type="button"
                                      onClick={() => setViewingImageSrc(imageSrc(item.id))}
                                      title="View screenshot"
                                      className="block overflow-hidden rounded-[6px] border border-[var(--border-2)]"
                                    >
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={imageSrc(item.id, { thumb: true })}
                                        alt={item.imageFilename ?? "Attached screenshot"}
                                        className="h-16 w-16 object-cover transition hover:opacity-90"
                                      />
                                    </button>
                                  ) : null}
                                  {/* Links sent by the intake API — the reason a client
                                      sends one is so the team can open the item in their
                                      own tracker. Their URLs, so new tab + noreferrer. */}
                                  {item.externalUrl ? (
                                    <a
                                      href={item.externalUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--brand-700)] transition hover:text-[var(--brand-800)]"
                                    >
                                      <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
                                      {item.externalRef ? `Open ${item.externalRef}` : "Open in their tracker"}
                                    </a>
                                  ) : null}
                                  {item.attachmentUrls.map((url, i) => (
                                    <a
                                      key={url}
                                      href={url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[12px] text-[var(--text-3)] underline decoration-dotted underline-offset-2 transition hover:text-[var(--text-1)]"
                                    >
                                      <PaperClipIcon className="h-3.5 w-3.5" />
                                      Attachment {i + 1}
                                    </a>
                                  ))}
                                </div>
                              )}

                              <RequestThread
                                itemTitle={item.title}
                                comments={itemComments}
                                mentionables={mentionables.data}
                                mentionablesLoading={mentionables.isLoading}
                                onOpen={() => setWantMentionables(true)}
                                onPost={(body, mentionIds, image) => postComment(item.id, body, mentionIds, image)}
                                onEdit={(commentId, body, mentionIds) => editComment(item.id, commentId, body, mentionIds)}
                                onDelete={(commentId) => deleteComment(item.id, commentId)}
                                imageSrc={(commentId, opts) => commentImageSrc(item.id, commentId, opts)}
                                onViewImage={setViewingImageSrc}
                              />
                            </div>

                            {/* ── Details + actions ─────────────────────────────── */}
                            <aside
                              aria-label="Request details"
                              className="h-fit overflow-hidden rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)]"
                            >
                              <dl className="divide-y divide-[var(--border-1)] text-[12px]">
                                {(
                                  [
                                    ["Stage", <StageChip key="s" stage={item.stage} />],
                                    ["Category", displayCategory(categories, item)],
                                    ["Priority", item.priority.charAt(0) + item.priority.slice(1).toLowerCase()],
                                    releases.length > 0 || item.releaseId
                                      ? ([
                                          "Release",
                                          canSetRelease(item) && releases.length > 0 ? (
                                            <select
                                              key="rel"
                                              value={item.releaseId && releaseById.has(item.releaseId) ? item.releaseId : ""}
                                              disabled={savingReleaseId === item.id}
                                              onChange={(e) => void setItemRelease(item, e.target.value || null)}
                                              aria-label="Release"
                                              title={releaseOptionLabel(item.releaseId ?? null)}
                                              data-request-release-picker
                                              className="app-select-compact app-select-chevron !min-h-0 h-8 w-full truncate pl-2.5 pr-8 text-[16px] sm:text-[12px]"
                                            >
                                              <option value="">No release</option>
                                              {releases.map((r) => (
                                                <option key={r.id} value={r.id}>
                                                  {releaseOptionLabel(r.id)}
                                                </option>
                                              ))}
                                            </select>
                                          ) : (
                                            (releaseLabel(item.releaseId ?? null) ?? "—")
                                          ),
                                        ] as const)
                                      : null,
                                    ["Raised by", item.requestedBy ?? "—"],
                                    [
                                      "Logged",
                                      new Date(item.createdAt).toLocaleDateString(undefined, {
                                        day: "numeric",
                                        month: "short",
                                        year: "numeric",
                                      }),
                                    ],
                                    item.label
                                      ? ["Dev label", DEV_LABEL_LABEL[item.label as DevLabel] ?? item.label]
                                      : null,
                                    item.device ? ["Device", item.device] : null,
                                    item.osVersion ? ["OS", item.osVersion] : null,
                                    item.externalRef ? ["Their ref", item.externalRef] : null,
                                  ] as const
                                )
                                  .filter((row): row is NonNullable<typeof row> => row !== null)
                                  .map(([k, v]) =>
                                    // A control can't share a row with its label in a panel this
                                    // narrow (it was clipped), so it sits on its own line beneath.
                                    typeof v !== "string" && k === "Release" ? (
                                      <div key={k} className="px-3 py-2" data-request-release-row>
                                        <dt
                                          className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-4)]"
                                          style={{ fontFamily: MONO }}
                                        >
                                          {k}
                                        </dt>
                                        <dd className="mt-1.5">{v}</dd>
                                      </div>
                                    ) : (
                                    <div key={k} className="flex items-center justify-between gap-3 px-3 py-2">
                                      <dt
                                        className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-4)]"
                                        style={{ fontFamily: MONO }}
                                      >
                                        {k}
                                      </dt>
                                      <dd
                                        className="min-w-0 truncate text-right text-[var(--text-2)]"
                                        title={typeof v === "string" ? v : undefined}
                                      >
                                        {v}
                                      </dd>
                                    </div>
                                    ),
                                  )}
                                {isInternal && taskMissing && (
                                  <p className="px-3 py-2 text-[11px] text-amber-700">
                                    Promoted, but its task can no longer be found on the board.
                                  </p>
                                )}
                              </dl>
                              {/* The hand-off, made visible (§205): the card this request became. */}
                              {onPlan(item) ? (
                                <div className="border-t border-[var(--border-2)] p-2">
                                  <button type="button" onClick={() => onOpenOnPlan!(item.taskId!)} className={sideBtn}>
                                    <RectangleStackIcon className="h-4 w-4" /> Open its card on the plan
                                  </button>
                                </div>
                              ) : null}

                              {/* Actions. Every one is a labelled button: an icon alone
                                  told you nothing until you hovered it. Destructive ones
                                  sit last, behind a rule, and confirm in place. */}
                              {(isInternal || CLIENT_EDITABLE.includes(item.status)) && (
                                <div className="space-y-1.5 border-t border-[var(--border-2)] bg-[var(--surface-1)] p-2">
                                  {isInternal ? (
                                    <>
                                      {!item.taskId ? (
                                        <button
                                          type="button"
                                          disabled={promoteItem.isPending}
                                          onClick={() =>
                                            void runRowAction(item.id, "Could not create that task.", () =>
                                              promoteItem.mutateAsync({ id: item.id }),
                                            )
                                          }
                                          className={sideBtn}
                                        >
                                          {promoteItem.isPending && promoteItem.variables?.id === item.id ? (
                                            <Spinner size="md" />
                                          ) : (
                                            <SquaresPlusIcon className="h-4 w-4" />
                                          )}{" "}
                                          Create task
                                        </button>
                                      ) : (
                                        <a href={`/app/portal/${slug}/tasks`} className={sideBtn}>
                                          <ArrowTopRightOnSquareIcon className="h-4 w-4" /> Open on the Tasks board
                                        </a>
                                      )}
                                      <button
                                        type="button"
                                        title={
                                          item.status === "CLOSED"
                                            ? "Put this request back on the open list."
                                            : "Files the request as dealt with. Any task already created from it is not affected."
                                        }
                                        onClick={() => void setDealtWith(item)}
                                        className={sideBtn}
                                      >
                                        {item.status === "CLOSED" ? (
                                          <>
                                            <ArrowUturnLeftIcon className="h-4 w-4" /> Reopen request
                                          </>
                                        ) : (
                                          <>
                                            <CheckIcon className="h-4 w-4" /> Mark dealt with
                                          </>
                                        )}
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRowError(null);
                                        setEditingId(editingId === item.id ? null : item.id);
                                        setEditDraft({
                                          title: item.title,
                                          description: item.description ?? "",
                                          priority: item.priority as Priority,
                                        });
                                      }}
                                      className={sideBtn}
                                    >
                                      <PencilSquareIcon className="h-4 w-4" />
                                      {editingId === item.id ? "Stop editing" : "Edit request"}
                                    </button>
                                  )}

                                  {/* Two-step: deleting can't be undone, and a client
                                      withdrawing loses what they wrote. */}
                                  <div className="border-t border-[var(--border-1)] pt-1.5">
                                    {confirmDeleteId === item.id ? (
                                      <div className="space-y-1.5 rounded-[6px] border border-rose-300 bg-rose-50 p-2">
                                        <p className="text-[12px] font-medium text-rose-700">
                                          {isInternal
                                            ? "Delete permanently? This can't be undone."
                                            : "Withdraw this request?"}
                                        </p>
                                        <div className="flex items-center gap-2">
                                          <button
                                            type="button"
                                            disabled={isInternal ? deleteItem.isPending : deletePublic.isPending}
                                            onClick={async () => {
                                              if (isInternal) {
                                                // ⚠️ Clear the confirm whether or not it
                                                // succeeded, or a failed delete leaves it
                                                // armed with no error.
                                                await runRowAction(
                                                  item.id,
                                                  "Could not delete that request.",
                                                  () => deleteItem.mutateAsync(item.id),
                                                );
                                              } else {
                                                try {
                                                  await deletePublic.mutateAsync(item.id);
                                                  setLocalItems((prev) => prev.filter((i) => i.id !== item.id));
                                                } catch (err) {
                                                  setRowError({
                                                    id: item.id,
                                                    message:
                                                      err instanceof Error ? err.message : "Could not withdraw that.",
                                                  });
                                                }
                                              }
                                              setConfirmDeleteId(null);
                                            }}
                                            className="inline-flex items-center gap-1.5 rounded-[6px] bg-rose-600 px-2.5 py-1 text-[12px] font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
                                          >
                                            {(isInternal ? deleteItem.isPending : deletePublic.isPending) ? (
                                              <Spinner size="xs" />
                                            ) : null}
                                            {isInternal ? "Delete" : "Withdraw"}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteId(null)}
                                            className="px-1 text-[12px] text-[var(--text-3)] transition hover:text-[var(--text-1)]"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(item.id)}
                                        title={
                                          isInternal
                                            ? "Delete this request permanently. Prefer 'Mark dealt with' — deleting can't be undone."
                                            : undefined
                                        }
                                        className={`${sideBtn} text-[var(--text-3)] hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600`}
                                      >
                                        <TrashIcon className="h-4 w-4" />
                                        {isInternal ? "Delete request" : "Withdraw request"}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}
                            </aside>
                          </div>

                          {rowError?.id === item.id && (
                            <p role="alert" className="mt-3 text-[12px] text-rose-600">
                              {rowError.message}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {filteredItems.length > PAGE_SIZE && (
          <div className="flex items-center justify-between gap-3 border-t border-[var(--border-1)] px-5 py-3">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
              className="rounded-[7px] border border-[var(--border-2)] px-3 py-1.5 text-[12px] font-semibold text-[var(--text-2)] transition hover:bg-[var(--surface-1)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Previous
            </button>
            <span className="text-[11px] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
              PAGE {currentPage} OF {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage(currentPage + 1)}
              className="rounded-[7px] border border-[var(--border-2)] px-3 py-1.5 text-[12px] font-semibold text-[var(--text-2)] transition hover:bg-[var(--surface-1)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
            </button>
          </div>
        )}
      </section>

      {/* ── Batch bar — internal only, and only with a selection ──────────────
          The "make it easier for devs to take the tasks into their pipeline" half
          of the brief: promoting thirty requests one row at a time is why nobody
          did it. Fixed to the bottom, above the On Your Desk dock (z-40). */}
      {isInternal && selectedCount > 0 && (
        <div
          className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2"
          role="region"
          aria-label="Bulk actions"
        >
          {batchError && (
            <p
              role="alert"
              className="mb-1.5 rounded-[8px] border border-rose-300 bg-rose-50 px-3 py-1.5 text-[12px] font-medium text-rose-700"
            >
              {batchError}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2 shadow-[0_12px_32px_-4px_rgba(0,0,0,0.18)]">
            <span
              className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-3)]"
              style={{ fontFamily: MONO }}
            >
              {selectedCount} selected
            </span>
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => void batchPromote()}
              className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--brand-600)] px-2.5 py-1.5 text-[12px] font-semibold text-white transition hover:bg-[var(--brand-700)] disabled:opacity-60"
            >
              <SquaresPlusIcon className="h-3.5 w-3.5" />
              Create tasks
            </button>
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => void batchSetStatus("CLOSED")}
              className="rounded-[6px] border border-[var(--border-2)] px-2.5 py-1.5 text-[12px] font-semibold text-[var(--text-2)] transition hover:bg-[var(--surface-1)] disabled:opacity-60"
            >
              Mark dealt with
            </button>
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => void batchSetStatus("NEW")}
              className="rounded-[6px] border border-[var(--border-2)] px-2.5 py-1.5 text-[12px] font-semibold text-[var(--text-2)] transition hover:bg-[var(--surface-1)] disabled:opacity-60"
            >
              Reopen
            </button>
            {confirmBatchDelete ? (
              <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-rose-300 bg-rose-50 px-2 py-1">
                <span className="text-[12px] font-medium text-rose-700">
                  Delete {selectedCount}?
                </span>
                <button
                  type="button"
                  disabled={batchBusy}
                  onClick={() => void batchDelete()}
                  className="rounded-[5px] bg-rose-600 px-2 py-0.5 text-[12px] font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBatchDelete(false)}
                  className="px-1 text-[12px] text-[var(--text-4)] transition hover:text-[var(--text-1)]"
                >
                  No
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmBatchDelete(true)}
                aria-label={`Delete ${selectedCount} requests`}
                className="rounded-[6px] border border-[var(--border-2)] p-1.5 text-[var(--text-4)] transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600"
              >
                <TrashIcon className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              aria-label="Clear selection"
              className="rounded-[6px] p-1.5 text-[var(--text-4)] transition hover:text-[var(--text-1)]"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {isInternal && (
        <RequestImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          categories={categories}
          // Only OPEN titles, matching the server's own dedupe rule — a request that has
          // been dealt with is allowed to come back, and flagging it as a duplicate would
          // quietly refuse to re-log something that has genuinely recurred.
          existingTitles={allItems
            .filter((i) => i.status !== "CLOSED")
            .map((i) => i.title)}
          importing={importItems.isPending}
          onImport={async (rows) => {
            const res = await importItems.mutateAsync({ items: rows });
            return { created: res.created, skipped: res.skipped };
          }}
        />
      )}

      {viewingImageSrc ? (
        <Modal open onClose={() => setViewingImageSrc(null)} title="Attached screenshot" panelClassName="max-h-[90vh] w-full max-w-2xl">
            <div className="bg-[var(--surface-1)] p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={viewingImageSrc}
                alt="Attached screenshot"
                className="mx-auto max-h-[70vh] w-auto rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)]"
              />
            </div>
        </Modal>
      ) : null}
    </div>
  );
}
