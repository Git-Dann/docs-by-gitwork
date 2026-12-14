"use client";

import {
  ArchiveBoxIcon,
  ArrowUpTrayIcon,
  ArrowUturnLeftIcon,
  ChartBarIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DocumentDuplicateIcon,
  DocumentPlusIcon,
  DocumentTextIcon,
  EllipsisHorizontalIcon,
  FunnelIcon,
  GlobeAltIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  PlusIcon,
  RectangleStackIcon,
  SparklesIcon,
  Squares2X2Icon,
  StarIcon,
  TableCellsIcon,
  TrashIcon,
  UserIcon,
  UsersIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { StarIcon as StarIconSolid } from "@heroicons/react/24/solid";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ComponentType } from "react";
import { Button } from "@/components/ui/button";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { buttonStyles } from "@/components/ui/button-styles";
import { Modal } from "@/components/ui/modal";
import { cn, formatDate, statusLabel } from "@/lib/format";
import {
  useArchiveProposal,
  useClientList,
  useCreateProposal,
  useDeleteProposal,
  useDuplicateProposal,
  useProposalList,
  useToggleProposalFavorite,
} from "@/hooks/use-proposals";
import type { FileBackedDocumentType, ProposalListItem } from "@/types/proposal";
import { usePermissions } from "@/hooks/use-permissions";
import { allowedDocTypes } from "@/lib/templates";
import { PRESS_COVER_CHOICES, type PressCover } from "@/types/proposal";
import { deckTemplateBySlug } from "@/lib/deck-templates";
import { documentHref } from "@/lib/document-href";
import { DocumentAccessDialog, VisibilityTag } from "@/components/proposals/document-access";

/**
 * What a card says it IS, where a block count would say nothing. "0 blocks" on a Word document
 * is not a small number, it is the wrong unit.
 */
const FILE_BACKED_META: Record<FileBackedDocumentType, string> = {
  DECK: "Slides",
  PRESS: "Docx",
  GRID: "Xlsx",
};

/**
 * One link for any document row/card. IN THE SAME TAB — decks used to open a new
 * window, which is disorienting and left Deck's back button with no history to
 * return to.
 *
 * A deck needs a plain <a>, not next/link: `/deck` is a static shell reached
 * through a rewrite, not an App Router route, so <Link> would attempt a
 * client-side navigation, fail to find an RSC payload, and only then fall back
 * to a hard navigation. The anchor just goes.
 */
function DocLink({
  doc,
  className,
  children,
  ...rest
}: {
  doc: { id: string; documentType?: string | null };
  className?: string;
  children: React.ReactNode;
} & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const href = documentHref(doc);
  if (doc.documentType === "DECK") {
    return (
      <a href={href} className={className} {...rest}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={className} {...rest}>
      {children}
    </Link>
  );
}
import { StatusBadge } from "@/components/status-badge";
import { DocsProductsStrip } from "@/components/docs-suite/products-strip";
import { TemplateGallery } from "@/components/proposals/template-gallery";
import type { DocumentType } from "@/types/proposal";

const statusOptions = [
  "ALL",
  "DRAFT",
  "PRODUCT_SIGN_OFF",
  "TECH_SIGN_OFF",
  "IN_REVIEW",
  "APPROVED",
  "ARCHIVED",
] as const;

const sortOptions = [
  { label: "Last updated", value: "updatedAt:desc" },
  { label: "Oldest updated", value: "updatedAt:asc" },
  { label: "Title A-Z", value: "title:asc" },
  { label: "Title Z-A", value: "title:desc" },
] as const;

// Multiples of 12, so a page fills the 2-, 3- and 4-column card grids without a ragged last row.
const rowsPerPageOptions = [12, 24, 48] as const;

// Per-type labels used in the create modal — keeps the type picker and form copy in sync.
const LABEL_BY_TYPE: Record<DocumentType, string> = {
  PROPOSAL: "Proposal",
  SLA: "Service Level Agreement",
  SOW: "Statement of Work",
  MSA: "Master Service Agreement",
  NDA: "Non-Disclosure Agreement",
  CO: "Change Order",
  DSA: "Data Sharing Agreement",
  HANDOVER: "Handover",
  REPORT: "Status Report",
  BRIEF: "Brief",
  DECK: "Deck",
  PRESS: "Press",
  GRID: "Grid",
  OTHER: "Document",
};
/**
 * Which shelf of the library is showing (§279).
 * - all: every live document the viewer reaches on their own account: theirs, shared with them,
 *   set to everyone. NOT the ones an admin sees only because they are an admin;
 * - mine / shared: the two halves of `all`;
 * - workspace: admins only, every live document in the workspace;
 * - favorites: what the viewer starred; archived: archived, whoever's.
 */
type DocScope = "all" | "mine" | "shared" | "workspace" | "favorites" | "archived";

/** Whether this viewer may change who sees it, archive it or delete it: its owner, or an admin. */
function managesDoc(proposal: ProposalListItem, isAdmin: boolean): boolean {
  return isAdmin || proposal.access === "owner" || proposal.access === undefined;
}

/**
 * The star and the ⋯ on a card. Plain icon buttons now the gradient cover is gone (§279): no
 * chip, no backdrop. Always present, never hover-gated, so they work on a touch screen (§221).
 * `relative z-10` lifts them above the card's stretched link.
 */
const CARD_ICON_BUTTON =
  "relative z-10 inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-4)] " +
  "transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)] focus-visible:outline-none " +
  "focus-visible:ring-2 focus-visible:ring-[var(--brand-400)]";

/**
 * The card's own actions, behind one ⋯.
 *
 * Duplicate, archive and delete are rare and were four outlined buttons competing with the meta
 * line for 220px — which is why the meta clipped to "9 BLOCK…" and the time vanished. A menu
 * costs one click for an action nobody takes on most cards, and gives the face back to the facts.
 * Opening is not in here: the cover itself is the link, which is the big target (§221).
 */
/** What a card's ⋯ and a table row can do. Who may do each is decided where they are shown. */
type DocActions = {
  onAccess: (proposal: ProposalListItem) => void;
  onDuplicate: (id: string) => void;
  onArchive: (id: string) => void;
  onRestore: (id: string) => void;
  onDelete: (id: string) => void;
};

function DocCardMenu({
  proposal,
  canManageDocs,
  isAdmin,
  actions,
}: {
  proposal: ProposalListItem;
  canManageDocs: boolean;
  isAdmin: boolean;
  actions: DocActions;
}) {
  const archived = proposal.status === "ARCHIVED";
  // Duplicating makes a new document of your own, so it needs only Manage documents. Archiving,
  // deleting and changing who sees it belong to the owner and to admins (§279).
  const manages = canManageDocs && managesDoc(proposal, isAdmin);

  return (
    <Menu>
      <MenuButton className={CARD_ICON_BUTTON} aria-label={`Actions for ${proposal.title}`}>
        <EllipsisHorizontalIcon className="h-4 w-4" />
      </MenuButton>
      {/* `anchor` portals the panel to <body>, so nothing on the card can clip it. */}
      <MenuItems anchor="bottom end" className={cn(menuPanel, "w-52")}>
        <MenuItem>
          <button type="button" className={menuItem} onClick={() => actions.onAccess(proposal)}>
            <UsersIcon className="mr-2 h-4 w-4 text-[var(--text-3)]" />
            Who can see this…
          </button>
        </MenuItem>
        {canManageDocs && !archived ? (
          <MenuItem>
            <button type="button" className={menuItem} onClick={() => actions.onDuplicate(proposal.id)}>
              <DocumentDuplicateIcon className="mr-2 h-4 w-4 text-[var(--text-3)]" />
              Duplicate
            </button>
          </MenuItem>
        ) : null}
        {manages ? (
          archived ? (
            <MenuItem>
              <button type="button" className={menuItem} onClick={() => actions.onRestore(proposal.id)}>
                <ArrowUturnLeftIcon className="mr-2 h-4 w-4 text-[var(--text-3)]" />
                Restore
              </button>
            </MenuItem>
          ) : (
            <MenuItem>
              <button type="button" className={menuItem} onClick={() => actions.onArchive(proposal.id)}>
                <ArchiveBoxIcon className="mr-2 h-4 w-4 text-[var(--text-3)]" />
                Archive
              </button>
            </MenuItem>
          )
        ) : null}
        {manages ? (
          <MenuItem>
            <button
              type="button"
              className={cn(menuItem, "text-[var(--danger-700)] hover:bg-[var(--danger-50)]")}
              onClick={() => actions.onDelete(proposal.id)}
            >
              <TrashIcon className="mr-2 h-4 w-4" />
              Delete
            </button>
          </MenuItem>
        ) : null}
      </MenuItems>
    </Menu>
  );
}

/** The three Press front covers, in the order the modal offers them (§215). */
const DEFAULT_TITLE_BY_TYPE: Record<DocumentType, string> = {
  PROPOSAL: "Untitled Proposal",
  SLA: "Untitled SLA",
  SOW: "Untitled SOW",
  MSA: "Untitled MSA",
  NDA: "Untitled NDA",
  CO: "Untitled Change Order",
  DSA: "Untitled Data Sharing Agreement",
  HANDOVER: "Project Handover",
  REPORT: "Status Report",
  BRIEF: "Untitled Brief",
  DECK: "Untitled Deck",
  PRESS: "Untitled document",
  GRID: "Untitled spreadsheet",
  OTHER: "Untitled Document",
};
const PLACEHOLDER_BY_TYPE: Record<DocumentType, string> = {
  PROPOSAL: "Q2 Renewal Proposal",
  SLA: "Acme — Production Hosting SLA",
  SOW: "Acme — Phase 2 Discovery SOW",
  MSA: "Acme — Master Service Agreement",
  NDA: "Acme — Mutual NDA",
  CO: "Acme — Change Order #1",
  DSA: "Acme — Data Sharing Agreement",
  HANDOVER: "Acme — Project Handover",
  REPORT: "Acme — June Status Report",
  BRIEF: "Acme — Kickoff Brief",
  DECK: "Acme — Pitch Deck",
  PRESS: "Acme — Scope notes",
  GRID: "Acme — Budget",
  OTHER: "Acme — Briefing Note",
};

export function ProposalList() {
  const router = useRouter();
  const { canManageDocs, canViewAdminDocTypes, isAdminOrAbove } = usePermissions();
  const allowedTypeSet = useMemo(
    () => new Set<string>(allowedDocTypes(canViewAdminDocTypes)),
    [canViewAdminDocTypes],
  );
  const searchParams = useSearchParams();
  const clientFilter = searchParams.get("client")?.trim() ?? "";
  const openCreate = searchParams.get("new") === "1";
  // `?type=DECK` — deep-link straight to one type's rail selection. Used by the
  // HQ "· Decks" link; any DocumentType works.
  const typeParam = searchParams.get("type")?.trim().toUpperCase() ?? "";
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<(typeof statusOptions)[number]>("ALL");
  const [sort, setSort] = useState<(typeof sortOptions)[number]["value"]>("updatedAt:desc");
  const [rowsPerPage, setRowsPerPage] = useState<(typeof rowsPerPageOptions)[number]>(12);
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    title: "",
    clientName: "",
    clientId: undefined as string | undefined,
    documentType: "PROPOSAL" as DocumentType,
    templateId: null as string | null,
    // DECK only — the starting deck to materialise, by slug. Stored on the new
    // document's metadata; Deck builds the slides on first open.
    deckTemplate: null as string | null,
    // PRESS only — which front cover the starting .docx is built with (§213).
    pressCover: "dark" as PressCover,
  });

  useEffect(() => {
    setSearch(clientFilter);
    setForm((previous) => ({
      ...previous,
      clientName: clientFilter,
      clientId: undefined,
    }));
  }, [clientFilter]);

  const [intakeFile, setIntakeFile] = useState<File | null>(null);
  const [intakeBrief, setIntakeBrief] = useState("");
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);

  useEffect(() => {
    if (openCreate) {
      setShowCreate(true);
    }
  }, [openCreate]);

  const queryClient = useQueryClient();
  const { data, isPending, error } = useProposalList({
    search,
    sort,
    // Fetch every type the viewer is allowed to see (server scopes by role). Status/scope/type
    // are filtered client-side so the collections rail can show live counts without refetching,
    // and so archived/favourite scopes stay in sync with the visible set. This is also what
    // surfaces the lightweight docs (handover/report/…), which the old PROPOSAL-only default hid.
    documentType: "ALL",
  });
  const clientsQuery = useClientList();
  const createMutation = useCreateProposal();
  const duplicateMutation = useDuplicateProposal();
  const archiveMutation = useArchiveProposal();
  const deleteMutation = useDeleteProposal();
  const favoriteMutation = useToggleProposalFavorite();

  const proposals = useMemo(() => data?.proposals ?? [], [data?.proposals]);

  // Collections rail scope — the primary left-rail selector. Everything but `archived` excludes
  // archived. Drives the card grid, table, and grouped views alike.
  const [scope, setScope] = useState<DocScope>("all");
  // The document whose "Who can see this" dialog is open (§279).
  const [accessDoc, setAccessDoc] = useState<ProposalListItem | null>(null);
  // Doc-type filter (rail's TYPE list). Scopes the visible set to one document type.
  const [docTypeFilter, setDocTypeFilter] = useState<DocumentType | "ALL">(
    typeParam && typeParam !== "ALL" ? (typeParam as DocumentType) : "ALL",
  );

  // Partition the full fetched set once. The rail counts read straight off these so they never lie
  // when a filter is applied. The server has already cut the set to what this viewer may see
  // (§279); `access` says how they come to see each one.
  const liveDocs = useMemo(() => proposals.filter((p) => p.status !== "ARCHIVED"), [proposals]);
  const archivedDocs = useMemo(
    () => proposals.filter((p) => p.status === "ARCHIVED"),
    [proposals],
  );
  // "All Docs" is what you reach on your own account. An admin also receives everyone's private
  // documents; those stay out of All Docs and live under "Whole workspace", so an admin's library
  // isn't the whole company's (Dan, 10 Dec 2026).
  const yourDocs = useMemo(() => liveDocs.filter((p) => p.access !== "admin"), [liveDocs]);
  const mineDocs = useMemo(() => liveDocs.filter((p) => p.access === "owner"), [liveDocs]);
  const sharedDocs = useMemo(
    () => liveDocs.filter((p) => p.access === "shared" || p.access === "workspace"),
    [liveDocs],
  );
  const favoriteDocs = useMemo(() => liveDocs.filter((p) => p.isFavorite), [liveDocs]);

  const scopeDocs = {
    all: yourDocs,
    mine: mineDocs,
    shared: sharedDocs,
    workspace: liveDocs,
    favorites: favoriteDocs,
    archived: archivedDocs,
  }[scope];

  // Per-type counts for the rail's TYPE list — over the current scope, so the chips reflect what
  // selecting them would show.
  const docTypeCounts = useMemo(() => {
    return scopeDocs.reduce<Record<string, number>>((acc, p) => {
      const type = p.documentType ?? "OTHER";
      acc[type] = (acc[type] ?? 0) + 1;
      return acc;
    }, {});
  }, [scopeDocs]);

  // scope → type → status refine (the Filters dropdown, optional; ARCHIVED owned by scope).
  const filteredProposals = useMemo(() => {
    let list = scopeDocs;
    if (docTypeFilter !== "ALL") {
      list = list.filter((p) => (p.documentType as DocumentType) === docTypeFilter);
    }
    if (status !== "ALL" && scope !== "archived") {
      list = list.filter((p) => p.status === status);
    }
    return list;
  }, [scopeDocs, docTypeFilter, status, scope]);

  const totalPages = Math.max(1, Math.ceil(filteredProposals.length / rowsPerPage));
  const currentPage = Math.min(page, totalPages);
  const pagedProposals = useMemo(() => {
    const start = (currentPage - 1) * rowsPerPage;
    return filteredProposals.slice(start, start + rowsPerPage);
  }, [currentPage, filteredProposals, rowsPerPage]);

  const allOnPageSelected =
    pagedProposals.length > 0 && pagedProposals.every((proposal) => selectedIds.includes(proposal.id));

  const [bulkBusy, setBulkBusy] = useState<null | "archive" | "unarchive" | "revoke-share" | "delete">(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"cards" | "table" | "grouped">("cards");

  // Onboarding hero — shown only when the workspace has zero docs ever AND the user hasn't
  // dismissed it. Lives in localStorage so it doesn't repeat across sessions.
  const [onboardingDismissed, setOnboardingDismissed] = useState(true);
  useEffect(() => {
    if (typeof window === "undefined") return;
    setOnboardingDismissed(window.localStorage.getItem("gitwork.docs.onboarding-seen") === "1");
  }, []);
  function dismissOnboarding() {
    if (typeof window !== "undefined") {
      window.localStorage.setItem("gitwork.docs.onboarding-seen", "1");
    }
    setOnboardingDismissed(true);
  }

  async function runBulkAction(action: "archive" | "unarchive" | "revoke-share" | "delete") {
    if (selectedIds.length === 0 || bulkBusy) return;
    if (action === "delete" && !confirm(`Permanently delete ${selectedIds.length} documents? This cannot be undone.`)) {
      return;
    }
    setBulkBusy(action);
    setBulkError(null);
    try {
      const res = await fetch("/api/proposals/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds, action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "Bulk action failed");
      // Clear selection + invalidate the list query so it re-fetches in place — no full-page
      // reload (which dropped scroll position and felt jarring).
      setSelectedIds([]);
      await queryClient.invalidateQueries({ queryKey: ["proposals"] });
    } catch (err) {
      setBulkError((err as Error).message);
    } finally {
      setBulkBusy(null);
    }
  }

  // Restore a single archived doc — reuses the bulk endpoint's "unarchive" action for one id.
  async function restoreOne(id: string) {
    try {
      const res = await fetch("/api/proposals/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [id], action: "unarchive" }),
      });
      if (!res.ok) throw new Error((await res.json())?.error ?? "Restore failed");
      await queryClient.invalidateQueries({ queryKey: ["proposals"] });
    } catch (err) {
      setBulkError((err as Error).message);
    }
  }

  useEffect(() => {
    setPage(1);
    setSelectedIds([]);
  }, [search, status, sort, rowsPerPage, docTypeFilter, scope]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  async function handleCreate() {
    if (intakeFile || intakeBrief.trim().length > 0) {
      setIsGeneratingAi(true);
      try {
        const formData = new FormData();
        formData.append("documentType", form.documentType);
        if (form.title.trim()) formData.append("title", form.title.trim());
        if (form.clientName.trim()) formData.append("clientName", form.clientName.trim());
        if (intakeBrief.trim()) formData.append("brief", intakeBrief.trim());
        if (intakeFile) formData.append("file", intakeFile);

        const res = await fetch("/api/documents/generate", {
          method: "POST",
          body: formData,
        });

        let json: { error?: string; documentId?: string } = {};
        const isJson = res.headers.get("content-type")?.includes("application/json");
        if (isJson) {
          json = (await res.json()) as { error?: string; documentId?: string };
        }

        if (!res.ok) {
          throw new Error(json.error || `AI document creation failed (${res.status} ${res.statusText})`);
        }

        closeCreate();
        await queryClient.invalidateQueries({ queryKey: ["proposals"] });
        if (json.documentId) {
          router.push(`/app/docs/${json.documentId}`);
        }
      } catch (err) {
        alert((err as Error).message);
      } finally {
        setIsGeneratingAi(false);
      }
      return;
    }

    const isDeck = form.documentType === "DECK";
    const created = await createMutation.mutateAsync({
      title: form.title || DEFAULT_TITLE_BY_TYPE[form.documentType],
      clientName: form.clientName || undefined,
      clientId: form.clientId,
      documentType: form.documentType,
      templateId: form.templateId ?? undefined,
      // The chosen deck rides along as metadata; the Deck app materialises it.
      deckTemplate: isDeck ? form.deckTemplate ?? undefined : undefined,
      // Same discipline as the deck slug: only travels while PRESS is the chosen type.
      pressCover: form.documentType === "PRESS" ? form.pressCover : undefined,
    });

    closeCreate();

    // Where it opens is the type's own business — the same map the library cards use. This used
    // to special-case DECK and send everything else to the Blocks editor, so a brand-new Press
    // document or Grid spreadsheet opened in Blocks and showed an empty block list over content
    // Blocks cannot see (§238). Deck is a full page load because it lives outside the app shell.
    const href = documentHref(created.proposal);
    if (isDeck) {
      window.location.assign(href);
      return;
    }
    router.push(href);
  }

  function closeCreate() {
    setShowCreate(false);
    setIntakeFile(null);
    setIntakeBrief("");
    setForm({
      title: "",
      clientName: "",
      clientId: undefined,
      documentType: "PROPOSAL",
      templateId: null,
      deckTemplate: null,
      pressCover: "dark",
    });
  }

  function handleOpenNewModal() {
    setForm({
      title: "",
      clientName: "",
      clientId: undefined,
      documentType: "PROPOSAL",
      templateId: null,
      deckTemplate: null,
      pressCover: "dark",
    });
    setIntakeFile(null);
    setIntakeBrief("");
    setShowCreate(true);
  }

  const totalCount = proposals.length;
  const liveCount = yourDocs.length;
  const favoriteCount = favoriteDocs.length;
  const archivedCount = archivedDocs.length;

  const docActions: DocActions = {
    onAccess: setAccessDoc,
    onDuplicate: (id) => duplicateMutation.mutate(id),
    onArchive: (id) => archiveMutation.mutate(id),
    onRestore: (id) => void restoreOne(id),
    onDelete: (id) => {
      if (window.confirm("Delete this document permanently?")) deleteMutation.mutate(id);
    },
  };

  const isWorkspaceEmpty = !isPending && totalCount === 0 && search === "" && scope === "all";
  const showOnboarding = isWorkspaceEmpty && !onboardingDismissed;

  // `h-full` only from `lg`: below it the page must grow with its content, or the library section
  // is clipped to the viewport while holding three times that in cards (§221).
  return (
    <div className="flex flex-col gap-8 lg:h-full lg:min-h-0">
      {showOnboarding ? (
        <section className="widget-card overflow-hidden">
          <div className="widget-header">
            <span className="widget-header-label">WELCOME TO DOCS</span>
            <button
              type="button"
              onClick={dismissOnboarding}
              aria-label="Dismiss onboarding"
              className="text-[var(--text-4)] transition hover:text-[var(--text-1)]"
            >
              <XMarkIcon className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="p-6 sm:p-8">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[1.2px] text-[var(--brand-700)]">
              FIRST TIME HERE?
            </p>
            <h2 className="mt-2 font-[family-name:var(--font-display)] text-[32px] font-normal leading-[1.1] tracking-[-0.5px] text-[var(--text-1)]">
              Your agency document library, ready to ship.
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-7 text-[var(--text-3)]">
              Seven Gitwork-grade stock templates ship with the workspace &mdash; proposals, SLAs,
              SOWs, MSAs, NDAs, change orders, and data sharing agreements. Pick one, drop the
              client name, and you&rsquo;ve got a doc ready to share or send for signature.
            </p>

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              <OnboardingStep
                num="01"
                icon={<Squares2X2Icon className="h-4 w-4" />}
                title="Pick a template"
                body="Every doc type ships with a starter — proposals, SLAs, SOWs, and more. Duplicate any to make a workspace-owned variant in Settings → Templates."
              />
              <OnboardingStep
                num="02"
                icon={<SparklesIcon className="h-4 w-4" />}
                title="Talk to the AI"
                body="Ask for a full draft or rewrite individual sections. Every change shows as a diff &mdash; accept what you want, reject the rest."
              />
              <OnboardingStep
                num="03"
                icon={<DocumentPlusIcon className="h-4 w-4" />}
                title="Share and sign"
                body="Token-gated share links, e-signature with audit trail, branded PDF export. No DocuSign required."
              />
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              {canManageDocs ? (
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  onClick={handleOpenNewModal}
                  leadingIcon={<PlusIcon className="h-4 w-4" />}
                >
                  Create your first document
                </Button>
              ) : null}
              <button
                type="button"
                onClick={dismissOnboarding}
                className="text-sm font-medium text-[var(--text-4)] hover:text-[var(--text-2)]"
              >
                I&rsquo;ll explore on my own
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Height-constrained ONLY from `lg`. Below it the pane had `min-h-0 flex-1` with nothing
          to give it height, so it computed to 0px while holding 1761px of cards — the library
          showed no documents at all on a phone or a tablet. Measured at 390/640/768, fine at
          1024+, which is why it survived: the breakpoint it breaks at is the one nobody's desk
          is set to (§221). Below `lg` everything flows and the PAGE scrolls. */}
      <section className="widget-card flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <div className="widget-header">
          <span className="widget-header-label">01 // DOCUMENT LIBRARY</span>
          <span className="widget-header-right">
            {liveCount} DOCS · {favoriteCount} FAV · {archivedCount} ARCHIVED
          </span>
        </div>

        {/* The suite's three products, above the library: Blocks (structured), Press (.docx),
            Grid (.xlsx). They are different jobs, not different skins of one editor. */}
        <DocsProductsStrip onOpenWizard={handleOpenNewModal} canUseSuite={isAdminOrAbove} />

        {/* Toolbar — search · filters · view toggle · actions. The collections rail below owns
            scope + type; this row stays for search, sort/status refine, view mode, and create. */}
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border-2)] px-4 py-4 sm:px-6">
          <label className="relative min-w-[200px] flex-1">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search documents"
              className="app-input pl-9"
            />
          </label>

          <details className="group relative">
            <summary
              className={buttonStyles({
                variant: "secondary",
                size: "md",
                className: "list-none gap-2 [&::-webkit-details-marker]:hidden",
              })}
            >
              <FunnelIcon className="h-4 w-4" />
              Filters
              <ChevronDownIcon className="h-4 w-4 transition group-open:rotate-180" />
            </summary>

            <div className="absolute right-0 z-20 mt-2 w-[280px] rounded-[10px] border border-[var(--border-2)] bg-white p-4 shadow-[var(--shadow-lg)]">
              <div className="space-y-3">
                <label className="block space-y-1.5">
                  <span className="app-field-label">Status</span>
                  <select
                    value={status}
                    onChange={(event) => setStatus(event.target.value as (typeof statusOptions)[number])}
                    className="app-select-compact"
                    disabled={scope === "archived"}
                  >
                    {/* ARCHIVED is owned by the Archived collection (rail), not this refine. */}
                    {statusOptions
                      .filter((option) => option !== "ARCHIVED")
                      .map((option) => (
                        <option key={option} value={option}>
                          {option === "ALL" ? "All statuses" : statusLabel(option)}
                        </option>
                      ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="app-field-label">Sort</span>
                  <select
                    value={sort}
                    onChange={(event) =>
                      setSort(event.target.value as (typeof sortOptions)[number]["value"])
                    }
                    className="app-select-compact"
                  >
                    {sortOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                {clientFilter ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="w-full justify-center"
                    onClick={() => {
                      setSearch("");
                      router.push("/app/docs");
                    }}
                  >
                    Clear client filter
                  </Button>
                ) : null}
              </div>
            </div>
          </details>

          {/* View toggle — Cards (default) · Table · By client. */}
          <div className="inline-flex items-center rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5">
            {([
              ["cards", "Cards", Squares2X2Icon],
              ["table", "Table", TableCellsIcon],
              ["grouped", "By client", RectangleStackIcon],
            ] as const).map(([mode, label, Icon]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                aria-label={label}
                title={label}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] transition",
                  viewMode === mode
                    ? "bg-white text-[var(--text-1)] shadow-[var(--shadow-xs)]"
                    : "text-[var(--text-4)] hover:text-[var(--text-2)]",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {/* No standalone "Deck" button any more. It opened a scratch deck that
                saved to a FILE, so anything made with it never appeared in this
                library — the exact complaint that turned decks into documents.
                Decks are created through "+ New" (Deck chip) like every other doc,
                and open from their own card. `/deck` with no ?doc= still works for
                a throwaway, it just isn't advertised here. */}
            {/* Cross-doc analytics is proposal/win-rate insight — admin-level, hidden from devs. */}
            {canViewAdminDocTypes ? (
              <Link
                href="/app/docs/analytics"
                className={buttonStyles({ variant: "secondary", size: "md" })}
              >
                <ChartBarIcon className="h-4 w-4" />
                <span className="hidden sm:inline">Analytics</span>
              </Link>
            ) : null}
            {canManageDocs ? (
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleOpenNewModal}
                leadingIcon={<PlusIcon className="h-4 w-4" />}
              >
                New Document
              </Button>
            ) : null}
          </div>
        </div>



        {/* Collections rail + the active view. Rail stacks above the content below lg. */}
        <div className="flex flex-col lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[212px_minmax(0,1fr)]">
          <CollectionsRail
            scope={scope}
            onScope={setScope}
            showWorkspace={isAdminOrAbove}
            counts={{
              all: liveCount,
              mine: mineDocs.length,
              shared: sharedDocs.length,
              workspace: liveDocs.length,
              favorites: favoriteCount,
              archived: archivedCount,
            }}
            docTypeFilter={docTypeFilter}
            onDocType={setDocTypeFilter}
            docTypeCounts={docTypeCounts}
            allowedTypeSet={allowedTypeSet}
          />

          <div className="flex min-w-0 flex-col border-t border-[var(--border-2)] lg:min-h-0 lg:flex-1 lg:border-l lg:border-t-0">
            <div className="lg:min-h-0 lg:flex-1 lg:overflow-auto">
        {viewMode === "cards" ? (
          <DocCardGrid
            proposals={pagedProposals}
            isPending={isPending}
            error={error as Error | null}
            isWorkspaceEmpty={isWorkspaceEmpty}
            canManageDocs={canManageDocs}
            isAdmin={isAdminOrAbove}
            scope={scope}
            onCreate={() => setShowCreate(true)}
            onToggleFavorite={(id, next) => favoriteMutation.mutate({ id, isFavorite: next })}
            actions={docActions}
            onClearFilters={() => {
              setSearch("");
              setStatus("ALL");
              setDocTypeFilter("ALL");
              setScope("all");
            }}
          />
        ) : viewMode === "grouped" ? (
          <GroupedList
            proposals={filteredProposals}
            onAccess={setAccessDoc}
            selectedIds={selectedIds}
            onToggleSelect={(id) =>
              setSelectedIds((current) =>
                current.includes(id)
                  ? current.filter((entry) => entry !== id)
                  : [...current, id],
              )
            }
          />
        ) : (
        <div className="overflow-x-auto">
          <table className="app-table proposals-table min-w-full">
            <thead>
              <tr>
                <th className="w-[44px]">
                  <input
                    type="checkbox"
                    checked={allOnPageSelected}
                    onChange={(event) => {
                      if (event.target.checked) {
                        setSelectedIds((current) => [
                          ...new Set([...current, ...pagedProposals.map((proposal) => proposal.id)]),
                        ]);
                        return;
                      }

                      setSelectedIds((current) =>
                        current.filter((id) => !pagedProposals.some((proposal) => proposal.id === id)),
                      );
                    }}
                    className="app-checkbox"
                    aria-label="Select all documents on page"
                  />
                </th>
                <th className="text-left">DOCUMENT</th>
                <th className="text-left">STATUS</th>
                <th className="text-left">OWNER</th>
                <th className="text-left">VISIBLE TO</th>
                <th className="text-left">UPDATED</th>
                <th className="text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {isPending ? (
                <tr>
                  <td colSpan={7} className="text-sm text-[var(--text-4)]">
                    Loading documents...
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={7} className="text-sm text-rose-700">
                    {(error as Error).message}
                  </td>
                </tr>
              ) : pagedProposals.length ? (
                pagedProposals.map((proposal) => {
                  const selected = selectedIds.includes(proposal.id);

                  return (
                    <tr key={proposal.id} className={selected ? "bg-[var(--surface-1)]" : undefined}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={(event) => {
                            setSelectedIds((current) =>
                              event.target.checked
                                ? [...current, proposal.id]
                                : current.filter((id) => id !== proposal.id),
                            );
                          }}
                          className="app-checkbox"
                          aria-label={`Select ${proposal.title}`}
                        />
                      </td>
                      <td>
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          {/* Doc-type pill — visible at a glance, distinct colour from labels. */}
                          {proposal.documentType ? (
                            <span className="inline-flex items-center rounded-[4px] bg-[var(--brand-200)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--brand-700)]">
                              {proposal.documentType === "CO" ? "CO" : proposal.documentType}
                            </span>
                          ) : null}
                          <DocLink
                            doc={proposal}
                            className="font-medium text-[var(--text-1)] transition hover:text-[var(--brand-700)]"
                          >
                            {proposal.title}
                          </DocLink>
                          {proposal.documentNumber ? (
                            <span className="font-mono text-[10px] font-medium uppercase tracking-[1.2px] text-[var(--text-4)]">
                              {proposal.documentNumber}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <p className="text-sm text-[var(--text-3)]">
                            {proposal.clientName || "No client assigned"}
                          </p>
                          {(proposal.labels ?? []).slice(0, 4).map((label) => (
                            <span
                              key={label}
                              className="rounded-[4px] bg-[var(--brand-200)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--brand-700)]"
                            >
                              {label}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <StatusBadge status={proposal.status} />
                      </td>
                      <td className="text-sm text-[var(--text-3)]">{proposal.ownerName || "Unassigned"}</td>
                      <td>
                        <button
                          type="button"
                          onClick={() => setAccessDoc(proposal)}
                          className="rounded-[4px] transition hover:text-[var(--text-1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-400)]"
                          aria-label={`Who can see ${proposal.title}`}
                        >
                          <VisibilityTag doc={proposal} />
                        </button>
                      </td>
                      <td className="text-sm text-[var(--text-3)]">{formatUpdatedAt(proposal.updatedAt)}</td>
                      <td>
                        <div className="flex items-center justify-end gap-1">
                          <DocLink
                            doc={proposal}
                            className={buttonStyles({
                              variant: "utility",
                              size: "icon-md",
                              className: "text-[var(--text-3)]",
                            })}
                            aria-label={`Edit ${proposal.title}`}
                            title="Edit"
                          >
                            <PencilSquareIcon className="h-4 w-4" />
                          </DocLink>
                          {canManageDocs ? (
                            <Button
                              type="button"
                              onClick={() => duplicateMutation.mutate(proposal.id)}
                              variant="utility"
                              size="icon-md"
                              aria-label={`Duplicate ${proposal.title}`}
                              title="Duplicate"
                            >
                              <DocumentDuplicateIcon className="h-4 w-4" />
                            </Button>
                          ) : null}
                          {/* Archive and delete are the owner's or an admin's (§279). */}
                          {canManageDocs && managesDoc(proposal, isAdminOrAbove) ? (
                            <>
                              <Button
                                type="button"
                                onClick={() => archiveMutation.mutate(proposal.id)}
                                variant="utility"
                                size="icon-md"
                                aria-label={`Archive ${proposal.title}`}
                                title="Archive"
                              >
                                <ArchiveBoxIcon className="h-4 w-4" />
                              </Button>
                              <Button
                                type="button"
                                onClick={() => {
                                  if (window.confirm("Delete this proposal permanently?")) {
                                    deleteMutation.mutate(proposal.id);
                                  }
                                }}
                                variant="utility"
                                size="icon-md"
                                className="text-rose-600 hover:text-rose-700"
                                aria-label={`Delete ${proposal.title}`}
                                title="Delete"
                              >
                                <TrashIcon className="h-4 w-4" />
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-sm text-[var(--text-4)]">
                    {isWorkspaceEmpty ? (
                      <div className="mx-auto max-w-md space-y-3">
                        <DocumentPlusIcon className="mx-auto h-8 w-8 text-[var(--text-4)]" />
                        <p className="text-[var(--text-2)]">
                          No documents yet &mdash; click <strong>New</strong> above to spin
                          one up from a template.
                        </p>
                      </div>
                    ) : (
                      <span>
                        No documents match this filter.
                        {search || status !== "ALL" ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSearch("");
                              setStatus("ALL");
                            }}
                            className="ml-2 font-medium text-[var(--brand-700)] hover:underline"
                          >
                            Clear filter
                          </button>
                        ) : null}
                      </span>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}
            </div>

        {viewMode !== "grouped" ? (
        <div className="flex flex-col gap-3 border-t border-[var(--border-2)] px-4 py-3 text-sm text-[var(--text-3)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Page {currentPage} of {totalPages}
            </span>
            <span className="text-[var(--border-1)]">|</span>
            <label
              className={cn(
                "flex min-w-[190px] items-center gap-2 whitespace-nowrap",
                proposals.length <= rowsPerPageOptions[0] && "opacity-40",
              )}
            >
              <span className="shrink-0">Rows per page</span>
              <select
                value={rowsPerPage}
                onChange={(event) =>
                  setRowsPerPage(Number(event.target.value) as (typeof rowsPerPageOptions)[number])
                }
                disabled={proposals.length <= rowsPerPageOptions[0]}
                className="app-select-compact min-w-[96px]"
              >
                {rowsPerPageOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={currentPage === 1}
              className={cn(
                "inline-flex h-9 w-9 items-center justify-center rounded-[6px] border border-[var(--border-2)] bg-white text-[var(--text-3)] shadow-[var(--shadow-xs)] transition",
                currentPage === 1 ? "cursor-not-allowed opacity-40" : "hover:bg-[var(--surface-1)]",
              )}
              aria-label="Previous page"
            >
              <ChevronLeftIcon className="h-4 w-4" />
            </button>

            {buildPageItems(totalPages, currentPage).map((item, index) =>
              item === "ellipsis" ? (
                <span key={`${item}-${index}`} className="px-1 text-[var(--text-4)]">
                  ...
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  onClick={() => setPage(item)}
                  className={cn(
                    "inline-flex h-9 min-w-9 items-center justify-center rounded-[6px] px-2 text-sm transition",
                    item === currentPage
                      ? "border border-[var(--border-2)] bg-[var(--surface-1)] font-medium text-[var(--text-1)]"
                      : "text-[var(--text-3)] hover:bg-[var(--surface-1)]",
                  )}
                >
                  {item}
                </button>
              ),
            )}

            <button
              type="button"
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              disabled={currentPage === totalPages}
              className={cn(
                "inline-flex h-9 w-9 items-center justify-center rounded-[6px] border border-[var(--border-2)] bg-white text-[var(--text-3)] shadow-[var(--shadow-xs)] transition",
                currentPage === totalPages ? "cursor-not-allowed opacity-40" : "hover:bg-[var(--surface-1)]",
              )}
              aria-label="Next page"
            >
              <ChevronRightIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
        ) : null}
          </div>
        </div>
      </section>

      {/* Proof drafts widget removed — the surface lived here while Proof was a separate
          product, but it cluttered the docs dashboard once the agency template library landed.
          Proof drafts still exist server-side; reachable from /app/proof if/when it returns. */}

      {accessDoc ? (
        <DocumentAccessDialog
          documentId={accessDoc.id}
          documentTitle={accessDoc.title}
          open
          onClose={() => setAccessDoc(null)}
        />
      ) : null}

      <Modal
        open={showCreate}
        onClose={closeCreate}
        panelClassName="flex h-[640px] max-h-[calc(100vh-32px)] w-full max-w-4xl flex-col p-6"
      >
              {/* Compact header — eyebrow + title only, subtitle dropped so the form has room. */}
              <div className="flex items-baseline justify-between gap-3">
                <div>
                  <p className="widget-header-label widget-data-label-bright">07 // NEW DOCUMENT</p>
                  <h2 className="mt-2 font-[family-name:var(--font-display)] text-[26px] font-normal leading-[1.15] tracking-[-0.5px] text-[var(--text-1)]">
                    Create document
                  </h2>
                </div>
              </div>

              {/* 2-column body. Left = form fields (always visible), right = template gallery
                  with its own internal scroll so the picker stays focused on the chosen tab. */}
              <div className="mt-5 grid flex-1 gap-5 overflow-hidden md:grid-cols-[300px_minmax(0,1fr)]">
                {/* Left — form */}
                {/* px-1 (not just pr-1): overflow-y-auto forces overflow-x to `auto`, which would
                    clip an input's focus ring at the left/right edge. The side padding gives it room. */}
                <div className="flex min-h-0 flex-col">
                  {/* Scrolls; the chosen-template summary below does not. */}
                  <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1 py-0.5">
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-medium text-[var(--text-2)]">
                      {LABEL_BY_TYPE[form.documentType]} title
                    </span>
                    <input
                      value={form.title}
                      onChange={(event) =>
                        setForm((previous) => ({ ...previous, title: event.target.value }))
                      }
                      className="app-input"
                      placeholder={PLACEHOLDER_BY_TYPE[form.documentType]}
                    />
                  </label>

                  <div className="block">
                    <span className="mb-1.5 block text-sm font-medium text-[var(--text-2)]">
                      Client
                    </span>
                    {clientsQuery.data?.clients && clientsQuery.data.clients.length > 0 ? (
                      <div className="space-y-2">
                        <select
                          value={form.clientId ?? ""}
                          onChange={(event) => {
                            const selected = clientsQuery.data?.clients.find(
                              (c) => c.id === event.target.value,
                            );
                            setForm((previous) => ({
                              ...previous,
                              clientId: event.target.value || undefined,
                              clientName: selected?.name ?? previous.clientName,
                            }));
                          }}
                          className="app-select"
                        >
                          <option value="">— Select a client —</option>
                          {clientsQuery.data.clients.map((client) => (
                            <option key={client.id} value={client.id}>
                              {client.name}
                            </option>
                          ))}
                        </select>
                        {!form.clientId && (
                          <input
                            value={form.clientName}
                            onChange={(event) =>
                              setForm((previous) => ({
                                ...previous,
                                clientName: event.target.value,
                              }))
                            }
                            className="app-input"
                            placeholder="Or type a name for a prospect"
                          />
                        )}
                      </div>
                    ) : (
                      <input
                        value={form.clientName}
                        onChange={(event) =>
                          setForm((previous) => ({
                            ...previous,
                            clientName: event.target.value,
                          }))
                        }
                        className="app-input"
                        placeholder="Acme Health"
                      />
                    )}
                  </div>

                  {/* Reference Document / AI Intake (Optional) */}
                  <div className="rounded-[10px] border border-[var(--border-2)] bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--text-1)] flex items-center gap-1.5">
                        <SparklesIcon className="h-3.5 w-3.5 text-[var(--brand-600)]" />
                        Reference Doc / AI Context
                      </span>
                      <span className="text-[10px] font-mono text-[var(--text-4)] uppercase">Optional</span>
                    </div>
                    <label className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-[var(--border-2)] bg-[var(--surface-1)] p-2 text-center transition hover:border-[var(--brand-500)] hover:bg-white">
                      <input
                        type="file"
                        accept=".pdf,.docx,.txt,.md"
                        onChange={(e) => setIntakeFile(e.target.files?.[0] ?? null)}
                        className="hidden"
                      />
                      <ArrowUpTrayIcon className="h-4 w-4 text-[var(--brand-600)]" />
                      <span className="mt-1 text-[11px] font-semibold text-[var(--text-1)] truncate max-w-[220px]">
                        {intakeFile ? intakeFile.name : "Upload info document"}
                      </span>
                      <span className="text-[10px] text-[var(--text-4)]">PDF, DOCX, TXT, or MD</span>
                    </label>
                    <textarea
                      value={intakeBrief}
                      onChange={(e) => setIntakeBrief(e.target.value)}
                      rows={2}
                      placeholder="Or paste details (client info, scope, dates)..."
                      className="app-textarea resize-none text-[11px] min-h-[48px]"
                    />
                  </div>

                  </div>

                  {/* Selected template confirmation.
                      It sits OUTSIDE the scroll area on purpose. It used to be the last block
                      inside it, which meant the one thing that tells you what you picked was the
                      first thing scrolled out of sight — and on a short viewport it was cut off by
                      the modal's bottom edge entirely, which is how Dan found it (§210). Pinned
                      here it does the job its own comment always claimed. */}
                  {form.documentType === "PRESS" ? (
                    <div className="mt-4 shrink-0 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] p-3">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]">
                        Front cover
                      </p>
                      <div className="mt-2 flex gap-1.5">
                        {PRESS_COVER_CHOICES.map((choice) => (
                          <button
                            key={choice.value}
                            type="button"
                            onClick={() =>
                              setForm((previous) => ({ ...previous, pressCover: choice.value }))
                            }
                            aria-pressed={form.pressCover === choice.value}
                            className={cn(
                              "app-button app-button-xs flex-1",
                              form.pressCover === choice.value
                                ? "app-button-primary"
                                : "app-button-secondary",
                            )}
                          >
                            {choice.label}
                          </button>
                        ))}
                      </div>
                      <p className="mt-1.5 text-[11px] text-[var(--text-3)]">
                        {PRESS_COVER_CHOICES.find((c) => c.value === form.pressCover)?.hint}
                      </p>
                    </div>
                  ) : null}

                  <div className="mt-4 shrink-0 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] p-3">
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]">
                      Template
                    </p>
                    <p className="mt-1 text-sm font-medium text-[var(--text-1)]">
                      {form.documentType === "DECK"
                        ? deckTemplateBySlug(form.deckTemplate)?.name ?? "Pick a deck →"
                        : form.templateId
                          ? LABEL_BY_TYPE[form.documentType]
                          : "Pick a template →"}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-3)]">
                      {form.documentType === "DECK"
                        ? form.deckTemplate
                          ? "Opens in Deck — slides are created on first open."
                          : "Choose one of the ten decks on the right."
                        : form.templateId
                          ? "Selected — Gitwork defaults pre-filled."
                          : "Browse the gallery on the right."}
                    </p>
                  </div>
                </div>

                {/* Right — gallery. No padding on the scroll container; the gallery handles its
                    own padding so the sticky chip row can flush against the scroll viewport's
                    top edge instead of leaving a 12px gap. */}
                <div className="flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-canvas)]">
                  <div className="border-b border-[var(--border-2)] bg-white px-3 py-2">
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]">
                      Template library
                    </p>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    <TemplateGallery
                      selectedTemplateId={form.templateId}
                      selectedDeckTemplate={form.deckTemplate}
                      onPick={({ id, documentType, deckTemplate }) =>
                        setForm((previous) => ({
                          ...previous,
                          templateId: id,
                          documentType,
                          // Keep the slug only while DECK is the chosen type, so
                          // switching to a normal doc can't smuggle one through.
                          deckTemplate:
                            documentType === "DECK"
                              ? deckTemplate ?? previous.deckTemplate
                              : null,
                        }))
                      }
                    />
                  </div>
                </div>
              </div>

              {/* Footer — actions pinned at the bottom of the panel, independent of either
                  column's scroll. */}
              <div className="mt-5 flex justify-end gap-2 border-t border-[var(--border-2)] pt-4">
                <Button type="button" onClick={closeCreate} variant="secondary" size="md">
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleCreate()}
                  loading={createMutation.isPending || isGeneratingAi}
                  variant="primary"
                  size="md"
                  leadingIcon={intakeFile || intakeBrief.trim() ? <SparklesIcon className="h-4 w-4" /> : undefined}
                >
                  {isGeneratingAi ? "Generating with AI..." : intakeFile || intakeBrief.trim() ? "Create with AI" : "Create"}
                </Button>
              </div>
        </Modal>

      {selectedIds.length > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 flex justify-center px-4 pb-6">
          <div className="widget-card flex w-full max-w-[640px] items-center gap-3 px-4 py-3 shadow-[var(--shadow-lg)]">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--brand-700)]">
              {selectedIds.length} SELECTED
            </span>
            <span className="text-sm text-[var(--text-3)]">·</span>
            <button
              type="button"
              onClick={() => runBulkAction("archive")}
              disabled={bulkBusy !== null}
              className="text-sm font-medium text-[var(--text-2)] hover:text-[var(--text-1)] disabled:opacity-40"
            >
              {bulkBusy === "archive" ? "Archiving…" : "Archive"}
            </button>
            <span className="text-[var(--border-1)]">|</span>
            <button
              type="button"
              onClick={() => runBulkAction("revoke-share")}
              disabled={bulkBusy !== null}
              className="text-sm font-medium text-[var(--text-2)] hover:text-[var(--text-1)] disabled:opacity-40"
            >
              {bulkBusy === "revoke-share" ? "Revoking…" : "Revoke share"}
            </button>
            <span className="text-[var(--border-1)]">|</span>
            <button
              type="button"
              onClick={() => runBulkAction("delete")}
              disabled={bulkBusy !== null}
              className="text-sm font-medium text-rose-600 hover:text-rose-700 disabled:opacity-40"
            >
              {bulkBusy === "delete" ? "Deleting…" : "Delete"}
            </button>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-xs text-[var(--text-4)] hover:text-[var(--text-2)]"
            >
              Clear
            </button>
          </div>
          {bulkError ? (
            <div className="absolute -top-10 left-1/2 -translate-x-1/2 rounded-[6px] bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700">
              {bulkError}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function GroupedList({
  proposals,
  selectedIds,
  onToggleSelect,
  onAccess,
}: {
  proposals: ProposalListItem[];
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onAccess: (proposal: ProposalListItem) => void;
}) {
  // Per-client folders are capped so a heavy client never renders a wall of rows; the rest are
  // revealed per-folder on demand.
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  function toggleGroup(key: string) {
    setExpandedGroups((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // Group docs by clientName; "Unassigned" bucket at the end.
  const groups = new Map<string, typeof proposals>();
  for (const p of proposals) {
    const key = p.clientName?.trim() || "Unassigned";
    const list = groups.get(key) ?? [];
    list.push(p);
    groups.set(key, list);
  }
  // Sort: named clients alphabetical, Unassigned last
  const orderedKeys = Array.from(groups.keys()).sort((a, b) => {
    if (a === "Unassigned") return 1;
    if (b === "Unassigned") return -1;
    return a.localeCompare(b);
  });

  if (proposals.length === 0) {
    return (
      <div className="px-6 py-8 text-sm text-[var(--text-4)]">No documents found.</div>
    );
  }

  return (
    <div className="space-y-4 px-4 py-4 sm:px-6">
      {orderedKeys.map((key) => {
        const docs = groups.get(key)!;
        const expanded = expandedGroups.has(key);
        // Cap each client folder so a heavy client can't render a super-long list — show the
        // first GROUP_CAP, then a "Show all N" expander.
        const visibleDocs = expanded ? docs : docs.slice(0, GROUP_CAP);
        return (
          <div key={key} className="rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)]">
            <div className="flex items-baseline justify-between border-b border-[var(--border-3)] px-4 py-3">
              <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-3)]">
                {key}
              </h3>
              <span className="text-xs text-[var(--text-4)]">
                {docs.length} document{docs.length === 1 ? "" : "s"}
              </span>
            </div>
            <ul className="divide-y divide-[var(--border-3)]">
              {visibleDocs.map((doc) => {
                const checked = selectedIds.includes(doc.id);
                return (
                  <li
                    key={doc.id}
                    className={cn("flex items-center gap-3 px-4 py-3 text-sm", checked && "bg-[var(--surface-1)]")}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleSelect(doc.id)}
                      className="app-checkbox"
                      aria-label={`Select ${doc.title}`}
                    />
                    <DocLink
                      doc={doc}
                      className="flex-1 truncate font-medium text-[var(--text-1)] transition hover:text-[var(--brand-700)]"
                    >
                      {doc.title}
                    </DocLink>
                    {doc.documentNumber ? (
                      <span className="hidden font-mono text-[10px] font-medium uppercase tracking-[1.2px] text-[var(--text-4)] sm:inline">
                        {doc.documentNumber}
                      </span>
                    ) : null}
                    <StatusBadge status={doc.status} />
                    <button
                      type="button"
                      onClick={() => onAccess(doc)}
                      className="hidden shrink-0 rounded-[4px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-400)] md:inline-flex"
                      aria-label={`Who can see ${doc.title}`}
                    >
                      <VisibilityTag doc={doc} />
                    </button>
                    <span className="hidden text-xs text-[var(--text-4)] sm:inline">
                      {new Date(doc.updatedAt).toLocaleDateString()}
                    </span>
                  </li>
                );
              })}
            </ul>
            {docs.length > GROUP_CAP ? (
              <div className="border-t border-[var(--border-3)] px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => toggleGroup(key)}
                  className="text-xs font-medium text-[var(--brand-700)] transition hover:underline"
                >
                  {expanded ? "Show less" : `Show all ${docs.length}`}
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

// Max rows shown per client folder in the By-client view before the "Show all N" expander.
const GROUP_CAP = 6;

function OnboardingStep({
  num,
  icon,
  title,
  body,
}: {
  num: string;
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <div className="rounded-[10px] border border-[var(--border-2)] bg-white p-4">
      <div className="flex items-center gap-2 text-[var(--brand-700)]">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em]">{num}</span>
        {icon}
      </div>
      <p className="mt-2 text-sm font-medium text-[var(--text-1)]">{title}</p>
      <p className="mt-1 text-[12px] leading-6 text-[var(--text-3)]">{body}</p>
    </div>
  );
}

// Doc types listed in the rail's TYPE section, in display order. Role-gated per viewer.
const RAIL_TYPE_ORDER: DocumentType[] = [
  "PROPOSAL",
  "HANDOVER",
  "REPORT",
  "BRIEF",
  "OTHER",
  "SLA",
  "SOW",
  "MSA",
  "NDA",
  "CO",
  "DSA",
];

const RAIL_TYPE_LABEL: Record<DocumentType, string> = {
  PROPOSAL: "Proposals",
  SLA: "SLAs",
  SOW: "SOWs",
  MSA: "MSAs",
  NDA: "NDAs",
  CO: "Change Orders",
  DSA: "Data Sharing",
  HANDOVER: "Handovers",
  REPORT: "Status Reports",
  BRIEF: "Briefs",
  DECK: "Decks",
  PRESS: "Press",
  GRID: "Grid",
  OTHER: "Blank Docs",
};

/** Left collections rail — whose documents (§279), then favourites and archive, over the type list. */
function CollectionsRail({
  scope,
  onScope,
  showWorkspace,
  counts,
  docTypeFilter,
  onDocType,
  docTypeCounts,
  allowedTypeSet,
}: {
  scope: DocScope;
  onScope: (next: DocScope) => void;
  /** Admins and Super Admins: the whole workspace, everyone's private documents included. */
  showWorkspace: boolean;
  counts: Record<DocScope, number>;
  docTypeFilter: DocumentType | "ALL";
  onDocType: (next: DocumentType | "ALL") => void;
  docTypeCounts: Record<string, number>;
  allowedTypeSet: Set<string>;
}) {
  const typesWithDocs = RAIL_TYPE_ORDER.filter(
    (type) => allowedTypeSet.has(type) && (docTypeCounts[type] ?? 0) > 0,
  );
  const item = (value: DocScope, label: string, icon: ComponentType<{ className?: string }>) => (
    <RailItem icon={icon} label={label} count={counts[value]} active={scope === value} onClick={() => onScope(value)} />
  );
  return (
    <aside className="space-y-5 p-3 sm:p-4">
      <nav className="space-y-1" aria-label="Collections">
        {item("all", "All Docs", DocumentTextIcon)}
        {item("mine", "Mine", UserIcon)}
        {item("shared", "Shared with me", UsersIcon)}
        {showWorkspace ? item("workspace", "Whole workspace", GlobeAltIcon) : null}
        <div className="my-2 border-t border-[var(--border-3)]" aria-hidden />
        {item("favorites", "Favorites", StarIcon)}
        {item("archived", "Archived", ArchiveBoxIcon)}
      </nav>

      <div className="space-y-1">
        <p className="px-2 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">
          Type
        </p>
        <RailItem
          label="All types"
          active={docTypeFilter === "ALL"}
          onClick={() => onDocType("ALL")}
          dense
        />
        {typesWithDocs.map((type) => (
          <RailItem
            key={type}
            label={RAIL_TYPE_LABEL[type]}
            count={docTypeCounts[type] ?? 0}
            active={docTypeFilter === type}
            onClick={() => onDocType(type)}
            dense
          />
        ))}
      </div>
    </aside>
  );
}

function RailItem({
  icon: Icon,
  label,
  count,
  active,
  onClick,
  dense = false,
}: {
  icon?: ComponentType<{ className?: string }>;
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
  dense?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex w-full items-center gap-2 rounded-[6px] px-2.5 text-left transition",
        dense ? "py-1.5" : "py-2",
        active
          ? "border border-[var(--brand-300)] bg-[var(--surface-brand)] text-[var(--brand-800)]"
          : "border border-transparent text-[var(--text-2)] hover:bg-[var(--surface-1)]",
      )}
    >
      {Icon ? <Icon className="h-4 w-4 shrink-0" /> : <span className="w-4 shrink-0" />}
      <span className={cn("min-w-0 flex-1 truncate", dense ? "text-[13px]" : "text-sm font-medium")}>
        {label}
      </span>
      {typeof count === "number" ? (
        <span
          className={cn(
            "shrink-0 font-mono text-[10px] font-semibold tabular-nums",
            active ? "text-[var(--brand-700)]" : "text-[var(--text-4)]",
          )}
        >
          {count}
        </span>
      ) : null}
    </button>
  );
}

/** What an empty shelf says, so an empty Mine or Shared reads as a fact rather than a fault. */
const EMPTY_SCOPE: Partial<Record<DocScope, { title: string; body: string }>> = {
  favorites: { title: "No favourites yet.", body: "Star a document from any card to pin it here." },
  mine: { title: "You haven't made any documents yet.", body: "Anything you create starts here, visible only to you." },
  shared: {
    title: "Nothing shared with you yet.",
    body: "Documents set to everyone, or shared with you by name, show up here.",
  },
};

/**
 * Card grid — the default Docs view (§279). Four columns on a wide screen, then three, two, one;
 * one grid, no gaps, every card the same height so a row lines up.
 */
function DocCardGrid({
  proposals,
  isPending,
  error,
  isWorkspaceEmpty,
  canManageDocs,
  isAdmin,
  scope,
  onCreate,
  onToggleFavorite,
  actions,
  onClearFilters,
}: {
  proposals: ProposalListItem[];
  isPending: boolean;
  error: Error | null;
  isWorkspaceEmpty: boolean;
  canManageDocs: boolean;
  isAdmin: boolean;
  scope: DocScope;
  onCreate: () => void;
  onToggleFavorite: (id: string, next: boolean) => void;
  actions: DocActions;
  onClearFilters: () => void;
}) {
  if (isPending) {
    return <p className="px-5 py-12 text-sm text-[var(--text-4)]">Loading documents…</p>;
  }
  if (error) {
    return <p className="px-5 py-12 text-sm text-[var(--danger-700)]">{error.message}</p>;
  }
  if (proposals.length === 0) {
    const empty = EMPTY_SCOPE[scope];
    return (
      <div className="px-5 py-16 text-center">
        {isWorkspaceEmpty ? (
          <div className="mx-auto max-w-md space-y-3">
            <DocumentPlusIcon className="mx-auto h-8 w-8 text-[var(--text-4)]" />
            <p className="text-sm text-[var(--text-2)]">
              No documents yet — spin one up from a template.
            </p>
            {canManageDocs ? (
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={onCreate}
                leadingIcon={<PlusIcon className="h-4 w-4" />}
              >
                New
              </Button>
            ) : null}
          </div>
        ) : empty ? (
          <div className="mx-auto max-w-md space-y-2">
            <p className="text-sm text-[var(--text-2)]">{empty.title}</p>
            <p className="text-[13px] text-[var(--text-4)]">{empty.body}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-[var(--text-2)]">No documents match this filter.</p>
            <button
              type="button"
              onClick={onClearFilters}
              className="text-sm font-medium text-[var(--brand-700)] hover:underline"
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-3 2xl:grid-cols-4">
      {proposals.map((proposal) => (
        <DocCard
          key={proposal.id}
          proposal={proposal}
          canManageDocs={canManageDocs}
          isAdmin={isAdmin}
          onToggleFavorite={onToggleFavorite}
          actions={actions}
        />
      ))}
    </div>
  );
}

/**
 * `doc-card` (§279). It was a 152px gradient cover with a serif title over a status row: a
 * picture of a document, at 220px a card, which made a library of 23 three pages long and read
 * as 23 different colours. Now it is the facts, small and the same for every document:
 *
 *   PROPOSAL · PROP-2026-014                    ☆ ⋯
 *   Acme rebuild — phase 2 proposal
 *   Acme · Harry                         10 DEC 2026
 *   ───────────────────────────────────────────────
 *   [Draft]                             🔒 Only you
 *
 * The whole card is the link (a stretched `::after` on the title), so the target stays large
 * without the cover. The star and ⋯ sit above it. No side stroke, no colour per card: status and
 * visibility carry the meaning, and dark mode comes from the tokens.
 */
function DocCard({
  proposal,
  canManageDocs,
  isAdmin,
  onToggleFavorite,
  actions,
}: {
  proposal: ProposalListItem;
  canManageDocs: boolean;
  isAdmin: boolean;
  onToggleFavorite: (id: string, next: boolean) => void;
  actions: DocActions;
}) {
  const fav = proposal.isFavorite ?? false;
  const typeLabel = proposal.documentType === "CO" ? "CO" : proposal.documentType;
  // A file-backed document says what it is (Docx / Xlsx / Slides) when it has no number (§215).
  const eyebrow = [typeLabel, proposal.documentNumber || FILE_BACKED_META[proposal.documentType as FileBackedDocumentType]]
    .filter(Boolean)
    .join(" · ");
  // Whose it is, when it isn't yours: the first name is enough on a card. The table has it in full.
  const owner =
    proposal.access && proposal.access !== "owner" && proposal.ownerName
      ? proposal.ownerName.trim().split(/\s+/)[0]
      : null;
  return (
    <article className="relative flex flex-col rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] transition hover:border-[var(--border-1)] hover:shadow-[var(--shadow-sm)]">
      <div className="flex min-w-0 flex-col gap-1 px-3.5 pb-3 pt-2.5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]">
            {eyebrow}
          </span>
          <div className="-mr-1.5 flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => onToggleFavorite(proposal.id, !fav)}
              aria-label={fav ? "Unfavourite" : "Favourite"}
              aria-pressed={fav}
              title={fav ? "Unfavourite" : "Favourite"}
              className={cn(CARD_ICON_BUTTON, fav && "text-[var(--brand-600)] hover:text-[var(--brand-700)]")}
            >
              {fav ? <StarIconSolid className="h-4 w-4" /> : <StarIcon className="h-4 w-4" />}
            </button>
            <DocCardMenu proposal={proposal} canManageDocs={canManageDocs} isAdmin={isAdmin} actions={actions} />
          </div>
        </div>
        {/* Two lines, always: `min-h` holds the second line on a short title so every card in a
            row is the same height and the footers line up (the §236 lesson, at a smaller size). */}
        <h3 className="line-clamp-2 min-h-[40px] text-[14px] font-medium leading-5 text-[var(--text-1)]">
          <DocLink
            doc={proposal}
            className="transition after:absolute after:inset-0 after:rounded-[10px] hover:text-[var(--brand-700)] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[var(--brand-400)]"
          >
            {proposal.title}
          </DocLink>
        </h3>
        <div className="flex items-baseline gap-2">
          <p className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-3)]">
            {proposal.clientName || "No client"}
            {owner ? <span className="text-[var(--text-4)]"> · {owner}</span> : null}
          </p>
          <span className="shrink-0 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-4)]">
            {formatUpdatedAt(proposal.updatedAt)}
          </span>
        </div>
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-[var(--border-3)] px-3.5 py-2">
        <StatusBadge status={proposal.status} />
        <VisibilityTag doc={proposal} className="justify-end" />
      </div>
    </article>
  );
}

function buildPageItems(totalPages: number, currentPage: number) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  const items = new Set<number>([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
  const sorted = [...items].filter((item) => item >= 1 && item <= totalPages).sort((a, b) => a - b);
  const result: Array<number | "ellipsis"> = [];

  sorted.forEach((item, index) => {
    const previous = sorted[index - 1];
    if (previous && item - previous > 1) {
      result.push("ellipsis");
    }
    result.push(item);
  });

  return result;
}

function formatUpdatedAt(value?: string | null) {
  if (!value) {
    return "-";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  const today = new Date();
  const sameDay =
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();

  if (!sameDay) {
    return formatDate(value);
  }

  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}
