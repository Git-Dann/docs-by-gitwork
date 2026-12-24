"use client";

import {
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  BanknotesIcon,
  BriefcaseIcon,
  CalendarDaysIcon,
  DocumentTextIcon,
  FlagIcon,
  SignalIcon,
  Squares2X2Icon,
  SwatchIcon,
  UserGroupIcon,
  BookOpenIcon,
  ChatBubbleLeftRightIcon,
  LifebuoyIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClipboardDocumentListIcon,
  CodeBracketIcon,
  ExclamationTriangleIcon,
  FolderIcon,
  LinkIcon,
  EyeIcon,
  EyeSlashIcon,
  ArrowRightCircleIcon,
  ChevronRightIcon,
  EllipsisHorizontalIcon,
  GlobeAltIcon,
  MagnifyingGlassIcon,
  PauseCircleIcon,
  PencilIcon,
  PlayCircleIcon,
  PlusIcon,
  SparklesIcon,
  TrashIcon,
  VideoCameraIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { CARE_UI_VISIBLE } from "@/lib/care-links";
import { Spinner } from "@/components/ui/motion/spinner";
import { StatusDot } from "@/components/ui/motion/status-dot";
import { Skeleton, SkeletonWidget } from "@/components/ui/motion/skeleton";
import { Avatar } from "@/components/ui/avatar";
import { useCountUp } from "@/components/ui/motion/use-count-up";
import { buttonStyles } from "@/components/ui/button-styles";
import { LogoImagePicker } from "@/components/ui/logo-image-picker";
import { Modal } from "@/components/ui/modal";
import { SectionRail } from "@/components/ui/section-rail";
import { Switch } from "@/components/ui/switch";
import { SlackChannelPicker } from "@/components/clients/slack-channel-picker";
import { CountrySelect, PhoneInput, WebsiteInput } from "@/components/ui/contact-fields";
import { ClientDesignFormModal } from "@/components/clients/client-design-form";
import { ClientDocumentLinks } from "@/components/clients/client-document-links";
import { ClientDocActionsModal } from "@/components/clients/client-doc-actions-modal";
import { ConvertLeadModal, LeadCrm } from "@/components/clients/lead-crm";
import { ClientDriveArchiveButton } from "@/components/clients/client-drive-archive-button";
import { ClientPlatformFormModal } from "@/components/clients/client-platform-form";
import { StatusBadge } from "@/components/status-badge";
import {
  useClientDetail,
  useClientMeetings,
  useClientSlackActivity,
  useRetryClientSlackDigest,
  useIngestClientMeeting,
  useLinkMeetingActionItemTask,
  useToggleMeetingActionItem,
  useUpdateMeetingDecision,
  useCreateClientDesign,
  useCreateClientPlatform,
  useDeleteClientDesign,
  useDeleteClientPlatform,
  useRevealClientBank,
  useSetClientStatus,
  useUpdateClient,
  useUpdateClientDesign,
  useUpdateClientPlatform,
  useTeamMembers,
  useUpdateClientProductTeam,
  type ClientSlackActivity,
} from "@/hooks/use-proposals";
import { useSetWikiMeetingShared, useSetWikiMeetingsEnabled, useWikiShareableMeetings } from "@/hooks/use-wiki";
import { useCreateTask, useDeleteTask, useTasks } from "@/hooks/use-tasks";
import { usePermissions } from "@/hooks/use-permissions";
import { cn, formatDate, taskRef } from "@/lib/format";
import { PlatformMark } from "@/lib/platform-icons";
import { daysUntil, endDateState } from "@/lib/client-end-date";
import { RENEWAL_OVERDUE_DAYS, renewalTone } from "@/lib/wiki-platforms";
import { ClientDriveFiles } from "@/components/clients/client-drive-files";
import { driveFolderIdFromUrl } from "@/lib/client-drive";
import { portalSectionNumbers } from "@/lib/client-portal-layout";
import { meetingStatusChip, recordedLabel } from "@/lib/meeting-status";
import { ClientDevelopersCard } from "@/components/clients/client-developers-card";
import { AssignDevelopersPanel } from "@/components/codeclear/assign-developers-dialog";
import { ClientLifecycleCard } from "@/components/clients/client-lifecycle";
import { ClientDeliveryCard } from "@/components/clients/client-delivery-card";
import { ClientFactsCard } from "@/components/clients/client-facts-card";
import { ClientProjectsCard } from "@/components/projects/client-projects-card";
import { useClientProjects } from "@/hooks/use-projects";
import { ClientIntegrationsCard } from "@/components/integrations/client-integrations-card";
import { useClientIntegrations } from "@/hooks/use-integrations";
import { ClientPulseCard } from "@/components/clients/client-portal-cards";
import { apiFetch, fetchSlackChannels, getClientMeeting, type SlackAvailableChannel, type ScribeMeeting, type ScribeCandidate, type ScribeActionItem } from "@/lib/api";
import type { StaffRoster } from "@/lib/staff";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { Markdown } from "@/lib/markdown";
import {
  MEETING_KIND_LABEL,
  SERIES_TONE_CLASS,
  emailDomain,
  groupByOwner,
  likelyHomeDomain,
  makePeopleResolver,
  meetingKind,
  meetingSeries,
  nameFromEmail,
  parseTranscript,
  speakerShare,
  splitOwners,
  type DirectoryPerson,
} from "@/lib/meeting-insights";
import {
  ActionRow,
  MeetingKindTile,
  NoteCard,
  OwnerActionGroups,
  PeopleStack,
  PersonCard,
  SeriesChip,
  TranscriptView,
  type MeetingClient,
} from "@/components/clients/meetings/meeting-bits";
import { AudioPlayer, type PlayerHandle } from "@/components/recordings/audio-player";
import { clock } from "@/lib/recordings";
import { TASK_STATUS_LABELS } from "@/types/tasks";
import type {
  ClientBankReveal,
  ClientBankSummary,
  ClientDetailRecord,
  ClientDesignRecord,
  ClientPlatformRecord,
  ClientEngagementType,
} from "@/types/client";
import { AskDispatchIcon } from "@/components/dispatch/ask-dispatch";
import { activeDevCount as countActiveDevs } from "@/lib/client-developers";

type EditFormState = {
  name: string;
  logoUrl: string;
  website: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  postcode: string;
  country: string;
  notes: string;
  primaryContactName: string;
  primaryContactEmail: string;
  primaryContactPhone: string;
  googleDriveFolderUrl: string;
  slackChannelId: string;
  slackInternalChannelId: string;
  slackInternalChannelName: string;
  slackExternalChannelId: string;
  slackExternalChannelName: string;
  retainerDays: string;
  retainerDaysUsed: string;
  /** Engagement structure ("" = unset). */
  engagementType: ClientEngagementType | "";
  /** Project end date as YYYY-MM-DD ("" = ongoing/unset). */
  endDate: string;
  /** Gitwork product/account leads shown on the wiki header (User ids, in order). */
  productTeamUserIds: string[];
};

/** Field-type validation for the edit-client form. Returns the first error, or null if valid. */
function validateEditForm(f: EditFormState): string | null {
  const email = f.primaryContactEmail.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "Enter a valid contact email address.";
  }
  // Website is stored with the https:// scheme; require a dotted host.
  if (f.website.trim() && !/\.[a-z]{2,}/i.test(f.website.replace(/^https?:\/\//i, "").trim())) {
    return "Enter a valid website address (e.g. client.com).";
  }
  for (const [label, url] of [
    ["Google Drive folder", f.googleDriveFolderUrl],
  ] as const) {
    const v = url.trim();
    if (v && !/^https?:\/\/\S+\.\S+/i.test(v)) {
      return `Enter a valid ${label} URL (including https://).`;
    }
  }
  for (const [label, days] of [
    ["Retainer days", f.retainerDays],
    ["Used this month", f.retainerDaysUsed],
  ] as const) {
    const t = days.trim();
    if (t !== "" && (!Number.isInteger(Number(t)) || Number(t) < 0 || Number(t) > 31)) {
      return `${label} must be a whole number between 0 and 31.`;
    }
  }
  return null;
}

/** Official Slack mark (4-colour). Labels the Internal / External channel fields. */
/**
 * Slack isn't carried by Simple Icons (Slack asked for its removal), and Dan's rule is never to
 * redraw a logo, so a Slack channel gets the generic outline chat icon.
 */
function SlackGlyph({ className }: { className?: string }) {
  return <ChatBubbleLeftRightIcon className={cn(className, "text-[var(--text-3)]")} aria-hidden />;
}

const ENGAGEMENT_LABEL: Record<ClientEngagementType, string> = {
  FIXED_SCOPE: "Fixed scope",
  PHASED: "Phased",
  ROLLING: "Rolling",
  RETAINER: "Retainer",
};

const heroLink =
  "inline-flex max-w-full items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2 py-1 text-[12px] font-medium text-[var(--text-2)] transition-colors hover:border-[var(--brand-400)] hover:text-[var(--brand-700)] [&>*:last-child]:truncate";

/** The client's status as a dot and a word. Active is quiet; paused and pending ask for a look. */
function ClientStatusChip({ status }: { status: ClientDetailRecord["client"]["status"] }) {
  const map: Record<string, { label: string; tone: "success" | "warning" | "info" | "neutral" | "brand"; text: string }> = {
    ACTIVE: { label: "Active", tone: "success", text: "text-emerald-700" },
    INACTIVE: { label: "Paused", tone: "warning", text: "text-amber-700" },
    PENDING_REVIEW: { label: "Pending review", tone: "info", text: "text-blue-700" },
    LEAD: { label: "Lead", tone: "brand", text: "text-[var(--brand-700)]" },
  };
  const m = map[status] ?? { label: status.toLowerCase().replace(/_/g, " "), tone: "neutral" as const, text: "text-[var(--text-3)]" };
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--border-2)] bg-[var(--surface-0)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em]", m.text)}
      style={{ fontFamily: "var(--font-mono)" }}
    >
      <StatusDot tone={m.tone} size="xs" />
      {m.label}
    </span>
  );
}

/** Up to this many designs sit one per row; more go two across. */
const DESIGN_TILES_MAX = 3;

const heroFact = "inline-flex items-center gap-1";
const heroFactIcon = "h-3.5 w-3.5 shrink-0 text-[var(--text-4)]";

/**
 * The engagement's end date, coloured only when it means something: amber inside 30 days, red
 * once it has passed (and worded as "Ended"). Otherwise it reads like the other facts.
 */
function EndDateFact({ endDate }: { endDate: string }) {
  const { days, state } = endDateState(endDate);
  const tone = state === "past" ? "text-red-700" : state === "soon" ? "text-amber-700" : undefined;
  return (
    <span className={cn(heroFact, tone)} title={state === "past" ? "This engagement's end date has passed" : state === "soon" ? `Ends in ${days} day${days === 1 ? "" : "s"}` : undefined}>
      <FlagIcon aria-hidden className={cn(heroFactIcon, tone && "text-current")} />
      {state === "past" ? "Ended" : "Ends"} {formatDate(endDate)}
    </span>
  );
}

/**
 * A platform's renewal line: amber inside a fortnight, red once passed (the wiki's rule,
 * src/lib/wiki-platforms.ts). A date more than RENEWAL_OVERDUE_DAYS gone reads neutral, because
 * nobody updates it after renewing and a permanent red line teaches everyone to ignore it.
 */
function renewalTextTone(renewsOn: string): string {
  const days = daysUntil(renewsOn);
  if (!Number.isFinite(days) || days < -RENEWAL_OVERDUE_DAYS) return "text-[var(--text-3)]";
  const tone = renewalTone(days);
  return tone === "overdue" ? "text-red-700" : tone === "soon" ? "text-amber-700" : "text-[var(--text-3)]";
}

const actionMenuPanel =
  "z-50 mt-1.5 w-56 rounded-[10px] border border-[rgba(0,0,0,0.10)] bg-white p-1.5 shadow-[0_12px_32px_-4px_rgba(0,0,0,0.18)] focus:outline-none";
const actionMenuItem =
  "flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] font-medium text-[var(--text-2)] transition data-[focus]:bg-[var(--surface-1)] data-[focus]:text-[var(--text-1)] disabled:opacity-50";

export function ClientDetail({ slug }: { slug: string }) {
  const router = useRouter();
  const { data, isPending, error } = useClientDetail(slug);
  const [editing, setEditing] = useState(false);
  // 14 // DOCUMENTS shows Foundry docs + links, or the client's Google Drive folder. Null
  // until someone picks a tab: the card then opens on whichever has something in it.
  const [docsTab, setDocsTab] = useState<"docs" | "drive" | null>(null);
  const [editForm, setEditForm] = useState<EditFormState | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [bankOpen, setBankOpen] = useState(false);
  const [platformModal, setPlatformModal] = useState<{
    open: boolean;
    platform: ClientPlatformRecord | null;
  }>({ open: false, platform: null });
  const [platformError, setPlatformError] = useState<string | null>(null);
  const [deletingPlatformId, setDeletingPlatformId] = useState<string | null>(null);

  const [designModal, setDesignModal] = useState<{
    open: boolean;
    design: ClientDesignRecord | null;
  }>({ open: false, design: null });
  const [designError, setDesignError] = useState<string | null>(null);
  const [deletingDesignId, setDeletingDesignId] = useState<string | null>(null);

  // Which doc's actions popup is open (by id, so it reflects live inWiki/share state on refetch).
  const [docActionsId, setDocActionsId] = useState<string | null>(null);

  const updateClientMutation = useUpdateClient(slug);
  const productTeamMutation = useUpdateClientProductTeam(slug);
  const createPlatformMutation = useCreateClientPlatform(slug);
  const createDesignMutation = useCreateClientDesign(slug);
  const slackActivity = useClientSlackActivity(slug);
  const retrySlackDigest = useRetryClientSlackDigest(slug);
  const setStatus = useSetClientStatus(slug);
  const { canViewPulse, canManageClients, canViewClientFinancials, isAdminOrAbove } = usePermissions();
  // Connecting a client's tools writes to their whole board: Admin+ (the API enforces it too).
  const canManageIntegrations = canManageClients && isAdminOrAbove;
  // Pause (→ INACTIVE) modal state.
  const [pausing, setPausing] = useState(false);
  const [resumeAtInput, setResumeAtInput] = useState("");
  const [pauseNoteInput, setPauseNoteInput] = useState("");
  const [statusError, setStatusError] = useState<string | null>(null);
  // Lead → client conversion dialog.
  const [converting, setConverting] = useState(false);
  // Whether Projects and Integrations have anything to show (§394). Called before the early
  // returns below (hooks must run every render); a suggested client asks for neither.
  const suggestedClient = data?.client.source === "SUGGESTED";
  const projectsQ = useClientProjects(data && !suggestedClient ? slug : null);
  const integrationsQ = useClientIntegrations(slug, Boolean(data) && !suggestedClient && canManageIntegrations);

  if (isPending) {
    // The page's own shape, so nothing jumps when it arrives (docs/motion.md: a skeleton should
    // look like what replaces it).
    return (
      <div className="space-y-5" role="status" aria-label="Loading client">
        <SkeletonWidget className="h-[176px] rounded-[10px]" />
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <SkeletonWidget key={i} className="h-[118px] rounded-[10px]" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <SkeletonWidget className="h-[220px] rounded-[10px]" />
          <SkeletonWidget className="h-[220px] rounded-[10px]" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="widget-card">
        <div className="widget-body py-16 text-center">
          <p className="text-sm text-rose-700">
            {(error as Error)?.message ?? "Client unavailable"}
          </p>
        </div>
      </div>
    );
  }

  const { client, lifecycle, proposals, proofDocuments, platforms, designs, documentLinks, pulseScans, supportClient, placements, studies, touchpoints } = data;
  // Nothing linked but a Drive folder is: open on Drive, or the card reads as empty when it isn't.
  const docsView =
    docsTab ??
    (proposals.length + documentLinks.length === 0 && driveFolderIdFromUrl(client.googleDriveFolderUrl) ? "drive" : "docs");
  const isSuggested = client.source === "SUGGESTED";
  // Leads show only the lead workspace + contact/notes — project/delivery info is hidden
  // until they become a client (status flips to ACTIVE via "Convert to client").
  const isLead = client.status === "LEAD";
  // The Portal card's rule, not every open placement: Off Bench devs are on the card below,
  // labelled, but not in the number (Wedge read "4 devs" on its card and "6" here).
  const activeDevCount = countActiveDevs(placements ?? []);

  // Projects and Integrations sit on the page only once there's something in them (§394): an
  // empty Projects card and a Jira invite "waiting for the client" were permanent fixtures on
  // every client. Starting either is in Edit client. React Query shares these with the cards.
  const hasProjects = (projectsQ.data?.projects.length ?? 0) > 0;
  const liveIntegrations = (integrationsQ.data?.connections ?? []).some(
    (c) => c.status === "CONNECTED" || c.status === "NEEDS_RECONNECT",
  );
  const showProjects = !isSuggested && hasProjects;
  const showIntegrations = !isSuggested && canManageIntegrations && liveIntegrations;

  // Which optional cards show, so the numbers run in sequence with no gaps.
  const showBilling = Boolean(
    client.legalCompanyName || client.vatNumber || client.companyNumber || client.invoiceEmail || client.billingAddressLine1,
  );
  // Studies left the client page (Dan, Nov 2026): research isn't client delivery. It's still in Pulse.
  const bottomCards = (canViewPulse ? 1 : 0) + (client.notes ? 1 : 0) + (lifecycle.length > 0 ? 1 : 0);
  const num = portalSectionNumbers((section) => {
    switch (section) {
      case "statPulse":
      case "pulse":
        return canViewPulse;
      case "billing":
        return showBilling;
      case "notes":
        return Boolean(client.notes);
      case "proof":
        return proofDocuments.length > 0;
      case "lifecycle":
        return lifecycle.length > 0;
      case "timeline":
      case "facts":
        return !isSuggested;
      case "projects":
        return showProjects;
      case "integrations":
        return showIntegrations;
      default:
        return true;
    }
  });
  // Cards rise in one after another, in page order (docs/motion.md: motion-rise).
  let riseIndex = 0;
  const rise = () => ({ animationDelay: `${Math.min(riseIndex++, 10) * 40}ms` });

  async function changeStatus(
    status: "ACTIVE" | "INACTIVE" | "LEAD",
    extra?: { resumeAt?: string | null; pauseNote?: string | null },
  ) {
    setStatusError(null);
    try {
      await setStatus.mutateAsync({ status, ...extra });
      setPausing(false);
      setResumeAtInput("");
      setPauseNoteInput("");
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Status change failed");
    }
  }
  const activationChecklist = buildActivationChecklist({
    client,
    proposals,
    platforms,
    designs,
    // The bank summary only reaches financial viewers (§434); for anyone else "Not on file" would be wrong.
    showBank: canViewClientFinancials,
  });

  function openEdit() {
    setEditForm({
      name: client.name,
      logoUrl: client.logoUrl ?? "",
      website: client.website ?? "",
      addressLine1: client.addressLine1 ?? "",
      addressLine2: client.addressLine2 ?? "",
      city: client.city ?? "",
      postcode: client.postcode ?? "",
      country: client.country ?? "",
      notes: client.notes ?? "",
      primaryContactName: client.primaryContactName ?? "",
      primaryContactEmail: client.primaryContactEmail ?? "",
      primaryContactPhone: client.primaryContactPhone ?? "",
      googleDriveFolderUrl: client.googleDriveFolderUrl ?? "",
      slackChannelId: client.slackChannelId ?? "",
      slackInternalChannelId: client.slackInternalChannelId ?? "",
      slackInternalChannelName: client.slackInternalChannelName ?? "",
      slackExternalChannelId: client.slackExternalChannelId ?? "",
      slackExternalChannelName: client.slackExternalChannelName ?? "",
      retainerDays: client.retainerDays != null ? String(client.retainerDays) : "",
      retainerDaysUsed: client.retainerDaysUsed != null ? String(client.retainerDaysUsed) : "",
      engagementType: client.engagementType ?? "",
      endDate: client.endDate ? client.endDate.slice(0, 10) : "",
      productTeamUserIds: client.productTeamUserIds ?? [],
    });
    setEditing(true);
  }

  async function handleSaveClient() {
    if (!editForm) return;
    const validationError = validateEditForm(editForm);
    if (validationError) {
      setEditError(validationError);
      return;
    }
    setEditError(null);
    try {
      const updated = await updateClientMutation.mutateAsync({
        // "" clears a field. Leaving empties out meant a phone number or logo could be changed
        // but never removed: the form closed as if it had saved.
        name: editForm.name,
        logoUrl: editForm.logoUrl,
        website: editForm.website,
        addressLine1: editForm.addressLine1,
        addressLine2: editForm.addressLine2,
        city: editForm.city,
        postcode: editForm.postcode,
        country: editForm.country,
        notes: editForm.notes,
        primaryContactName: editForm.primaryContactName,
        primaryContactEmail: editForm.primaryContactEmail,
        primaryContactPhone: editForm.primaryContactPhone,
        googleDriveFolderUrl: editForm.googleDriveFolderUrl,
        slackChannelId: editForm.slackChannelId,
        slackInternalChannelId: editForm.slackInternalChannelId,
        slackInternalChannelName: editForm.slackInternalChannelName,
        slackExternalChannelId: editForm.slackExternalChannelId,
        slackExternalChannelName: editForm.slackExternalChannelName,
        // Only someone shown the retainer sends it back (§434); the server drops it from anyone else.
        ...(canViewClientFinancials
          ? {
              retainerDays: editForm.retainerDays.trim() === "" ? null : Number(editForm.retainerDays),
              retainerDaysUsed: editForm.retainerDaysUsed.trim() === "" ? null : Number(editForm.retainerDaysUsed),
            }
          : {}),
        engagementType: editForm.engagementType === "" ? null : editForm.engagementType,
        endDate: editForm.endDate.trim() === "" ? null : editForm.endDate,
      });
      // Product team saves via its own endpoint (String[] doesn't fit the contact
      // update path). Only write when it actually changed.
      const prevTeam = client.productTeamUserIds ?? [];
      const nextTeam = editForm.productTeamUserIds;
      const teamChanged =
        prevTeam.length !== nextTeam.length || prevTeam.some((id, i) => id !== nextTeam[i]);
      if (teamChanged) {
        await productTeamMutation.mutateAsync(nextTeam);
      }
      setEditing(false);
      setEditForm(null);
      // Renaming changes the slug; the current route (/app/portal/[oldSlug]) would 404
      // ("client not found") on refetch. Move to the new slug when it changes.
      const nextSlug = updated?.client?.slug;
      if (nextSlug && nextSlug !== slug) {
        router.replace(`/app/portal/${nextSlug}`);
      }
    } catch (err) {
      setEditError((err as Error).message);
    }
  }

  async function handleSavePlatform(input: {
    name: string;
    platformType?: string;
    url?: string;
    stagingUrl?: string;
    repoUrl?: string;
    username?: string;
    password?: string;
    notes?: string;
  }) {
    setPlatformError(null);
    try {
      if (!platformModal.platform) {
        await createPlatformMutation.mutateAsync(input);
      }
      setPlatformModal({ open: false, platform: null });
    } catch (err) {
      setPlatformError((err as Error).message);
    }
  }

  async function handleSaveDesign(input: {
    name: string;
    url?: string;
    notes?: string;
  }) {
    setDesignError(null);
    try {
      if (!designModal.design) {
        await createDesignMutation.mutateAsync(input);
      }
      setDesignModal({ open: false, design: null });
    } catch (err) {
      setDesignError((err as Error).message);
    }
  }

  const addressParts = [
    client.addressLine1,
    client.addressLine2,
    client.city,
    client.postcode,
    client.country,
  ].filter(Boolean);

  return (
    <div className="space-y-5">

      {client.status === "PENDING_REVIEW" && (
        <PendingReviewBanner
          slug={slug}
          companyName={client.legalCompanyName ?? client.name}
          checklist={activationChecklist}
        />
      )}

      {/* ── 01 // CLIENT RECORD ── */}
      <section className="widget-card">
        <div className="widget-header">
          <span className="widget-header__label">
            <span className="widget-header__label--number">01</span>
            {" // CLIENT RECORD"}
          </span>
          <div className="flex items-center gap-2">
            {isSuggested && (
              <span className="flex items-center gap-1 rounded-[4px] border border-[rgba(0,0,0,0.08)] bg-[var(--surface-1)] px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.08em] text-[var(--text-3)]"
                style={{ fontFamily: "var(--font-mono)" }}>
                <SparklesIcon className="h-3 w-3 text-[var(--brand-700)]" />
                Suggested
              </span>
            )}
            <AskDispatchIcon clientSlug={client.slug} clientName={client.name} />
            {CARE_UI_VISIBLE && supportClient && (
              <Link
                href="/app/care"
                title="Open in Care"
                className="flex items-center gap-1 rounded-[4px] border border-[var(--mist-border)] bg-[var(--mist)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--brand-700)] transition hover:opacity-80"
                style={{ fontFamily: "var(--font-mono)" }}
              >
                <LifebuoyIcon className="h-3 w-3" />
                Care
              </Link>
            )}
            {canManageClients && !isSuggested && client.status === "LEAD" && (
              <Button type="button" variant="primary" size="xs" onClick={() => setConverting(true)}>
                <ArrowRightCircleIcon className="h-3 w-3" />
                Convert to client
              </Button>
            )}
            {canManageClients && (
              <Menu as="div" className="relative">
                <MenuButton
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[var(--border-2)] bg-white text-[var(--text-3)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
                  aria-label="Client actions"
                  title="Client actions"
                >
                  <EllipsisHorizontalIcon className="h-4 w-4" />
                </MenuButton>
                <MenuItems anchor="bottom end" className={actionMenuPanel}>
                  <MenuItem>
                    <button type="button" className={actionMenuItem} onClick={openEdit}>
                      <PencilIcon className="h-4 w-4 text-[var(--text-4)]" />
                      Edit client
                    </button>
                  </MenuItem>
                  {client.status === "ACTIVE" && (
                    <MenuItem>
                      <button
                        type="button"
                        className={actionMenuItem}
                        onClick={() => setPausing(true)}
                      >
                        <PauseCircleIcon className="h-4 w-4 text-[var(--text-4)]" />
                        Pause client
                      </button>
                    </MenuItem>
                  )}
                  {client.status === "INACTIVE" && (
                    <MenuItem>
                      <button
                        type="button"
                        className={actionMenuItem}
                        onClick={() => changeStatus("ACTIVE")}
                        disabled={setStatus.isPending}
                      >
                        <PlayCircleIcon className="h-4 w-4 text-[var(--text-4)]" />
                        Reactivate client
                      </button>
                    </MenuItem>
                  )}
                  {!isSuggested && !isLead && (
                    <MenuItem>
                      <ClientDriveArchiveButton slug={slug} presentation="menuItem" />
                    </MenuItem>
                  )}
                </MenuItems>
              </Menu>
            )}
          </div>
        </div>

        {/* Paused banner — shown for INACTIVE clients with the pick-back-up date + reason. */}
        {client.status === "INACTIVE" && (
          <div className="border-t border-[var(--border-3)] bg-amber-50 px-6 py-3 text-sm dark:bg-amber-950/30">
            <span className="font-medium text-amber-800 dark:text-amber-300">Paused.</span>{" "}
            <span className="text-amber-700 dark:text-amber-200">
              {client.resumeAt ? `Pick back up ${formatDate(client.resumeAt)}.` : "No resume date set."}
              {client.pauseNote ? ` ${client.pauseNote}` : ""}
            </span>
          </div>
        )}
        {statusError && (
          <div className="border-t border-[var(--border-3)] bg-rose-50 px-6 py-2 text-sm text-rose-700">{statusError}</div>
        )}

        <div className="relative overflow-hidden">
          {/* A quiet brand wash behind the identity, so the record reads as the page's hero. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,var(--surface-brand-soft)_0%,transparent_55%)]"
          />
          <div className="relative flex flex-wrap items-start gap-5 p-6">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-[12px] sm:h-[72px] sm:w-[72px] border border-[var(--border-2)] bg-[var(--surface-0)] shadow-[var(--shadow-xs)]">
              {client.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={client.logoUrl} alt={`${client.name} logo`} className="h-full w-full object-cover" />
              ) : (
                <span className="text-2xl font-semibold text-[var(--brand-700)]" style={{ fontFamily: "var(--font-display)" }}>
                  {client.name.charAt(0).toUpperCase()}
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1 basis-[240px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h2
                  className="min-w-0 text-[32px] leading-none tracking-[-0.03em] text-[var(--text-1)] [overflow-wrap:anywhere]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {client.name}
                </h2>
                <ClientStatusChip status={client.status} />
              </div>

              {/* Key facts, in the readout voice. */}
              <p
                className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-[0.08em] text-[var(--text-3)]"
                style={{ fontFamily: "var(--font-mono)" }}
              >
                <span className={heroFact}>
                  <CalendarDaysIcon aria-hidden className={heroFactIcon} />
                  Client since {new Date(client.createdAt).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}
                </span>
                {client.engagementType ? (
                  <>
                    <span aria-hidden className="text-[var(--text-4)]">·</span>
                    <span className={heroFact}>
                      <BriefcaseIcon aria-hidden className={heroFactIcon} />
                      {ENGAGEMENT_LABEL[client.engagementType]}
                    </span>
                  </>
                ) : null}
                {client.endDate ? (
                  <>
                    <span aria-hidden className="text-[var(--text-4)]">·</span>
                    <EndDateFact endDate={client.endDate} />
                  </>
                ) : null}
                {!isLead && activeDevCount > 0 ? (
                  <>
                    <span aria-hidden className="text-[var(--text-4)]">·</span>
                    <span className={heroFact}>
                      <UserGroupIcon aria-hidden className={heroFactIcon} />
                      {activeDevCount} dev{activeDevCount === 1 ? "" : "s"} on it
                    </span>
                  </>
                ) : null}
              </p>

              {/* Where the client lives elsewhere. */}
              {(client.website || client.googleDriveFolderUrl || client.slackInternalChannelName) && (
                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  {client.website && (
                    <a
                      href={client.website.startsWith("http") ? client.website : `https://${client.website}`}
                      target="_blank"
                      rel="noreferrer"
                      className={heroLink}
                    >
                      <GlobeAltIcon className="h-3.5 w-3.5 text-[var(--brand-700)]" />
                      {client.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                    </a>
                  )}
                  {client.googleDriveFolderUrl && (
                    <a href={client.googleDriveFolderUrl} target="_blank" rel="noreferrer" className={heroLink}>
                      <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 text-[var(--text-4)]" />
                      Google Drive
                    </a>
                  )}
                  {client.slackInternalChannelName && (client.slackInternalChannelId ?? client.slackChannelId) && (
                    <a
                      href={`https://slack.com/app_redirect?channel=${client.slackInternalChannelId ?? client.slackChannelId}`}
                      target="_blank"
                      rel="noreferrer"
                      className={heroLink}
                    >
                      <SlackGlyph className="h-3.5 w-3.5" />#{client.slackInternalChannelName}
                    </a>
                  )}
                </div>
              )}
            </div>

            {/* Quick actions. */}
            <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:justify-end sm:self-end">
              {client.bank?.onFile && (
                <Button type="button" variant="secondary" size="sm" onClick={() => setBankOpen(true)}>
                  <BanknotesIcon className="h-4 w-4 text-[var(--brand-700)]" />
                  Bank details
                </Button>
              )}
              {!isLead && (
                <Link href={`/app/portal/${slug}/tasks`} className={buttonStyles({ variant: "secondary", size: "sm" })}>
                  <ClipboardDocumentListIcon className="h-4 w-4 text-[var(--text-3)]" />
                  Tasks
                </Link>
              )}
              {!isLead && (
                <Link href={`/app/portal/${slug}/wiki`} title="Open knowledge wiki" className={buttonStyles({ variant: "primary", size: "sm" })}>
                  <BookOpenIcon className="h-4 w-4" />
                  Open wiki
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Lead CRM (LEAD only) — 02 pipeline · 03 next steps · 04 automation · 05 activity. */}
      {isLead && (
        <LeadCrm slug={slug} client={client} touchpoints={touchpoints} canManage={canManageClients} />
      )}

      {/* ── 06 // CONTACT — lead standalone (clients show Contact beside Slack above) ── */}
      {isLead && (
        <section className="widget-card">
          <div className="widget-header">
            <span className="widget-header__label">
              <span className="widget-header__label--number">{isLead ? "06" : "08"}</span>
              {" // CONTACT"}
            </span>
            {canManageClients && (
              <Button type="button" variant="secondary" size="xs" onClick={openEdit}>
                <PencilIcon className="h-3 w-3" />
                Edit
              </Button>
            )}
          </div>
          <div className="p-6">
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {(client.primaryContactName || client.primaryContactEmail || client.primaryContactPhone) && (
                <div className="space-y-1.5">
                  <p className="widget-data-label mb-2">Primary contact</p>
                  {client.primaryContactName && (
                    <p className="text-sm font-medium text-[var(--text-1)]">
                      {client.primaryContactName}
                    </p>
                  )}
                  {client.primaryContactEmail && (
                    <a
                      href={`mailto:${client.primaryContactEmail}`}
                      className="block text-sm text-[var(--brand-700)] hover:underline"
                    >
                      {client.primaryContactEmail}
                    </a>
                  )}
                  {client.primaryContactPhone && (
                    <a
                      href={`tel:${client.primaryContactPhone}`}
                      className="block text-sm text-[var(--text-2)]"
                    >
                      {client.primaryContactPhone}
                    </a>
                  )}
                </div>
              )}

              {client.website && (
                <div className="space-y-1.5">
                  <p className="widget-data-label mb-2">Website</p>
                  <a
                    href={client.website.startsWith("http") ? client.website : `https://${client.website}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm text-[var(--brand-700)] hover:underline"
                  >
                    {client.website.replace(/^https?:\/\//, "")}
                  </a>
                </div>
              )}

              {addressParts.length > 0 && (
                <div className="space-y-1.5">
                  <p className="widget-data-label mb-2">Address</p>
                  {[client.addressLine1, client.addressLine2].filter(Boolean).map((line, i) => (
                    <p key={i} className="text-sm text-[var(--text-2)]">{line}</p>
                  ))}
                  {(client.city || client.postcode) && (
                    <p className="text-sm text-[var(--text-2)]">
                      {[client.city, client.postcode].filter(Boolean).join(", ")}
                    </p>
                  )}
                  {client.country && (
                    <p className="text-sm text-[var(--text-2)]">{client.country}</p>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Lead-only 07 // MEETING NOTES + 08 // NOTES, side by side, equal height. */}
      {isLead && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="widget-card">
            <MeetingNotesSection slug={slug} number="07" />
          </section>
          <section className="widget-card">
            <div className="widget-header">
              <span className="widget-header__label">
                <span className="widget-header__label--number">08</span>
                {" // NOTES"}
              </span>
              {canManageClients && (
                <Button type="button" variant="secondary" size="xs" onClick={openEdit}>
                  <PencilIcon className="h-3 w-3" />
                  Edit
                </Button>
              )}
            </div>
            <div className="p-6">
              {client.notes ? (
                <p className="whitespace-pre-wrap text-sm leading-6 text-[var(--text-2)]">
                  {client.notes}
                </p>
              ) : (
                <p className="text-sm text-[var(--text-4)]">No notes yet — add some via Edit.</p>
              )}
            </div>
          </section>
        </div>
      )}

      {!isLead && (
        <>
      {/* ── STATS ── */}
      <div className={cn("grid grid-cols-2 gap-3 sm:gap-4", canViewPulse ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
        <StatCard number={num.statDocs} label="DOCS" value={proposals.length} icon={DocumentTextIcon} style={rise()} />
        <StatCard number={num.statPlatforms} label="PLATFORMS" value={platforms.length} icon={Squares2X2Icon} style={rise()} />
        <StatCard number={num.statDesigns} label="DESIGNS" value={designs.length} icon={SwatchIcon} style={rise()} />
        {canViewPulse ? <StatCard number={num.statPulse} label="PULSE SCANS" value={pulseScans.length} icon={SignalIcon} style={rise()} /> : null}
        {/* No "Tasks →" here: the header's Tasks button already goes there. */}
        <StatCard number={num.statDevs} label="DEVS" value={activeDevCount} icon={UserGroupIcon} style={rise()} />
      </div>

      {/* ── SLACK ACTIVITY + CONTACT ── Contact sets the row's height; Slack (lg:h-0 + min-h-full)
          takes that height and scrolls its digest inside, so neither card is left with a hole. */}
      <div className="grid items-stretch gap-4 lg:min-h-[220px] lg:grid-cols-2">
      <section className="widget-card motion-rise flex flex-col lg:h-0 lg:min-h-full" style={rise()}>
        <div className="widget-header">
          <span className="widget-header__label">
            <span className="widget-header__label--number">{num.slack}</span>
            {" // SLACK ACTIVITY"}
          </span>
          <div className="flex items-center gap-2">
            {slackActivity.data?.channelName && client.slackChannelId && (
              <a
                href={`https://slack.com/app_redirect?channel=${client.slackChannelId}`}
                target="_blank"
                rel="noreferrer"
                className="widget-header__status hover:text-[var(--brand-700)] transition-colors"
                title="Open in Slack"
              >
                <ChatBubbleLeftRightIcon className="h-3 w-3" />
                {slackActivity.data.channelName}
              </a>
            )}
            {slackActivity.data?.configured && (
              <button
                type="button"
                onClick={() => void slackActivity.refetch()}
                disabled={slackActivity.isFetching}
                className="rounded-[4px] p-1 text-[var(--text-4)] hover:bg-[var(--surface-1)] hover:text-[var(--brand-700)] transition-colors"
                title="Refresh"
              >
                <ArrowPathIcon className={cn("h-3.5 w-3.5", slackActivity.isFetching && "animate-spin")} />
              </button>
            )}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <SlackActivityBody
            data={slackActivity.data}
            isLoading={slackActivity.isPending}
            onConfigureClick={canManageClients ? openEdit : undefined}
            onRetry={() => retrySlackDigest.mutate()}
            retrying={retrySlackDigest.isPending}
            summaryOnly
          />
        </div>
      </section>
      <ContactCard client={client} number={num.contact} onEdit={canManageClients ? openEdit : undefined} style={rise()} />
      </div>

      {/* ── 09 // BILLING ── */}
      {(client.legalCompanyName ||
        client.vatNumber ||
        client.companyNumber ||
        client.invoiceEmail ||
        client.billingAddressLine1) && (
        <section className="widget-card motion-rise" style={rise()}>
          <div className="widget-header">
            <span className="widget-header__label">
              <span className="widget-header__label--number">{num.billing}</span>
              {" // BILLING"}
            </span>
            {canManageClients ? (
              <Button type="button" variant="secondary" size="xs" onClick={openEdit}>
                <PencilIcon className="h-3 w-3" />
                Edit
              </Button>
            ) : null}
          </div>
          <div className="p-6">
            <div className="grid gap-6 sm:grid-cols-3">
              {client.legalCompanyName && (
                <div className="space-y-1.5">
                  <p className="widget-data-label mb-2">Registered name</p>
                  <p className="text-sm text-[var(--text-1)]">{client.legalCompanyName}</p>
                </div>
              )}
              {client.companyNumber && (
                <div className="space-y-1.5">
                  <p className="widget-data-label mb-2">Company number</p>
                  <p className="font-mono text-sm text-[var(--text-1)]">{client.companyNumber}</p>
                </div>
              )}
              {client.vatNumber && (
                <div className="space-y-1.5">
                  <p className="widget-data-label mb-2">VAT number</p>
                  <p className="font-mono text-sm text-[var(--text-1)]">{client.vatNumber}</p>
                </div>
              )}
              {client.invoiceEmail && (
                <div className="space-y-1.5">
                  <p className="widget-data-label mb-2">Invoice email</p>
                  <p className="text-sm text-[var(--text-1)] [overflow-wrap:anywhere]">
                    {client.invoiceEmail}
                  </p>
                </div>
              )}
            </div>
            {client.billingAddressLine1 && (
              <div className="mt-6 border-t border-[var(--border-3)] pt-5">
                <p className="widget-data-label mb-2">Billing address</p>
                <p className="text-sm leading-relaxed text-[var(--text-1)]">
                  {[
                    client.billingAddressLine1,
                    client.billingAddressLine2,
                    client.billingCity,
                    client.billingCounty,
                    client.billingPostcode,
                    client.billingCountry,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </p>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Bank details now live behind the header button → BankDetailsModal (bottom of file) */}
      {client.bank?.onFile && (
        <BankDetailsModal
          open={bankOpen}
          onClose={() => setBankOpen(false)}
          slug={slug}
          bank={client.bank}
        />
      )}

      {/* ── 10 // PLATFORMS ── */}
      <section className="widget-card motion-rise" style={rise()}>
        <div className="widget-header">
          <span className="widget-header__label">
            <span className="widget-header__label--number">{num.platforms}</span>
            {" // PLATFORMS"}
          </span>
          {!isSuggested && canManageClients && (
            <button
              type="button"
              onClick={() => { setPlatformError(null); setPlatformModal({ open: true, platform: null }); }}
              className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--brand-700)] transition-colors"
              title="Add platform"
            >
              <PlusIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="p-5">
          {platforms.length === 0 ? (
            <div className="rounded-[6px] border border-dashed border-[rgba(0,0,0,0.12)] py-10 text-center">
              <p className="text-sm text-[var(--text-4)]">
                {isSuggested ? "Save this client to start adding platforms." : !canManageClients ? "No platforms yet." : (
                  <button
                    type="button"
                    onClick={() => { setPlatformError(null); setPlatformModal({ open: true, platform: null }); }}
                    className="text-[var(--brand-700)] hover:underline"
                  >
                    + Add your first platform
                  </button>
                )}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {platforms.map((platform) => (
                <PlatformCard
                  key={platform.id}
                  platform={platform}
                  slug={slug}
                  deletingId={deletingPlatformId}
                  setDeletingId={setDeletingPlatformId}
                />
              ))}
            </div>
          )}
        </div>
      </section>


      {/* ── DEVELOPERS — full width, a card per person ── */}
      <div className="motion-rise" style={rise()}>
        <ClientDevelopersCard number={num.developers} clientId={client.id} clientName={client.name} placements={placements ?? []} />
      </div>

      {/* ── TIMELINE: what happened on the work, week by week, and the weekly update draft ── */}
      {!isSuggested ? (
        <div className="motion-rise" style={rise()}>
          <ClientDeliveryCard number={num.timeline} slug={slug} />
        </div>
      ) : null}

      {/* ── PROJECTS + INTEGRATIONS ── side by side from lg (§193.1). Projects SETS the row height and
          that height is bounded (one compact line per project, five a page); Integrations FILLS it
          (lg:h-0 + min-h-full) and scrolls inside, so it can never grow the row (§129.1). Integrations
          is Admin+ only; without it Projects keeps the full width. */}
      {showProjects || showIntegrations ? (
        <div
          className={cn("grid grid-cols-1 items-stretch gap-4", showProjects && showIntegrations && "lg:min-h-[220px] lg:grid-cols-2")}
          data-pair-row
        >
          {showProjects ? (
            <div className="motion-rise h-full" style={rise()} data-pair-card>
              <ClientProjectsCard number={num.projects} slug={slug} clientId={client.id} canManage={canManageClients} />
            </div>
          ) : null}
          {showIntegrations ? (
            <div className={cn("motion-rise", showProjects && "lg:h-0 lg:min-h-full")} style={rise()} data-pair-card>
              <ClientIntegrationsCard number={num.integrations} slug={slug} />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ── MEETING NOTES + DESIGNS ── both stretch to the taller one, so neither leaves a hole. */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:min-h-[320px] lg:grid-cols-2" data-pair-row>
      <section className="widget-card motion-rise flex h-full flex-col" style={rise()} data-pair-card>
        <MeetingNotesSection slug={slug} number={num.meetings} />
      </section>
      {/* DESIGNS takes the row height Meeting notes sets (lg:h-0 + min-h-full keeps it from
          driving the row), then fills it: a few designs become tiles that share the height, many
          scroll inside the card. Either way the pair ends level with no hole (§129.1). */}
      <section className="widget-card motion-rise flex flex-col lg:h-0 lg:min-h-full" style={rise()} data-pair-card>
        <div className="widget-header">
          <span className="widget-header__label">
            <span className="widget-header__label--number">{num.designs}</span>
            {" // DESIGNS"}
          </span>
          <div className="flex items-center gap-1">
            {!isSuggested && canManageClients && (
              <button
                type="button"
                onClick={() => { setDesignError(null); setDesignModal({ open: true, design: null }); }}
                className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--brand-700)] transition-colors"
                title="Add design"
              >
                <PlusIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5" data-pair-body>
          {designs.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-[6px] border border-dashed border-[rgba(0,0,0,0.12)] py-10 text-center">
              <p className="text-sm text-[var(--text-4)]">
                {isSuggested ? "Save this client to start adding design files." : !canManageClients ? "No design files yet." : (
                  <button
                    type="button"
                    onClick={() => { setDesignError(null); setDesignModal({ open: true, design: null }); }}
                    className="text-[var(--brand-700)] hover:underline"
                  >
                    + Add your first design
                  </button>
                )}
              </p>
            </div>
          ) : (
            // Tiles in a grid whose rows share the card's height (minmax(88px, 1fr)): a few designs
            // grow to fill it, many scroll inside it. With two columns an odd last tile spans both.
            <div
              className={cn(
                "grid flex-1 auto-rows-[minmax(88px,1fr)] gap-2",
                designs.length > DESIGN_TILES_MAX && "sm:grid-cols-2 sm:[&>*:last-child:nth-child(odd)]:col-span-2",
              )}
              data-design-grid
            >
              {designs.map((design) => (
                <DesignCard
                  key={design.id}
                  design={design}
                  slug={slug}
                  deletingId={deletingDesignId}
                  setDeletingId={setDeletingDesignId}
                  variant="tile"
                  largeMark={designs.length === 1}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      </div>

      {/* ── DOCUMENTS ── full width. Pulse, Studies, Notes and Lifecycle are a row of small cards
          at the bottom of the page. */}
      <div className="flex flex-col gap-4">
        {/* 14 // DOCUMENTS */}
        <section className="widget-card motion-rise flex h-full flex-col" style={rise()}>
          <div className="widget-header">
            <span className="widget-header__label">
              <span className="widget-header__label--number">{num.documents}</span>
              {" // DOCUMENTS"}
            </span>
            <DocsTabs value={docsView} onChange={setDocsTab} linkedCount={proposals.length + documentLinks.length} />
          </div>
          {docsView === "drive" ? (
            // The client's Google Drive folder, read with YOUR Google sign-in.
            <ClientDriveFiles
              target={{ mode: "internal", slug }}
              pageSize={8}
              onLinkFolder={canManageClients ? openEdit : undefined}
            />
          ) : (
          <>
          <div className="overflow-x-auto">
            <table className="app-table min-w-full">
              <thead>
                <tr>
                  <th className="text-left">Document</th>
                  <th className="text-left">Status</th>
                  <th className="text-left">Updated</th>
                  <th className="text-left">Actions</th>
                </tr>
              </thead>
              <tbody>
                {proposals.length ? (
                  proposals.map((proposal) => (
                    <tr key={proposal.id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => setDocActionsId(proposal.id)}
                          className="flex items-center gap-1.5 text-left font-medium text-[var(--text-1)] transition hover:text-[var(--brand-700)]"
                        >
                          {proposal.title}
                          {proposal.inWiki ? (
                            <span
                              title="On the client's wiki"
                              className="inline-flex items-center rounded-[5px] bg-[var(--surface-brand)] px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.08em] text-[var(--brand-700)]"
                            >
                              Wiki
                            </span>
                          ) : null}
                        </button>
                      </td>
                      <td>
                        <StatusBadge status={proposal.status} />
                      </td>
                      <td>
                        <span className="widget-timestamp whitespace-nowrap">{formatDate(proposal.updatedAt)}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => setDocActionsId(proposal.id)}
                          className={buttonStyles({ variant: "secondary", size: "xs" })}
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td className="text-sm text-[var(--text-4)]" colSpan={4}>
                      No Foundry documents linked yet. Add this client&rsquo;s name to any document draft
                      to link it here, or add your own links below.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <ClientDocumentLinks slug={slug} links={documentLinks} canManage={canManageClients} />
          </>
          )}
        </section>




      </div>

        <ClientDocActionsModal
          slug={slug}
          proposal={proposals.find((p) => p.id === docActionsId) ?? null}
          canManage={canManageClients}
          onClose={() => setDocActionsId(null)}
        />

      {/* Full-width optionals */}
        {/* 18 // PROOF DOCUMENTS */}
        {proofDocuments.length > 0 && (
          <section className="widget-card motion-rise" style={rise()}>
            <div className="widget-header">
              <span className="widget-header__label">
                <span className="widget-header__label--number">{num.proof}</span>
                {" // PROOF DOCUMENTS"}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="app-table min-w-full">
                <thead>
                  <tr>
                    <th className="text-left">Document</th>
                    <th className="text-left">Source</th>
                    <th className="text-left">Updated</th>
                    <th className="text-left">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {proofDocuments.map((document) => (
                    <tr key={document.id}>
                      <td className="font-medium text-[var(--text-1)]">{document.title}</td>
                      <td className="text-[var(--text-3)]">{document.proposalTitle || "—"}</td>
                      <td>
                        <span className="widget-timestamp">{formatDate(document.updatedAt)}</span>
                      </td>
                      <td>
                        <a
                          href={document.shareUrl}
                          target="_blank"
                          rel="noreferrer"
                          className={buttonStyles({ variant: "secondary", size: "xs" })}
                        >
                          Open
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}


      {/* ── FACTS AND DECISIONS: what was said and agreed, pulled from meetings and requests (§374).
          Below the documents since §394: a reference to look things up in. ── */}
      {!isSuggested ? (
        <div className="motion-rise" style={rise()}>
          <ClientFactsCard number={num.facts} slug={slug} />
        </div>
      ) : null}

      {/* ── PULSE · STUDIES · NOTES · LIFECYCLE ── one row of small cards at the bottom (Dan, Nov
          2026: they don't need full-width priority). The columns fit the cards that are shown, so
          a missing one never leaves a gap (§129.1); two-up on a tablet, stacked on a phone. */}
      {bottomCards > 0 ? (
        <div className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 sm:[&>*:last-child:nth-child(odd)]:col-span-2 xl:grid-cols-[repeat(auto-fit,minmax(240px,1fr))] xl:[&>*:last-child:nth-child(odd)]:col-span-1" data-bottom-cards>
          {canViewPulse ? (
            <ClientPulseCard
              number={num.pulse}
              scans={pulseScans}
              pendingReview={client.status === "PENDING_REVIEW"}
              compact
              style={rise()}
            />
          ) : null}
          {client.notes ? (
            <section className="widget-card motion-rise flex flex-col" style={rise()}>
              <div className="widget-header">
                <span className="widget-header__label">
                  <span className="widget-header__label--number">{num.notes}</span>
                  {" // NOTES"}
                </span>
                {canManageClients ? (
                  <Button type="button" variant="secondary" size="xs" onClick={openEdit}>
                    <PencilIcon className="h-3 w-3" />
                    Edit
                  </Button>
                ) : null}
              </div>
              {/* Clamped in the small card; the full note is in the tooltip and in Edit. */}
              <p className="line-clamp-5 whitespace-pre-wrap p-5 text-sm leading-6 text-[var(--text-2)]" title={client.notes}>
                {client.notes}
              </p>
            </section>
          ) : null}
          {lifecycle.length > 0 ? (
            <div className="motion-rise" style={rise()}>
              <ClientLifecycleCard
                number={num.lifecycle}
                compact
                // Pulse scans only for people who can see Pulse, as everywhere else on the page.
                source={{ lifecycle, placements: placements ?? [], pulseScans: canViewPulse ? pulseScans : [], studies, platforms, designs, documentLinks, touchpoints }}
              />
            </div>
          ) : null}
        </div>
      ) : null}
        </>
      )}

      {/* ── Lead → client conversion ──
          Kept mounted while open, NOT just while the record is a lead: converting flips the status
          to ACTIVE and the refetch would otherwise unmount the dialog mid-flow, losing step 2
          (the delivery plan) the moment step 1 succeeds. */}
      {(isLead || converting) && canManageClients ? (
        <ConvertLeadModal
          open={converting}
          slug={slug}
          clientId={client.id}
          clientName={client.name}
          onClose={() => setConverting(false)}
        />
      ) : null}

      {/* ── Edit client modal ── */}
      {pausing && (
        <div className="fixed inset-0 z-50">
          <button
            type="button"
            aria-label="Close"
            className="app-dialog-backdrop absolute inset-0"
            onClick={() => setPausing(false)}
          />
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="app-dialog-panel w-full max-w-sm overflow-hidden">
              <div className="widget-header">
                <span className="widget-header__label">PAUSE CLIENT</span>
              </div>
              <div className="p-6">
                <h2 className="text-lg font-semibold tracking-[-0.02em] text-[var(--text-1)]">Pause {client.name}</h2>
                <p className="mt-1 text-sm text-[var(--text-4)]">Parks the client under Inactive. Set an optional date to pick it back up.</p>
                <div className="mt-4 space-y-4">
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-medium text-[var(--text-2)]">Pick back up (optional)</span>
                    <DatePicker value={resumeAtInput} onChange={setResumeAtInput} />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-medium text-[var(--text-2)]">Reason (optional)</span>
                    <textarea value={pauseNoteInput} onChange={(e) => setPauseNoteInput(e.target.value)} rows={2} className="app-input min-h-[56px]" placeholder="e.g. Phase 1 MVP done — resuming for Phase 2." />
                  </label>
                </div>
                <div className="mt-6 flex justify-end gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => setPausing(false)}>Cancel</Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={setStatus.isPending}
                    onClick={() => void changeStatus("INACTIVE", { resumeAt: resumeAtInput || null, pauseNote: pauseNoteInput || null })}
                  >
                    {setStatus.isPending ? "Pausing…" : "Pause client"}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {editing && editForm && (
        <ClientEditModal
          form={editForm}
          onChange={setEditForm}
          onSave={() => void handleSaveClient()}
          onClose={() => {
            setEditing(false);
            setEditForm(null);
            setEditError(null);
          }}
          isSaving={updateClientMutation.isPending}
          error={editError}
          slug={slug}
          clientId={client.id}
          clientName={client.name}
          slackProvisionError={client.slackProvisionError ?? null}
          canManageIntegrations={canManageIntegrations}
        />
      )}

      {/* ── Platform modal (create only — edit handled in card) ── */}
      {platformModal.open && !platformModal.platform && (
        <ClientPlatformFormModal
          slug={slug}
          onSave={(input) => void handleSavePlatform(input)}
          onClose={() => setPlatformModal({ open: false, platform: null })}
          isSaving={createPlatformMutation.isPending}
          error={platformError}
        />
      )}

      {/* ── Design modal (create only — edit handled in card) ── */}
      {designModal.open && !designModal.design && (
        <ClientDesignFormModal
          onSave={(input) => void handleSaveDesign(input)}
          onClose={() => setDesignModal({ open: false, design: null })}
          isSaving={createDesignMutation.isPending}
          error={designError}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// MeetingNotesSection — Scribe: this client's notes, from Google Meet and from phone recordings.
function formatTimeRange(startISO?: string | null, endISO?: string | null): string {
  if (!startISO) return "";
  try {
    const opts = { hour: "2-digit", minute: "2-digit", hour12: false } as const;
    const s = new Date(startISO).toLocaleTimeString("en-GB", opts);
    const e = endISO ? new Date(endISO).toLocaleTimeString("en-GB", opts) : "";
    return e && e !== s ? `${s}–${e}` : s;
  } catch {
    return "";
  }
}

function scribeSourceFileUrl(meeting: Pick<ScribeMeeting, "conferenceRecordName">): string | null {
  const id = meeting.conferenceRecordName?.trim();
  if (!id || id.includes("/")) return null;
  return `https://docs.google.com/document/d/${encodeURIComponent(id)}/edit`;
}

/**
 * Who was on a client's calls, as people (§195). A teammate resolves to their Foundry name and
 * photo, and, when they are placed on this client, their job title and Staff profile — the same
 * details the Developers card shows. Anyone else is the client's and wears the client's logo.
 * `homeDomains` is our own domain (the viewer's, else the one on the most calls), which is how a
 * call is told apart as a client call, a team meeting or a 1:1.
 */
function useMeetingPeople(slug: string, meetings: Array<{ attendees: string[] }>) {
  const { data: session } = useSession();
  const membersQ = useTeamMembers();
  const detailQ = useClientDetail(slug);
  // Staff records carry everyone's job title and photo, not only the developers placed here.
  // Not everyone may view Staff; then this fails quietly and the names fall back to "Gitwork".
  const rosterQ = useQuery({
    queryKey: ["staff", "roster", "active"],
    queryFn: () => apiFetch<StaffRoster>("/api/staff"),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const roster = rosterQ.data?.people ?? [];
  const staffByMember = new Map(roster.filter((r) => r.memberId).map((r) => [r.memberId!, r]));
  const staffByEmail = new Map(roster.filter((r) => r.email).map((r) => [r.email!.toLowerCase(), r]));
  const members = membersQ.data?.members ?? [];
  const placements = detailQ.data?.placements ?? [];
  const clientRec = detailQ.data?.client;
  const client: MeetingClient | null = clientRec ? { name: clientRec.name, logoUrl: clientRec.logoUrl || null } : null;
  const viewerDomain = session?.user?.email ? emailDomain(session.user.email) : null;
  const home = viewerDomain ?? likelyHomeDomain(meetings);
  const placedByUser = new Map(placements.filter((p) => p.candidateUserId).map((p) => [p.candidateUserId!, p]));
  const team: DirectoryPerson[] = [
    ...members.map((m) => {
      const placed = placedByUser.get(m.userId);
      const staff = staffByMember.get(m.memberId) ?? staffByEmail.get(m.email.toLowerCase());
      return {
        name: m.name || nameFromEmail(m.email),
        email: m.email,
        src: placed?.candidateAvatarUrl || staff?.avatarUrl || `/api/avatars/${m.userId}`,
        role: placed?.candidateJobTitle || staff?.jobTitle || null,
        href: placed ? `/app/staff/${placed.candidateId}` : staff?.recordId ? `/app/staff/${staff.recordId}` : null,
      };
    }),
    // Developers placed here who aren't in the members list (no account, or one this viewer
    // can't list) still have a profile and a photo.
    ...placements
      .filter((p) => !p.candidateUserId || !members.some((m) => m.userId === p.candidateUserId))
      .map((p) => ({ name: p.candidateName, src: p.candidateAvatarUrl, role: p.candidateJobTitle, href: `/app/staff/${p.candidateId}` })),
  ];
  const resolver = makePeopleResolver({ team, homeDomain: home, clientName: client?.name ?? null, unknownIsClient: true });
  return { homeDomains: home ? [home] : [], client, resolve: resolver.byName, personFor: resolver.byEmail };
}

function MeetingNotesSection({ slug, number = "12" }: { slug: string; number?: string }) {
  const PAGE_SIZE = 5;
  const [page, setPage] = useState(0);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => { setQuery(input.trim()); setPage(0); }, 350);
    return () => clearTimeout(t);
  }, [input]);

  const { data, isLoading } = useClientMeetings(slug, true, query);
  const ingest = useIngestClientMeeting(slug);
  const createTask = useCreateTask();
  const deleteTask = useDeleteTask();
  const linkTask = useLinkMeetingActionItemTask(slug);
  const updateDecision = useUpdateMeetingDecision(slug);
  const { error: toastError } = useToast();
  const failed = (what: string, err: unknown) => toastError(what, err instanceof Error ? err.message : undefined);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [addingTaskId, setAddingTaskId] = useState<string | null>(null);
  // Session-local overrides for instant feedback before the meetings query refetches the
  // persistent taskId link: addedTaskIds = added this session, removedItemIds = removed this session.
  const [addedTaskIds, setAddedTaskIds] = useState<Record<string, boolean>>({});
  const [removedItemIds, setRemovedItemIds] = useState<Record<string, boolean>>({});
  const [addingAll, setAddingAll] = useState(false);
  const [viewing, setViewing] = useState<ScribeMeeting | null>(null);
  // `?meeting=<id>` opens that meeting's notes (§374: a Facts and decisions line links to its
  // meeting this way). Closing it takes the parameter off again.
  const router = useRouter();
  const deepMeetingId = useSearchParams().get("meeting");
  useEffect(() => {
    if (!deepMeetingId) return;
    let cancelled = false;
    getClientMeeting(slug, deepMeetingId)
      .then(({ meeting }) => {
        if (!cancelled) setViewing(meeting);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [slug, deepMeetingId]);
  function closeViewing() {
    setViewing(null);
    if (!deepMeetingId) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("meeting");
    router.replace(`${url.pathname}${url.search}`, { scroll: false });
  }
  const [pickerOpen, setPickerOpen] = useState(false);
  // Manual "grab a note" picker — pulls EVERY recent Meet call (unfiltered by name/domain) so a
  // call that wasn't auto-matched (different naming, internal-only attendees) can be grabbed by hand.
  const allCallsQ = useClientMeetings(slug, pickerOpen, "", true);

  // The action item's title becomes the task title; the fuller text becomes the description
  // (falling back to the text as the title for older notes that have no AI title yet).
  function taskFromItem(it: { title: string | null; text: string }) {
    const title = it.title?.trim() || it.text;
    const description = it.title?.trim() && it.text !== it.title?.trim() ? it.text : undefined;
    return { title, description };
  }

  async function addActionItemAsTask(clientId: string, item: { id: string; title: string | null; text: string }) {
    if (!viewing) return;
    setAddingTaskId(item.id);
    try {
      const task = await createTask.mutateAsync({
        clientId,
        ...taskFromItem(item),
        metadata: {
          source: "scribe_meeting",
          sourceMeetingId: viewing.id,
          sourceMeetingTitle: viewing.title,
          sourceMeetingStartedAt: viewing.startedAt ?? viewing.createdAt,
          sourceActionItemId: item.id,
          sourceActionTitle: item.title ?? taskFromItem(item).title,
          sourceActionText: item.text,
        },
      });
      const result = await linkTask.mutateAsync({ meetingId: viewing.id, actionItemId: item.id, taskId: task.id });
      setViewing(result.meeting);
      setAddedTaskIds((s) => ({ ...s, [item.id]: true }));
      setRemovedItemIds((s) => { const n = { ...s }; delete n[item.id]; return n; });
    } catch (err) { failed("Couldn't add it to the board", err); } finally { setAddingTaskId(null); }
  }

  // Click an already-added item → delete its board task and unlink (reverts to "Add task").
  async function removeActionItemTask(item: { id: string; taskId: string | null }) {
    if (!viewing || !item.taskId) return;
    setAddingTaskId(item.id);
    try {
      try { await deleteTask.mutateAsync(item.taskId); } catch { /* task may already be gone */ }
      const result = await linkTask.mutateAsync({ meetingId: viewing.id, actionItemId: item.id, taskId: null });
      setViewing(result.meeting);
      setRemovedItemIds((s) => ({ ...s, [item.id]: true }));
      setAddedTaskIds((s) => { const n = { ...s }; delete n[item.id]; return n; });
    } catch (err) { failed("Couldn't take it off the board", err); } finally { setAddingTaskId(null); }
  }

  // Bulk: add every not-yet-added action item to the client's board, one at a time.
  async function addAllActionItems(clientId: string, items: { id: string; title: string | null; text: string; taskId: string | null }[]) {
    if (!viewing) return;
    setAddingAll(true);
    try {
      for (const it of items) {
        if (it.taskId || addedTaskIds[it.id]) continue;
        setAddingTaskId(it.id);
        try {
          const task = await createTask.mutateAsync({
            clientId,
            ...taskFromItem(it),
            metadata: {
              source: "scribe_meeting",
              sourceMeetingId: viewing.id,
              sourceMeetingTitle: viewing.title,
              sourceMeetingStartedAt: viewing.startedAt ?? viewing.createdAt,
              sourceActionItemId: it.id,
              sourceActionTitle: it.title ?? taskFromItem(it).title,
              sourceActionText: it.text,
            },
          });
          const result = await linkTask.mutateAsync({ meetingId: viewing.id, actionItemId: it.id, taskId: task.id });
          setViewing(result.meeting);
          setAddedTaskIds((s) => ({ ...s, [it.id]: true }));
        } catch (err) { failed(`Couldn't add “${taskFromItem(it).title}”`, err); }
      }
    } finally { setAddingTaskId(null); setAddingAll(false); }
  }

  // Acting on an action straight from the "To action" list (§195), without opening its note.
  const toggleDone = useToggleMeetingActionItem(slug);
  const [actingId, setActingId] = useState<string | null>(null);
  async function addFromCall(m: ScribeMeeting, item: ScribeActionItem) {
    if (!m.clientId) return;
    setActingId(item.id);
    try {
      const task = await createTask.mutateAsync({
        clientId: m.clientId,
        ...taskFromItem(item),
        metadata: {
          source: "scribe_meeting",
          sourceMeetingId: m.id,
          sourceMeetingTitle: m.title,
          sourceMeetingStartedAt: m.startedAt ?? m.createdAt,
          sourceActionItemId: item.id,
          sourceActionTitle: item.title ?? taskFromItem(item).title,
          sourceActionText: item.text,
        },
      });
      await linkTask.mutateAsync({ meetingId: m.id, actionItemId: item.id, taskId: task.id });
      // Leaves "To action" now, not when the meetings list next refetches.
      setAddedTaskIds((s) => ({ ...s, [item.id]: true }));
      setRemovedItemIds((s) => { const n = { ...s }; delete n[item.id]; return n; });
    } catch (err) { failed("Couldn't add it to the board", err); } finally { setActingId(null); }
  }
  // Session-local "done" so a ticked item leaves "To action" at once.
  const [doneOverride, setDoneOverride] = useState<Record<string, boolean>>({});
  async function setItemDone(m: ScribeMeeting, item: ScribeActionItem, done: boolean) {
    setActingId(item.id);
    try {
      const result = await toggleDone.mutateAsync({ meetingId: m.id, actionItemId: item.id, done });
      setDoneOverride((s) => ({ ...s, [item.id]: done }));
      // Keep the note open whatever the response carries: patch the item in place if the
      // updated meeting didn't come back.
      setViewing((v) =>
        v?.id !== m.id
          ? v
          : result?.meeting ?? { ...v, actionItems: v.actionItems.map((a) => (a.id === item.id ? { ...a, done } : a)) },
      );
    } catch (err) { failed("Couldn't save that", err); } finally { setActingId(null); }
  }

  async function fetchNotes(args: { calendarEventId: string; meetingCode: string | null; title: string; start?: string; end?: string; attendees?: string[]; }) {
    if (!args.meetingCode) return;
    setBusyId(args.calendarEventId);
    try { await ingest.mutateAsync({ calendarEventId: args.calendarEventId, meetingCode: args.meetingCode, title: args.title, start: args.start, end: args.end, attendees: args.attendees }); }
    catch { /* error via ingest.isError */ } finally { setBusyId(null); }
  }

  async function createManualMeetingTask(meeting: ScribeMeeting, title: string, description: string) {
    if (!meeting.clientId) return;
    await createTask.mutateAsync({
      clientId: meeting.clientId,
      title,
      description: description.trim() || undefined,
      metadata: {
        source: "scribe_meeting",
        sourceMeetingId: meeting.id,
        sourceMeetingTitle: meeting.title,
        sourceMeetingStartedAt: meeting.startedAt ?? meeting.createdAt,
        sourceActionTitle: title,
        sourceActionText: description.trim() || "Created manually from the meeting notes.",
      },
    });
  }

  // Hide calls where Scribe found no notes doc (NO_TRANSCRIPT) — they're noise (e.g. internal
  // standups with no Gemini notes). Summarised / in-progress / errored stay; the manual
  // "Grab note" picker can still re-pull any recent call.
  // A phone recording with no words stays: someone chose to file it here, and it can be played.
  const meetings = (data?.meetings ?? []).filter((m) => m.status !== "NO_TRANSCRIPT" || m.source === "FOUNDRY_OS");
  const candidates = data?.candidates ?? [];
  const people = useMeetingPeople(slug, meetings);
  // Recurring series (§195): the same call week after week gets one colour and a cadence, and a
  // chip above the list narrows the list to it.
  const { series, seriesById } = meetingSeries(meetings);
  const [seriesFilter, setSeriesFilter] = useState<string | null>(null);
  const activeSeries = series.find((s) => s.key === seriesFilter) ?? null;
  // Actions that came out of a call and are neither done nor on the board — what still needs
  // routing. The "To action" view lists them by owner, each with its call, ready to act on.
  const toAction = meetings
    .filter((m) => m.status === "SUMMARISED")
    .flatMap((m) =>
      m.actionItems
        .filter((a) => !(doneOverride[a.id] ?? a.done) && (removedItemIds[a.id] || !(a.taskId || addedTaskIds[a.id])))
        .map((a) => ({ ...a, meeting: m })),
    );
  const untriaged = toAction.length;
  const [view, setView] = useState<"calls" | "actions">("calls");
  type Row = | { kind: "candidate"; c: (typeof candidates)[0] } | { kind: "meeting"; m: ScribeMeeting };
  // One list sorted by the call's start date (newest first), NOT a candidates block then a
  // meetings block. A candidate and the meeting it becomes share the same date slot, so hitting
  // "Fetch notes" just swaps the button in place — the row never jumps position.
  const rowDate = (r: Row) => (r.kind === "candidate" ? r.c.start : r.m.startedAt ?? r.m.createdAt) ?? "";
  const rows: Row[] = [
    ...(activeSeries ? [] : candidates.map((c) => ({ kind: "candidate" as const, c }))),
    ...meetings
      .filter((m) => !activeSeries || seriesById.get(m.id)?.key === activeSeries.key)
      .map((m) => ({ kind: "meeting" as const, m })),
  ].sort((a, b) => rowDate(b).localeCompare(rowDate(a)));
  const totalPages = Math.ceil(rows.length / PAGE_SIZE);
  const pageRows = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    <>
      <div className="widget-header">
        <span className="widget-header__label">
          <span className="widget-header__label--number">{number}</span>
          {" // MEETING NOTES"}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            title="Grab notes from a recent call that wasn't auto-matched"
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-2)] bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--text-3)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <PlusIcon className="h-3 w-3" />
            Meet notes
          </button>
          <span className="widget-header__status">
            <DocumentTextIcon className="h-3 w-3" />
            Scribe
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4" data-pair-body>
        {/* Two ways in: the calls themselves, or what came out of them still waiting on someone. */}
        {meetings.length > 0 && (
          <div className="grid grid-cols-2 gap-1 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-1" role="tablist" aria-label="Meeting notes view">
            {([
              ["calls", "Notes", meetings.length + candidates.length],
              ["actions", "To action", untriaged],
            ] as const).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                onClick={() => setView(id)}
                className={cn(
                  "inline-flex items-center justify-center gap-1.5 rounded-[6px] px-2 py-1 text-[12px] font-medium transition-colors",
                  view === id ? "bg-[var(--surface-0)] text-[var(--text-1)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-[var(--text-3)] hover:text-[var(--text-1)]",
                )}
              >
                {label}
                <span
                  className={cn(
                    "rounded-[4px] px-1 text-[10px] font-semibold",
                    id === "actions" && count > 0 ? "bg-[var(--warning-50)] text-[var(--warning-text)]" : "bg-[var(--surface-1)] text-[var(--text-4)]",
                  )}
                  style={{ fontFamily: "var(--font-mono)" }}
                >
                  {count}
                </span>
              </button>
            ))}
          </div>
        )}
        {view === "actions" && meetings.length > 0 ? (
          untriaged === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-1 rounded-[6px] border border-dashed border-[var(--border-2)] px-4 py-8 text-center">
              <CheckCircleIcon className="h-5 w-5 text-[var(--success-text)]" />
              <p className="text-sm text-[var(--text-2)]">Every action from these notes is on the board or done.</p>
            </div>
          ) : (
            <div className="max-h-[460px] overflow-y-auto pr-0.5">
              <OwnerActionGroups
                groups={groupByOwner(toAction)}
                resolve={people.resolve}
                client={people.client}
                compact
                renderItem={(a) => {
                  const sr = seriesById.get(a.meeting.id);
                  return (
                    <ActionRow
                      title={a.title || a.text}
                      text={a.title ? a.text : null}
                      done={false}
                      onToggleDone={() => void setItemDone(a.meeting, a, true)}
                      toggling={actingId === a.id}
                      board={a.meeting.clientId ? { on: false, busy: actingId === a.id, onAdd: () => void addFromCall(a.meeting, a) } : null}
                      meta={
                        <button
                          type="button"
                          onClick={() => setViewing(a.meeting)}
                          className="flex min-w-0 max-w-full items-center gap-1.5 text-left text-[11px] text-[var(--text-4)] transition-colors hover:text-[var(--accent)]"
                        >
                          {sr ? <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", SERIES_TONE_CLASS[sr.tone].stripe)} /> : null}
                          <span className="truncate">{a.meeting.title}</span>
                          <span className="shrink-0" style={{ fontFamily: "var(--font-mono)" }}>· {formatDate(a.meeting.startedAt ?? a.meeting.createdAt)}</span>
                        </button>
                      }
                    />
                  );
                }}
              />
            </div>
          )
        ) : (
        <>
        {Boolean(data) && (rows.length > 0 || activeSeries || query) && (
          <div className="relative">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-4)]" />
            <input type="text" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Search notes…"
              className="w-full rounded-[6px] border border-[var(--border-2)] bg-white py-1.5 pl-8 pr-3 text-sm text-[var(--text-1)] placeholder:text-[var(--text-4)] focus:border-[var(--accent)] focus:outline-none" />
          </div>
        )}
        {series.length > 0 && (
          // The recurring series, as filters. Scrolls sideways rather than wrapping, so a client
          // with many series doesn't push the list down.
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="group" aria-label="Filter by series">
            <button
              type="button"
              onClick={() => { setSeriesFilter(null); setPage(0); }}
              aria-pressed={!activeSeries}
              className={cn(
                "shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                !activeSeries ? "border-[var(--text-1)] bg-[var(--text-1)] text-[var(--surface-0)]" : "border-[var(--border-2)] text-[var(--text-3)] hover:border-[var(--accent)] hover:text-[var(--accent)]",
              )}
            >
              Everything
            </button>
            {series.map((s) => {
              const on = activeSeries?.key === s.key;
              const tone = SERIES_TONE_CLASS[s.tone];
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => { setSeriesFilter(on ? null : s.key); setPage(0); }}
                  aria-pressed={on}
                  title={`${s.label} · ${s.count} calls${s.cadence ? ` · ${s.cadence}` : ""}`}
                  className={cn(
                    "inline-flex max-w-[220px] shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                    on ? tone.chip : "border-[var(--border-2)] text-[var(--text-2)] hover:border-[var(--accent)]",
                  )}
                >
                  <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", tone.stripe)} />
                  <span className="min-w-0 truncate">{s.label}</span>
                  <span className="shrink-0 text-[10px] opacity-70" style={{ fontFamily: "var(--font-mono)" }}>{s.count}</span>
                </button>
              );
            })}
          </div>
        )}
        {activeSeries ? (
          <p className="-mt-1 text-[11px] text-[var(--text-3)]">
            <span className={cn("font-semibold", SERIES_TONE_CLASS[activeSeries.tone].ink)}>{activeSeries.cadence ?? `${activeSeries.count} calls`}</span>
            {" · "}{activeSeries.count} calls in this series
          </p>
        ) : null}
        {isLoading && <p className="widget-data-label animate-pulse py-4 text-center">Loading…</p>}
        {!isLoading && rows.length === 0 && (
          <div className="flex flex-1 items-center justify-center rounded-[6px] border border-dashed border-[rgba(0,0,0,0.12)] px-4 py-8 text-center">
            <p className="text-sm text-[var(--text-4)]">
              {query ? `Nothing matches "${query}".` : `Nothing yet. Record any call, meeting or voice note with Foundry on your phone and file it here.${data?.calendarConnected ? " Google Meet notes arrive by themselves." : " Connect Google Calendar and Google Meet notes arrive by themselves."}`}
            </p>
          </div>
        )}
        {pageRows.length > 0 && (
          // @container: the card sits half-width beside Designs, so the attendee avatars show on
          // the card's own width, not the viewport's — a narrow card keeps the title readable.
          <div className="@container divide-y divide-[rgba(0,0,0,0.05)] rounded-[6px] border border-[rgba(0,0,0,0.08)] overflow-hidden">
            {pageRows.map((row) => {
              if (row.kind === "candidate") {
                const c = row.c;
                const busy = busyId === c.calendarEventId;
                return (
                  <div key={c.calendarEventId} className="flex items-center justify-between gap-3 bg-white px-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <MeetingKindTile kind={meetingKind(c.attendees, people.homeDomains)} client={people.client} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[var(--text-1)]" title={c.title}>{c.title}</p>
                        <p className="widget-timestamp mt-0.5">{formatDate(c.start)}</p>
                      </div>
                    </div>
                    <button type="button" disabled={busy || !c.meetingCode} onClick={() => void fetchNotes(c)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50">
                      {busy ? (<><Spinner tone="inverse" />Fetching</>) : (<><SparklesIcon className="h-3 w-3" />Fetch notes</>)}
                    </button>
                  </div>
                );
              }
              const m = row.m;
              const chip = meetingStatusChip(m.status, m.summaryError, m.source);
              const ready = m.status === "SUMMARISED";
              const retryable = m.status === "NO_TRANSCRIPT" || m.status === "ERROR";
              const busy = busyId === m.calendarEventId;
              const s = seriesById.get(m.id);
              const kind = meetingKind(m.attendees, people.homeDomains);
              const openActions = m.actionItems.filter((a) => !a.done).length;
              const time = formatTimeRange(m.startedAt, m.endedAt);
              const body = (
                <>
                  {s ? <span aria-hidden className={cn("absolute inset-y-0 left-0 w-[3px]", SERIES_TONE_CLASS[s.tone].stripe)} /> : null}
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MeetingKindTile kind={kind} client={people.client} voice={m.source === "FOUNDRY_OS"} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--text-1)]" title={m.title}>{m.title}</p>
                      <p className="widget-timestamp mt-0.5 truncate">
                        {formatDate(m.startedAt ?? m.createdAt)}
                        {time ? ` · ${time}` : ""}
                        {m.source === "FOUNDRY_OS" ? ` · ${recordedLabel(m.osUpload?.mode)}` : kind ? ` · ${MEETING_KIND_LABEL[kind]}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="hidden @[440px]:flex">
                      <PeopleStack people={m.attendees.map(people.personFor)} client={people.client} max={3} size={22} />
                    </span>
                    {m.sharedWithClientAt ? (
                      <span
                        title={`On the client's wiki since ${formatDate(m.sharedWithClientAt)}`}
                        className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--brand-50)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brand-700)]"
                        style={{ fontFamily: "var(--font-mono)" }}
                      >
                        <GlobeAltIcon className="h-3 w-3" aria-label="On the client's wiki" />
                        <span className="hidden @[440px]:inline">WIKI</span>
                      </span>
                    ) : null}
                    {ready && m.actionItems.length > 0 ? (
                      <span
                        title={openActions === 0 ? "Every action is done" : `${openActions} open action${openActions === 1 ? "" : "s"}`}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold",
                          openActions === 0 ? "bg-emerald-50 text-emerald-700" : "bg-[var(--surface-1)] text-[var(--text-2)]",
                        )}
                        style={{ fontFamily: "var(--font-mono)" }}
                      >
                        <CheckCircleIcon className="h-3 w-3" />
                        {openActions === 0 ? "DONE" : openActions}
                      </span>
                    ) : null}
                    {ready ? (
                      <ChevronRightIcon className="h-4 w-4 text-[var(--text-4)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--accent)]" aria-label="View notes" />
                    ) : (
                      <span
                        title={chip.title}
                        className={cn("inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em]", chip.cls)}
                        style={{ fontFamily: "var(--font-mono)" }}
                      >
                        {chip.working ? <StatusDot tone="warning" motion="pulse" size="xs" /> : null}
                        {chip.label}
                      </span>
                    )}
                    {!ready && retryable && m.calendarEventId && m.meetingCode ? (
                      <button type="button" disabled={busy}
                        onClick={() => void fetchNotes({ calendarEventId: m.calendarEventId!, meetingCode: m.meetingCode, title: m.title, start: m.startedAt ?? undefined, end: m.endedAt ?? undefined, attendees: m.attendees })}
                        className="inline-flex items-center gap-1 rounded-[6px] border border-[rgba(0,0,0,0.14)] px-2.5 py-1 text-xs font-medium text-[var(--text-3)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50">
                        {busy ? "Retrying…" : "Retry"}
                      </button>
                    ) : null}
                  </div>
                </>
              );
              // A ready note is one big target: the whole row opens it.
              return ready ? (
                <button
                  key={m.calendarEventId ?? m.id}
                  type="button"
                  onClick={() => setViewing(m)}
                  className="group relative flex w-full items-center justify-between gap-3 bg-white px-3 py-2.5 text-left transition-colors hover:bg-[var(--surface-1)]"
                >
                  {body}
                </button>
              ) : (
                <div key={m.calendarEventId ?? m.id} className="relative flex items-center justify-between gap-3 bg-white px-3 py-2.5">
                  {body}
                </div>
              );
            })}
          </div>
        )}
        {totalPages > 1 && (
          <div className="mt-auto flex items-center justify-between pt-1">
            <span className="widget-timestamp">{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, rows.length)} of {rows.length}</span>
            <div className="flex items-center gap-1">
              <button type="button" disabled={page === 0} onClick={() => setPage(p => p - 1)} title="Previous"
                className="rounded-[4px] p-1 text-[var(--text-3)] hover:bg-[var(--surface-1)] disabled:opacity-30 transition-colors">
                <ChevronUpIcon className="h-4 w-4" />
              </button>
              <button type="button" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)} title="Next"
                className="rounded-[4px] p-1 text-[var(--text-3)] hover:bg-[var(--surface-1)] disabled:opacity-30 transition-colors">
                <ChevronDownIcon className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
        </>
        )}
        {ingest.isError && <p className="text-xs text-rose-600">{(ingest.error as Error)?.message ?? "Couldn't fetch notes."}</p>}
      </div>

      {viewing && (
        <MeetingNotesModal
          slug={slug}
          meeting={viewing}
          people={people}
          series={seriesById.get(viewing.id) ?? null}
          onSetDone={(item, done) => void setItemDone(viewing, item, done)}
          doneBusyId={actingId}
          onSharedChange={(sharedAt) => setViewing((v) => (v ? { ...v, sharedWithClientAt: sharedAt } : v))}
          onClose={closeViewing}
          onRefetch={viewing.calendarEventId && viewing.meetingCode
            ? () => void fetchNotes({ calendarEventId: viewing.calendarEventId!, meetingCode: viewing.meetingCode, title: viewing.title, start: viewing.startedAt ?? undefined, end: viewing.endedAt ?? undefined, attendees: viewing.attendees })
            : undefined}
          isRefetching={busyId === viewing.calendarEventId}
          onAddTask={addActionItemAsTask}
          onRemoveTask={removeActionItemTask}
          onAddAll={viewing.clientId
            ? () => void addAllActionItems(viewing.clientId!, viewing.actionItems.map((a) => ({ id: a.id, title: a.title, text: a.text, taskId: a.taskId })))
            : undefined}
          addingTaskId={addingTaskId}
          addedTaskIds={Object.fromEntries(viewing.actionItems.map((a) => [a.id, removedItemIds[a.id] ? false : (Boolean(a.taskId) || Boolean(addedTaskIds[a.id]))]))}
          isAddingAll={addingAll}
          isCreatingManualTask={createTask.isPending}
          onCreateManualTask={(title, description) => createManualMeetingTask(viewing, title, description)}
          isUpdatingDecision={updateDecision.isPending}
          onAddDecision={async (decisionText) => {
            const result = await updateDecision.mutateAsync({ meetingId: viewing.id, decisionText });
            setViewing(result.meeting);
          }}
          onRemoveDecision={async (removeDecisionIndex) => {
            const result = await updateDecision.mutateAsync({ meetingId: viewing.id, removeDecisionIndex });
            setViewing(result.meeting);
          }}
        />
      )}

      {pickerOpen && (
        <GrabNoteModal
          calls={allCallsQ.data?.candidates ?? []}
          loading={allCallsQ.isLoading}
          calendarConnected={allCallsQ.data?.calendarConnected ?? false}
          busyId={busyId}
          onGrab={(c) => void fetchNotes(c)}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </>
  );
}

// GrabNoteModal — manual escape hatch: browse EVERY recent Meet call (not just auto-matched
// ones) and pull any call's Gemini notes into this client. The ingest route attributes to the
// page's client explicitly, so naming mismatches don't matter — the human picks the right call.
function GrabNoteModal({
  calls,
  loading,
  calendarConnected,
  busyId,
  onGrab,
  onClose,
}: {
  calls: ScribeCandidate[];
  loading: boolean;
  calendarConnected: boolean;
  busyId: string | null;
  onGrab: (c: ScribeCandidate) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const filtered = needle ? calls.filter((c) => c.title.toLowerCase().includes(needle)) : calls;

  return (
    <div className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="app-dialog-panel app-dialog-fixed flex w-full max-w-[560px] flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-1)] px-5 py-4">
          <div className="min-w-0">
            <span
              className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--brand-700)]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              <VideoCameraIcon className="h-3 w-3" />
              Scribe
            </span>
            <h3 className="mt-1.5 text-lg leading-tight text-[var(--text-1)]" style={{ fontFamily: "var(--font-display)" }}>
              Grab a note
            </h3>
            <p className="mt-1 text-xs text-[var(--text-3)]">
              Pick a recent Google Meet call to pull its notes in. For Zoom, Teams or any other call, record it with Foundry on your phone and file it here.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-[4px] p-1 text-[var(--text-4)] transition-colors hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
            title="Close"
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-[var(--border-1)] px-5 py-3">
          <div className="relative">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-4)]" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Filter by title…"
              autoFocus
              className="w-full rounded-[6px] border border-[var(--border-2)] bg-white py-1.5 pl-8 pr-3 text-sm text-[var(--text-1)] placeholder:text-[var(--text-4)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          {calendarConnected && !loading && calls.length > 0 && (
            <p className="mt-2 text-[11px] text-[var(--text-4)]">
              {calls.length} recent {calls.length === 1 ? "call" : "calls"} — already-captured ones are hidden.
            </p>
          )}
        </div>

        {/* Fixed-height scroll area so the picker stays a contained dialog no matter how many
            calls come back (a busy 90-day calendar can return dozens). */}
        <div className="max-h-[420px] overflow-y-auto px-5 py-3">
          {loading && <p className="widget-data-label animate-pulse py-6 text-center">Loading recent calls…</p>}
          {!loading && !calendarConnected && (
            <p className="py-6 text-center text-sm text-[var(--text-4)]">
              Connect Google Calendar (sign out and back in) to browse your recent Meet calls.
            </p>
          )}
          {!loading && calendarConnected && filtered.length === 0 && (
            <p className="py-6 text-center text-sm text-[var(--text-4)]">
              {q ? `No calls matching "${q}".` : "No recent calls to grab — they may already be captured."}
            </p>
          )}
          {filtered.length > 0 && (
            <ul className="divide-y divide-[rgba(0,0,0,0.06)] overflow-hidden rounded-[8px] border border-[var(--border-1)]">
              {filtered.map((c) => {
                const busy = busyId === c.calendarEventId;
                return (
                  <li key={c.calendarEventId} className="flex items-center justify-between gap-3 bg-white px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--text-1)]" title={c.title}>{c.title}</p>
                      <p className="widget-timestamp mt-0.5">{formatDate(c.start)}</p>
                    </div>
                    <button
                      type="button"
                      disabled={busy || !c.meetingCode}
                      onClick={() => onGrab(c)}
                      title={c.meetingCode ? "Pull this call's notes into this client" : "No Meet link on this event"}
                      className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {busy ? (
                        <><Spinner tone="inverse" />Grabbing</>
                      ) : (
                        <><PlusIcon className="h-3 w-3" />{c.meetingCode ? "Grab" : "No link"}</>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}


/**
 * Share this note to the client's wiki from Portal, so it isn't a trip to the wiki's picker
 * (§197). The same per-meeting switch as that picker: only the summary, decisions and actions
 * reach the client, never the transcript or who attended (src/server/wiki-meetings.ts).
 * Shown only to people who may manage the wiki: the picker endpoint refuses anyone else, and
 * then this renders nothing.
 */
function ShareToWikiBar({
  slug,
  meeting,
  onSharedChange,
}: {
  slug: string;
  meeting: ScribeMeeting;
  onSharedChange?: (sharedAt: string | null) => void;
}) {
  const picker = useWikiShareableMeetings(slug, Boolean(meeting.clientId));
  const share = useSetWikiMeetingShared(slug);
  const turnOn = useSetWikiMeetingsEnabled(slug);
  if (!meeting.clientId || !picker.isSuccess) return null;

  const shared = Boolean(meeting.sharedWithClientAt);
  const ready = meeting.status === "SUMMARISED" && Boolean(meeting.summary);
  const sectionOff = picker.data.enabled === false;
  const busy = share.isPending || turnOn.isPending;

  async function toggle() {
    const next = !shared;
    try {
      await share.mutateAsync({ meetingId: meeting.id, shared: next });
      onSharedChange?.(next ? new Date().toISOString() : null);
    } catch { /* the error line below says so */ }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-1)] bg-[var(--surface-1)] px-4 py-2 sm:px-6">
      <span
        className={cn(
          "inline-flex min-w-0 items-center gap-1.5 text-xs",
          shared ? "font-medium text-[var(--success-text)]" : "text-[var(--text-3)]",
        )}
      >
        <GlobeAltIcon className="h-3.5 w-3.5 shrink-0" />
        {shared
          ? `On the client's wiki since ${formatDate(meeting.sharedWithClientAt!)}`
          : ready
            ? "Not on the client's wiki"
            : "Can be shared to the wiki once it has notes"}
      </span>
      {shared && sectionOff ? (
        <span className="inline-flex items-center gap-1.5 text-xs text-[var(--warning-text)]">
          · Meetings is switched off there, so they can&apos;t see it yet.
          <button
            type="button"
            disabled={busy}
            onClick={() => turnOn.mutate(true)}
            className="font-medium text-[var(--brand-700)] underline-offset-2 hover:underline disabled:opacity-50"
          >
            Turn it on
          </button>
        </span>
      ) : null}
      {share.isError || turnOn.isError ? (
        <span className="text-xs text-[var(--danger-500)]">Could not update. Try again.</span>
      ) : null}
      <button
        type="button"
        disabled={busy || (!shared && !ready)}
        onClick={() => void toggle()}
        title={shared ? "Take this note off the client's wiki" : "Show the summary, decisions and actions on the client's wiki. Never the transcript or who attended."}
        className={cn(
          "ml-auto inline-flex shrink-0 items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs font-medium transition disabled:opacity-50",
          shared
            ? "border border-[var(--border-2)] text-[var(--text-3)] hover:border-[var(--danger-500)] hover:text-[var(--danger-500)]"
            : "bg-[var(--accent)] text-white hover:opacity-90",
        )}
      >
        {share.isPending ? <Spinner tone={shared ? undefined : "inverse"} /> : null}
        {shared ? "Stop sharing" : "Share to wiki"}
      </button>
    </div>
  );
}

function MeetingNotesModal({
  slug,
  meeting,
  people,
  series,
  onClose,
  onRefetch,
  isRefetching,
  onAddTask,
  onRemoveTask,
  onAddAll,
  addingTaskId,
  addedTaskIds,
  isAddingAll,
  isCreatingManualTask,
  onCreateManualTask,
  isUpdatingDecision,
  onAddDecision,
  onRemoveDecision,
  onSetDone,
  doneBusyId,
  onSharedChange,
}: {
  slug: string;
  meeting: ScribeMeeting;
  /** The note was shared to (an ISO time) or taken off (null) the client's wiki (§197). */
  onSharedChange?: (sharedAt: string | null) => void;
  people: ReturnType<typeof useMeetingPeople>;
  series: ReturnType<typeof meetingSeries>["series"][number] | null;
  onClose: () => void;
  onRefetch?: () => void;
  isRefetching?: boolean;
  onAddTask: (clientId: string, item: ScribeActionItem) => void;
  onRemoveTask?: (item: ScribeActionItem) => void;
  onAddAll?: () => void;
  addingTaskId: string | null;
  addedTaskIds: Record<string, boolean>;
  isAddingAll?: boolean;
  isCreatingManualTask?: boolean;
  onCreateManualTask?: (title: string, description: string) => Promise<void>;
  isUpdatingDecision?: boolean;
  onAddDecision?: (decisionText: string) => Promise<void>;
  onRemoveDecision?: (index: number) => Promise<void>;
  onSetDone?: (item: ScribeActionItem, done: boolean) => void;
  doneBusyId?: string | null;
}) {
  const [newDecision, setNewDecision] = useState("");
  const { error: toastError } = useToast();
  const [manualTaskTitle, setManualTaskTitle] = useState("");
  const [manualTaskDescription, setManualTaskDescription] = useState("");
  const [manualTaskError, setManualTaskError] = useState<string | null>(null);
  const { data: sourceTasks = [], isPending: sourceTasksLoading } = useTasks({
    clientId: meeting.clientId ?? undefined,
    sourceMeetingId: meeting.id,
  });
  const decisions = Array.isArray(meeting.decisions) ? meeting.decisions : [];
  const hasActionItems = meeting.actionItems.length > 0;
  const hasRightRail = hasActionItems || Boolean(meeting.clientId) || sourceTasks.length > 0;
  const pendingCount = meeting.actionItems.filter((a) => !addedTaskIds[a.id]).length;
  const when = [formatDate(meeting.startedAt ?? meeting.createdAt), formatTimeRange(meeting.startedAt, meeting.endedAt)]
    .filter(Boolean)
    .join(" · ");
  const sourceFileUrl = scribeSourceFileUrl(meeting);
  const kind = meetingKind(meeting.attendees, people.homeDomains);
  const attendees = meeting.attendees.map((email) => ({ email, ...people.personFor(email) }));
  // The full record carries the Gemini notes doc's text, which is where speaker turns live. The
  // list leaves it out (it can be long), so it is read when a note is opened.
  const detailQ = useQuery({
    queryKey: ["client-meeting", slug, meeting.id, meeting.updatedAt],
    queryFn: () => getClientMeeting(slug, meeting.id),
    staleTime: 5 * 60 * 1000,
  });
  // A phone recording keeps its words as timed turns; a call's come out of Google's notes doc (§481).
  const voice = meeting.source === "FOUNDRY_OS";
  const lines = (voice && detailQ.data?.meeting.transcriptData) || [];
  const source = voice
    ? { turns: lines.map((t) => ({ speaker: t.speaker, text: t.text, at: clock(t.startTime) })), notes: null }
    : parseTranscript(detailQ.data?.meeting.transcriptText);
  const sound = detailQ.data?.recording ?? null;
  const player = useRef<PlayerHandle>(null);
  const [heard, setHeard] = useState<number | null>(null);
  const hearing = heard === null ? -1 : lines.findLastIndex((t) => t.startTime <= heard + 0.05);
  const [tab, setTab] = useState<"notes" | "transcript" | "source">("notes");

  async function handleAddDecision() {
    const value = newDecision.trim();
    if (!value || !onAddDecision) return;
    try {
      await onAddDecision(value);
      setNewDecision("");
    } catch (err) {
      toastError("Couldn't add the decision", err instanceof Error ? err.message : undefined);
    }
  }

  async function handleManualTaskCreate() {
    const title = manualTaskTitle.trim();
    if (!title || !onCreateManualTask) return;
    setManualTaskError(null);
    try {
      await onCreateManualTask(title, manualTaskDescription.trim());
      setManualTaskTitle("");
      setManualTaskDescription("");
    } catch (error) {
      setManualTaskError(error instanceof Error ? error.message : "Couldn't create task.");
    }
  }

  const speakerShares = new Map(
    speakerShare(source.turns).map((x) => [people.resolve(x.speaker).name.toLowerCase(), x.share]),
  );
  const actionGroups = groupByOwner(meeting.actionItems);
  const openActions = meeting.actionItems.filter((a) => !a.done).length;

  return (
    <div
      className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className={cn(
          "app-dialog-panel app-dialog-fixed flex w-full flex-col overflow-hidden",
          hasRightRail ? "max-w-[1040px]" : "max-w-[720px]",
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — who the call was with (their logo, or the call type), the series, the title,
            when, and everyone on it as a stack of the same avatars the Developers card uses (§195). */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-1)] px-4 py-4 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-start gap-3">
            <span className="hidden sm:block">
              <MeetingKindTile kind={kind} client={people.client} voice={voice} size={44} />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--brand-700)]"
                  style={{ fontFamily: "var(--font-mono)" }}
                >
                  {voice ? recordedLabel(meeting.osUpload?.mode) : kind ? MEETING_KIND_LABEL[kind] : "Call"}
                  {kind === "client" && people.client ? ` · ${people.client.name}` : ""}
                </span>
                {series ? <SeriesChip series={series} /> : null}
              </div>
              <h3
                className="mt-1.5 text-xl leading-tight text-[var(--text-1)] [overflow-wrap:anywhere]"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {meeting.title}
              </h3>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <PeopleStack people={attendees} client={people.client} max={6} size={24} />
                {when && (
                  <p className="text-xs text-[var(--text-3)]" style={{ fontFamily: "var(--font-mono)" }}>
                    {when}
                  </p>
                )}
                {sourceFileUrl && (
                  <a
                    href={sourceFileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-700)] transition hover:underline"
                  >
                    Source file
                    <ArrowTopRightOnSquareIcon className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {onRefetch && (
              <button type="button" onClick={onRefetch} disabled={isRefetching}
                className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-2)] px-2.5 py-1 text-xs font-medium text-[var(--text-3)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                title="Re-fetch notes" aria-label="Re-fetch notes">
                <ArrowPathIcon className={cn("h-3 w-3", isRefetching && "animate-spin")} />
                <span className="hidden sm:inline">{isRefetching ? "Fetching…" : "Refetch"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 rounded-[4px] p-1 text-[var(--text-4)] transition-colors hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
              title="Close"
              aria-label="Close"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
        <ShareToWikiBar slug={slug} meeting={meeting} onSharedChange={onSharedChange} />
        {sound ? (
          <div className="border-b border-[var(--border-1)] px-4 pb-3 sm:px-6">
            {sound.audio ? <AudioPlayer ref={player} id={meeting.id} durationMs={detailQ.data?.meeting.durationMs ?? null} onTime={setHeard} /> : null}
            <p className="mt-2 text-[11px] text-[var(--text-4)]">
              {!sound.allowed ? "You can't play this one here." : sound.audio ? `Anyone on your team who can open this client can play this.${sound.audioUntil ? ` Foundry keeps the audio until ${formatDate(sound.audioUntil)}.` : ""} ` : "The audio has been deleted. The notes stay. "}
              {sound.mine ? <Link href={`/app/recordings?r=${meeting.id}`} className="font-medium text-[var(--accent)] hover:underline">Open in Recordings</Link> : null}
            </p>
          </div>
        ) : null}

        {/* Tabs — the note we wrote, and the record it came from: speaker turns when the Gemini doc
            has a transcript, else the doc's own notes. Shown only once there is something there. */}
        {(source.turns.length > 0 || source.notes) && (
          <div className="flex gap-1 overflow-x-auto border-b border-[var(--border-1)] px-4 sm:px-6" role="tablist" aria-label="Note views">
            {([
              ["notes", "Notes"],
              ...(source.turns.length > 0 ? [["transcript", `Transcript · ${source.turns.length}`]] : []),
              ...(source.notes ? [["source", "Original notes"]] : []),
            ] as Array<[typeof tab, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  "-mb-px shrink-0 whitespace-nowrap border-b-2 px-2.5 py-2 text-[12px] font-medium transition-colors",
                  tab === id ? "border-[var(--accent)] text-[var(--text-1)]" : "border-transparent text-[var(--text-3)] hover:text-[var(--text-1)]",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* On a wide screen the two columns scroll on their own, so a long list of actions never
            leaves the summary side as an empty block (§198). */}
        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto bg-[var(--surface-1)] px-4 py-4 sm:px-6 sm:py-5",
            tab === "notes" && hasRightRail && "md:overflow-hidden md:py-0",
          )}
        >
          {tab === "transcript" && source.turns.length > 0 ? (
            <NoteCard n={1} label={`Transcript · ${source.turns.length} lines`}>
              <TranscriptView turns={source.turns} resolve={people.resolve} client={people.client} playing={hearing} onPlay={sound?.audio ? (i) => player.current?.playFrom(lines[i].startTime) : undefined} />
            </NoteCard>
          ) : tab === "source" && source.notes ? (
            <NoteCard n={1} label="Original notes" right={<span className="widget-header__status">From Google Meet</span>}>
              <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--text-2)]">{source.notes}</p>
            </NoteCard>
          ) : (
          <div className={cn("grid items-start gap-4", hasRightRail && "md:h-full md:grid-cols-[minmax(0,1fr)_360px] md:items-stretch")}>
            {/* LEFT — what was said and agreed, and who was there */}
            <div className={cn("min-w-0 space-y-4", hasRightRail && "md:min-h-0 md:overflow-y-auto md:py-5 md:pr-1")}>
              <NoteCard n={1} label="Summary">
                {meeting.summary ? (
                  <Markdown compact className="space-y-3 text-sm leading-relaxed text-[var(--text-1)]">
                    {meeting.summary}
                  </Markdown>
                ) : (
                  <p className="text-sm text-[var(--text-4)]">No summary captured.</p>
                )}
              </NoteCard>

              <NoteCard n={2} label="Decisions" right={<span className="widget-header__status">{decisions.length}</span>}>
                {decisions.length > 0 ? (
                  <ul className="space-y-1.5">
                    {decisions.map((d, i) => (
                      <li key={`${d}-${i}`} className="group flex items-start gap-2 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2.5 py-2 text-sm text-[var(--text-1)]">
                        <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-500)]" />
                        <span className="min-w-0 flex-1 break-words">{d}</span>
                        {onRemoveDecision && (
                          <button
                            type="button"
                            onClick={() => void onRemoveDecision(i)}
                            disabled={isUpdatingDecision}
                            className="inline-flex shrink-0 rounded-[4px] p-0.5 text-[var(--text-4)] opacity-60 transition hover:bg-[var(--surface-1)] hover:text-rose-600 group-hover:opacity-100 disabled:opacity-40"
                            title="Remove decision"
                            aria-label="Remove decision"
                          >
                            <XMarkIcon className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-[var(--text-4)]">No decisions recorded.</p>
                )}
                {onAddDecision && (
                  <div className="mt-3 flex items-start gap-2">
                    <textarea
                      value={newDecision}
                      onChange={(event) => setNewDecision(event.target.value)}
                      placeholder="Add a decision…"
                      className="min-h-[40px] flex-1 resize-none rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2 text-sm text-[var(--text-1)] outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddDecision()}
                      disabled={isUpdatingDecision || !newDecision.trim()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-[var(--accent)] px-2.5 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      <PlusIcon className="h-3 w-3" />
                      Add
                    </button>
                  </div>
                )}
              </NoteCard>

              {attendees.length > 0 ? (
                <NoteCard n={3} label="Who was there" right={<span className="widget-header__status">{attendees.length}</span>}>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {attendees.map((a) => {
                      const share = speakerShares.get(a.name.toLowerCase());
                      const owns = meeting.actionItems.filter((it) => splitOwners(it.owner).some((o) => people.resolve(o).name === a.name)).length;
                      return (
                        <PersonCard
                          key={a.email}
                          person={a}
                          client={people.client}
                          meta={[
                            share === undefined ? null : Math.round(share * 100) === 0 ? "Didn't speak" : `Spoke ${Math.round(share * 100)}%`,
                            owns ? `${owns} action${owns === 1 ? "" : "s"}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || a.email}
                        />
                      );
                    })}
                  </div>
                </NoteCard>
              ) : null}
            </div>

            {/* RIGHT — what to do next: the actions by owner, what is already on the board, and a
                task of your own. */}
            {hasRightRail && (
              <div className="min-w-0 space-y-4 md:min-h-0 md:overflow-y-auto md:py-5 md:pr-1">
                {hasActionItems ? (
                  <NoteCard
                    n={attendees.length > 0 ? 4 : 3}
                    label="Actions"
                    right={
                      meeting.clientId && onAddAll && pendingCount > 0 ? (
                        <button
                          type="button"
                          onClick={onAddAll}
                          disabled={isAddingAll}
                          className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                          <PlusIcon className="h-3 w-3" />
                          {isAddingAll ? "Adding…" : `Add all ${pendingCount}`}
                        </button>
                      ) : (
                        <span className="widget-header__status">{openActions === 0 ? "All done" : `${openActions} open`}</span>
                      )
                    }
                    bodyClassName="p-3"
                  >
                    <OwnerActionGroups
                      groups={actionGroups}
                      resolve={people.resolve}
                      client={people.client}
                      compact
                      renderItem={(item) => (
                        <ActionRow
                          title={item.title || item.text}
                          text={item.title ? item.text : null}
                          done={item.done}
                          onToggleDone={onSetDone ? () => onSetDone(item, !item.done) : undefined}
                          toggling={doneBusyId === item.id}
                          board={
                            meeting.clientId
                              ? {
                                  on: Boolean(addedTaskIds[item.id]),
                                  busy: addingTaskId === item.id,
                                  onAdd: () => onAddTask(meeting.clientId!, item),
                                  onRemove: onRemoveTask ? () => onRemoveTask(item) : undefined,
                                }
                              : null
                          }
                        />
                      )}
                    />
                  </NoteCard>
                ) : null}

                <NoteCard
                  n={(attendees.length > 0 ? 4 : 3) + (hasActionItems ? 1 : 0)}
                  label="On the board"
                  right={
                    <Link
                      href={`/app/portal/${slug}/tasks?sourceMeeting=${meeting.id}`}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--brand-700)] transition hover:underline"
                    >
                      View board
                      <ArrowTopRightOnSquareIcon className="h-3 w-3" />
                    </Link>
                  }
                  bodyClassName="p-3"
                >
                  {sourceTasksLoading ? (
                    <p className="widget-data-label animate-pulse py-3 text-center">Loading tasks…</p>
                  ) : sourceTasks.length > 0 ? (
                    <ul className="space-y-1.5">
                      {sourceTasks.slice(0, 5).map((task) => (
                        <li key={task.id} className="rounded-[6px] border border-[var(--border-1)] bg-[var(--surface-0)] px-2.5 py-2">
                          <div className="flex items-start justify-between gap-2">
                            <p className="min-w-0 text-[13px] font-semibold leading-snug text-[var(--text-1)]">{task.title}</p>
                            <span className="shrink-0 rounded-[4px] bg-[var(--surface-1)] px-1.5 py-0.5 text-[10px] text-[var(--text-3)]">
                              {TASK_STATUS_LABELS[task.status]}
                            </span>
                          </div>
                          <p className="mt-1 text-[10px] text-[var(--text-4)]" style={{ fontFamily: "var(--font-mono)" }}>
                            {taskRef(task.id)}
                            {task.createdBy ? ` · ${task.createdBy.name}` : ""}
                          </p>
                        </li>
                      ))}
                      {sourceTasks.length > 5 ? (
                        <li className="text-[11px] text-[var(--text-4)]">{sourceTasks.length - 5} more on the board</li>
                      ) : null}
                    </ul>
                  ) : (
                    <p className="text-xs leading-5 text-[var(--text-4)]">Nothing from this {voice ? "recording" : "call"} is on the board yet.</p>
                  )}
                </NoteCard>

                {meeting.clientId && onCreateManualTask ? (
                  <NoteCard n={(attendees.length > 0 ? 5 : 4) + (hasActionItems ? 1 : 0)} label="Add a task" bodyClassName="space-y-2 p-3">
                    <input
                      value={manualTaskTitle}
                      onChange={(event) => setManualTaskTitle(event.target.value)}
                      placeholder="Task title"
                      className="w-full rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2 text-sm text-[var(--text-1)] outline-none focus:border-[var(--accent)]"
                    />
                    <textarea
                      value={manualTaskDescription}
                      onChange={(event) => setManualTaskDescription(event.target.value)}
                      placeholder="Optional context from the notes"
                      className="min-h-[64px] w-full resize-none rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2 text-sm text-[var(--text-1)] outline-none focus:border-[var(--accent)]"
                    />
                    {manualTaskError ? <p className="text-xs text-rose-600">{manualTaskError}</p> : null}
                    <button
                      type="button"
                      onClick={() => void handleManualTaskCreate()}
                      disabled={isCreatingManualTask || !manualTaskTitle.trim()}
                      className="inline-flex w-full items-center justify-center gap-1 rounded-[6px] bg-[var(--accent)] px-2.5 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {isCreatingManualTask ? <Spinner tone="inverse" /> : <PlusIcon className="h-3 w-3" />}
                      {isCreatingManualTask ? "Creating…" : "Create task"}
                    </button>
                  </NoteCard>
                ) : null}
              </div>
            )}
          </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ClientDevelopersSection — compact name roster, Portal read-only view
// ---------------------------------------------------------------------------
/** Contact widget-card — used in the client's Slack+Contact 2-col row. Self-contained. */
function ContactCard({
  client,
  number,
  onEdit,
  style,
}: {
  client: ClientDetailRecord["client"];
  number: string;
  onEdit?: () => void;
  style?: React.CSSProperties;
}) {
  const addressLines = [client.addressLine1, client.addressLine2].filter(Boolean);
  const cityLine = [client.city, client.postcode].filter(Boolean).join(", ");
  const hasAddress = addressLines.length > 0 || Boolean(cityLine) || Boolean(client.country);
  const hasPrimary = Boolean(client.primaryContactName || client.primaryContactEmail || client.primaryContactPhone);
  const anyInfo = hasPrimary || Boolean(client.website) || hasAddress;
  return (
    <section className="widget-card motion-rise flex h-full flex-col" style={style}>
      <div className="widget-header">
        <span className="widget-header__label">
          <span className="widget-header__label--number">{number}</span>
          {" // CONTACT"}
        </span>
        {onEdit && (
          <Button type="button" variant="secondary" size="xs" onClick={onEdit}>
            <PencilIcon className="h-3 w-3" />
            Edit
          </Button>
        )}
      </div>
      <div className="flex-1 p-6">
        {anyInfo ? (
          <div className="grid gap-6 sm:grid-cols-2">
            {hasPrimary && (
              <div className="space-y-1.5">
                <p className="widget-data-label mb-2">Primary contact</p>
                {client.primaryContactName && (
                  <p className="text-sm font-medium text-[var(--text-1)]">{client.primaryContactName}</p>
                )}
                {client.primaryContactEmail && (
                  <a href={`mailto:${client.primaryContactEmail}`} className="block text-sm text-[var(--brand-700)] hover:underline">
                    {client.primaryContactEmail}
                  </a>
                )}
                {client.primaryContactPhone && (
                  <a href={`tel:${client.primaryContactPhone}`} className="block text-sm text-[var(--text-2)]">
                    {client.primaryContactPhone}
                  </a>
                )}
              </div>
            )}
            {client.website && (
              <div className="space-y-1.5">
                <p className="widget-data-label mb-2">Website</p>
                <a
                  href={client.website.startsWith("http") ? client.website : `https://${client.website}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm text-[var(--brand-700)] hover:underline"
                >
                  {client.website.replace(/^https?:\/\//, "")}
                </a>
              </div>
            )}
            {hasAddress && (
              <div className="space-y-1.5">
                <p className="widget-data-label mb-2">Address</p>
                {addressLines.map((line, i) => (
                  <p key={i} className="text-sm text-[var(--text-2)]">{line}</p>
                ))}
                {cityLine && <p className="text-sm text-[var(--text-2)]">{cityLine}</p>}
                {client.country && <p className="text-sm text-[var(--text-2)]">{client.country}</p>}
              </div>
            )}
          </div>
        ) : (
          <p className="text-sm text-[var(--text-4)]">No contact details yet — add via Edit.</p>
        )}
      </div>
    </section>
  );
}

function StatCard({
  number,
  label,
  value,
  icon: Icon,
  action,
  href,
  style,
}: {
  number: string;
  label: string;
  value: number;
  /** A small neutral outline icon beside the figure: what the number counts, at a glance. */
  icon?: React.ComponentType<{ className?: string }>;
  /** Optional small control pinned bottom-right (e.g. a jump link). */
  action?: React.ReactNode;
  /** When provided, the whole metric card becomes a navigation target. */
  href?: string;
  /** The entrance stagger (motion-rise). */
  style?: React.CSSProperties;
}) {
  // Counts up when the page arrives (docs/motion.md); reduced motion shows the value at once.
  const shown = useCountUp(value);
  const card = (
    <article
      className={cn(
        "widget-card motion-rise relative h-full",
        href && "transition hover:border-[var(--brand-400)] hover:bg-[var(--surface-1)]",
      )}
      style={style}
      aria-label={`${label}: ${value}`}
    >
      <div className="widget-header">
        <span className="widget-header__label">
          <span className="widget-header__label--number">{number}</span>
          {` // ${label}`}
        </span>
      </div>
      <div className="widget-body--compact relative">
        {Icon ? <Icon aria-hidden className="absolute right-4 top-4 h-5 w-5 text-[var(--text-4)]" /> : null}
        <p
          className="text-4xl leading-none tracking-tight text-[var(--text-1)] sm:text-5xl"
          style={{ fontFamily: "var(--font-display)" }}
          aria-hidden
        >
          {shown}
        </p>
        <p className="widget-data-label mt-2" aria-hidden>
          {label}
        </p>
      </div>
      {action ? <div className="absolute bottom-3 right-3">{action}</div> : null}
    </article>
  );

  if (!href) return card;
  return (
    <Link
      href={href}
      className="block h-full rounded-[10px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-500)] focus-visible:ring-offset-2"
    >
      {card}
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Slack helpers
// ---------------------------------------------------------------------------

/** Clean raw Slack message text into something readable. */
function formatSlackText(text: string): string {
  return (
    text
      // Slack links: <URL|display> → display text
      .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, "$2")
      // Bare Slack links: <https://...> → just the domain
      .replace(/<(https?:\/\/([^/>]+)[^>]*)>/g, "$2")
      // User mentions: <@UXXX> → @name (we don't have names here, keep @user)
      .replace(/<@([A-Z0-9]+)>/g, "@user")
      // Channel mentions: <!channel> <!here> <!everyone>
      .replace(/<!channel>/g, "@channel")
      .replace(/<!here>/g, "@here")
      .replace(/<!everyone>/g, "@everyone")
      // HTML entities, `&amp;` last so `&amp;lt;` stays the text `&lt;` (§435)
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#039;/g, "'")
      .replace(/&amp;/g, "&")
      // Slack bold *text* → keep readable as-is (strip asterisks)
      .replace(/\*([^*\n]+)\*/g, "$1")
      // Slack italic _text_
      .replace(/_([^_\n]+)_/g, "$1")
      // Slack strikethrough ~text~
      .replace(/~([^~\n]+)~/g, "$1")
      // Slack code `text`
      .replace(/`([^`]+)`/g, "$1")
      // Collapse excess whitespace
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

// ---------------------------------------------------------------------------
// SlackActivityBody — the body of the SLACK ACTIVITY card: the AI digest, or, when there isn't
// one, why not in plain words plus the latest messages, so the card is never a dead sentence
// over a channel full of messages (src/server/slack-activity-digest.ts).
// ---------------------------------------------------------------------------
function slackNoDigestReason(data: ClientSlackActivity): string {
  switch (data.reason) {
    case "ai_failed":
      return data.aiError ?? "The Slack digest couldn't be written this time.";
    case "no_ai_key":
      return "No AI provider is set up, so there's no digest. Add one in Settings → Integrations.";
    case "stale":
      return "No digest yet. It's written when someone who can use AI opens this page.";
    default:
      return "No digest yet.";
  }
}

function SlackActivityBody({
  data,
  isLoading,
  onConfigureClick,
  onRetry,
  retrying = false,
}: {
  data: ClientSlackActivity | undefined;
  isLoading: boolean;
  onConfigureClick?: () => void;
  /** "Try again" on a failed digest. Shown only when the viewer may use AI. */
  onRetry?: () => void;
  retrying?: boolean;
  /** Kept for the call site; the card only ever shows the compact view. */
  summaryOnly?: boolean;
}) {
  if (isLoading) {
    return (
      <div className="space-y-2.5 p-5" aria-hidden>
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-5/6" />
        <Skeleton className="h-3.5 w-2/3" />
      </div>
    );
  }

  if (!data || !data.configured) {
    const reason = data?.reason;
    return (
      <div className="flex flex-1 items-center gap-3 p-5">
        <ChatBubbleLeftRightIcon className="h-5 w-5 shrink-0 text-[var(--text-4)]" />
        {reason === "no_token" ? (
          <p className="text-sm text-[var(--text-3)]">
            No Slack bot token is set up.{" "}
            <Link href="/app/settings/integrations" className="text-[var(--brand-700)] hover:underline">
              Add one in Settings
            </Link>
          </p>
        ) : (
          <p className="text-sm text-[var(--text-3)]">
            No Slack channel is linked.
            {onConfigureClick ? (
              <>
                {" "}
                <button type="button" onClick={onConfigureClick} className="text-[var(--brand-700)] hover:underline">
                  Link one
                </button>
              </>
            ) : null}
          </p>
        )}
      </div>
    );
  }

  if (data.reason === "not_in_channel") {
    return (
      <div className="p-5">
        <p className="text-sm text-[var(--text-3)]">
          The Foundry bot hasn&apos;t been invited to{" "}
          <span className="font-medium text-[var(--text-2)]">{data.channelName}</span>. Invite it in Slack, then refresh.
        </p>
      </div>
    );
  }

  if (data.reason === "empty" || data.messages.length === 0) {
    return (
      <div className="p-5">
        <p className="text-sm text-[var(--text-3)]">No messages in {data.channelName ?? "the channel"} yet.</p>
      </div>
    );
  }

  const summaryLines = data.summary
    ? data.summary.split("\n").map((l) => l.trim()).filter(Boolean)
    : [];

  if (summaryLines.length > 0) {
    return (
      <div className="max-h-[360px] overflow-y-auto p-5">
        <p className="widget-data-label mb-3 flex items-center gap-1.5">
          <SparklesIcon className="h-3 w-3 text-[var(--brand-700)]" />
          AI digest
        </p>
        <ul className="space-y-2">
          {summaryLines.map((line, i) => {
            const clean = line.replace(/^\•\s*/, "").replace(/\*\*([^*]+)\*\*/g, "$1");
            const colonIdx = clean.indexOf(":");
            const label = colonIdx > 0 && colonIdx < 30 ? clean.slice(0, colonIdx) : null;
            const body = label ? clean.slice(colonIdx + 1).trim() : clean;
            return (
              <li key={i} className="flex gap-2 text-sm leading-5 text-[var(--text-2)]">
                <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--brand-600)]" />
                <span>
                  {label && <span className="font-semibold text-[var(--text-1)]">{label}: </span>}
                  {body}
                </span>
              </li>
            );
          })}
        </ul>
        {data.generatedAt ? <p className="widget-timestamp mt-4 opacity-60">Written {formatDate(data.generatedAt)}</p> : null}
      </div>
    );
  }

  // No digest: say why, then show what was actually said.
  const recent = [...data.messages].sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 4);
  const canRetry = Boolean(onRetry && data.canRefresh && data.reason === "ai_failed");
  return (
    <div className="flex max-h-[360px] flex-col overflow-y-auto">
      <div className="flex items-start gap-2.5 border-b border-[var(--border-3)] bg-[var(--surface-1)] px-5 py-3">
        {data.reason === "ai_failed" ? (
          <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        ) : (
          <SparklesIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-4)]" />
        )}
        <p className="min-w-0 flex-1 text-[13px] leading-5 text-[var(--text-2)]">{slackNoDigestReason(data)}</p>
        {canRetry ? (
          <Button type="button" variant="secondary" size="xs" onClick={onRetry} loading={retrying}>
            Try again
          </Button>
        ) : null}
      </div>
      <p className="widget-data-label px-5 pb-1 pt-3">Latest messages</p>
      <ul className="divide-y divide-[var(--border-3)]">
        {recent.map((msg) => (
          <li key={msg.id} className="flex gap-2.5 px-5 py-2.5">
            <Avatar name={msg.author} size={24} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-1.5">
                <span className="truncate text-xs font-semibold text-[var(--text-1)]">{msg.author}</span>
                <span className="widget-timestamp shrink-0 text-[10px] opacity-60">{formatDate(msg.ts)}</span>
              </div>
              <p className="mt-0.5 line-clamp-2 text-xs leading-[1.55] text-[var(--text-3)]">{formatSlackText(msg.text)}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PlatformCard — compact icon-anchored card
// ---------------------------------------------------------------------------
function PlatformCard({
  platform,
  slug,
  deletingId,
  setDeletingId,
}: {
  platform: ClientPlatformRecord;
  slug: string;
  deletingId: string | null;
  setDeletingId: (id: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const updateMutation = useUpdateClientPlatform(slug, platform.id);
  const deleteMutation = useDeleteClientPlatform(slug);
  const { error: toastError } = useToast();

  async function handleSave(input: {
    name: string;
    platformType?: string;
    url?: string;
    stagingUrl?: string;
    repoUrl?: string;
    username?: string;
    password?: string;
    notes?: string;
    previewImageUrl?: string;
  }) {
    setError(null);
    try {
      await updateMutation.mutateAsync(input);
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Delete ${platform.name}? Its links and saved sign-in details go too.`)) return;
    setDeletingId(platform.id);
    try {
      await deleteMutation.mutateAsync(platform.id);
    } catch (err) {
      toastError("Couldn't delete the platform", err instanceof Error ? err.message : undefined);
    } finally {
      setDeletingId(null);
    }
  }

  const primaryUrl = platform.url || platform.stagingUrl;

  return (
    <>
      <article
        className="group relative flex flex-row items-center gap-3 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-3 cursor-pointer hover:border-[var(--brand-400)] hover:shadow-sm transition-all"
        onClick={() => setEditing(true)}
      >
        {/* The platform's official mark, or a generic icon (src/lib/platform-icons.tsx). */}
        <PlatformMark url={primaryUrl} platformType={platform.platformType} />

        {/* Content */}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight text-[var(--text-1)]" title={platform.name}>{platform.name}</p>
          {primaryUrl && (
            <p className="truncate text-[11px] text-[var(--text-4)] leading-tight mt-0.5" title={primaryUrl}>
              {primaryUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}
            </p>
          )}
          {platform.renewsOn && (
            <p
              className={cn("mt-0.5 truncate text-[10px] uppercase tracking-[0.08em]", renewalTextTone(platform.renewsOn))}
              style={{ fontFamily: "var(--font-mono), 'JetBrains Mono', monospace" }}
              title={`${platform.renewalNote ?? "Renews"} · ${platform.renewsOn}`}
            >
              {platform.renewalNote ?? "Renews"} ·{" "}
              {new Date(`${platform.renewsOn}T00:00:00Z`).toLocaleDateString("en-GB", {
                day: "numeric",
                month: "short",
                year: "numeric",
                timeZone: "UTC",
              })}
            </p>
          )}
          {(platform.platformType ||
            platform.stagingUrl ||
            platform.repoUrl ||
            (platform.links?.length ?? 0) > 0) && (
            <div className="mt-1 flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
              {platform.platformType && (
                <span
                  className="rounded-[3px] bg-[var(--surface-1)] px-1.5 py-px text-[9px] font-medium uppercase tracking-[0.08em] text-[var(--text-4)]"
                  style={{ fontFamily: "var(--font-mono)" }}
                >
                  {platform.platformType}
                </span>
              )}
              {platform.stagingUrl && (
                <a
                  href={platform.stagingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-0.5 text-[10px] text-[var(--text-4)] hover:text-[var(--brand-700)] transition"
                  title="Staging"
                >
                  <ArrowTopRightOnSquareIcon className="h-3 w-3" />
                  <span>Stage</span>
                </a>
              )}
              {platform.repoUrl && (
                <a
                  href={platform.repoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-0.5 text-[10px] text-[var(--text-4)] hover:text-[var(--brand-700)] transition"
                  title="Repository"
                >
                  <CodeBracketIcon className="h-3 w-3" />
                  <span>Repo</span>
                </a>
              )}
              {/* Client-provided extras (ClickUp board, Figma file …). Already
                  scheme-checked server-side by normalisePlatformLinks, so these
                  can be rendered as anchors. */}
              {(platform.links ?? []).map((link) => (
                <a
                  key={link.url}
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex max-w-[140px] items-center gap-0.5 text-[10px] text-[var(--text-4)] transition hover:text-[var(--brand-700)]"
                  title={`${link.label} — ${link.url}`}
                >
                  <ArrowTopRightOnSquareIcon className="h-3 w-3 shrink-0" />
                  <span className="truncate">{link.label}</span>
                </a>
              ))}
            </div>
          )}
        </div>

        {/* Edit / delete — appear on hover */}
        <div
          className="flex shrink-0 items-center gap-0.5 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="rounded-[6px] p-1.5 text-[var(--text-4)] hover:bg-[var(--surface-1)] hover:text-[var(--text-2)] transition"
            title="Edit"
          >
            <PencilIcon className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={deletingId === platform.id}
            className="rounded-[6px] p-1.5 text-[var(--text-4)] hover:bg-red-50 hover:text-red-600 transition"
            title="Delete"
          >
            <TrashIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      </article>

      {editing && (
        <ClientPlatformFormModal
          platform={platform}
          slug={slug}
          onSave={(input) => void handleSave(input)}
          onClose={() => { setEditing(false); setError(null); }}
          isSaving={updateMutation.isPending}
          error={error}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// DesignCard — compact icon-anchored card
// ---------------------------------------------------------------------------
function DesignCard({
  design,
  slug,
  deletingId,
  setDeletingId,
  variant = "row",
  largeMark = false,
}: {
  /** row: a compact line in a long list. tile: a large card that fills its share of the column. */
  variant?: "row" | "tile";
  /** A lone design's tile is tall enough for the big mark; smaller tiles keep the 36px one. */
  largeMark?: boolean;
  design: ClientDesignRecord;
  slug: string;
  deletingId: string | null;
  setDeletingId: (id: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const updateMutation = useUpdateClientDesign(slug, design.id);
  const deleteMutation = useDeleteClientDesign(slug);
  const { error: toastError } = useToast();

  async function handleSave(input: { name: string; url?: string; notes?: string; previewImageUrl?: string }) {
    setError(null);
    try {
      await updateMutation.mutateAsync(input);
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Remove ${design.name} from this client?`)) return;
    setDeletingId(design.id);
    try {
      await deleteMutation.mutateAsync(design.id);
    } catch (err) {
      toastError("Couldn't remove the design", err instanceof Error ? err.message : undefined);
    } finally {
      setDeletingId(null);
    }
  }


  return (
    <>
      <article
        className={cn(
          "group relative cursor-pointer rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] transition-all hover:border-[var(--brand-400)] hover:shadow-sm",
          variant === "tile" ? "flex min-h-[88px] flex-col overflow-hidden" : "flex flex-row items-center gap-3 px-3 py-3",
        )}
        onClick={() =>
          design.url
            ? window.open(design.url, "_blank", "noopener,noreferrer")
            : setEditing(true)
        }
      >
        {variant === "tile" ? (
          // The preview fills the tile; without one, the tool's official mark sits in the middle.
          <div className="relative flex min-h-[24px] flex-1 items-center justify-center overflow-hidden border-b border-[var(--border-3)] bg-[var(--surface-1)]">
            {design.previewImageUrl && /^https:\/\//i.test(design.previewImageUrl) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={design.previewImageUrl} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
            ) : (
              <PlatformMark url={design.url} size={largeMark ? "lg" : "md"} />
            )}
          </div>
        ) : (
          /* The design tool's official mark (Figma, Miro …), or a generic icon. */
          <PlatformMark url={design.url} />
        )}

        <div className={cn("flex min-w-0 flex-1 items-center gap-3", variant === "tile" && "flex-none px-3 py-2.5")}>
        {/* Content */}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight text-[var(--text-1)]" title={design.name}>{design.name}</p>
          {design.url && (
            <p className="truncate text-[11px] text-[var(--text-4)] leading-tight mt-0.5" title={design.url}>
              {design.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
            </p>
          )}
          {design.notes && (
            <p className="mt-0.5 truncate text-[11px] text-[var(--text-3)]" title={design.notes}>{design.notes}</p>
          )}
        </div>

        {/* Edit / delete — appear on hover */}
        <div
          className="flex shrink-0 items-center gap-0.5 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="rounded-[6px] p-1.5 text-[var(--text-4)] hover:bg-[var(--surface-1)] hover:text-[var(--text-2)] transition"
            title="Edit"
          >
            <PencilIcon className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={deletingId === design.id}
            className="rounded-[6px] p-1.5 text-[var(--text-4)] hover:bg-red-50 hover:text-red-600 transition"
            title="Delete"
          >
            <TrashIcon className="h-3.5 w-3.5" />
          </button>
        </div>
        </div>
      </article>

      {editing && (
        <ClientDesignFormModal
          design={design}
          onSave={(input) => void handleSave(input)}
          onClose={() => { setEditing(false); setError(null); }}
          isSaving={updateMutation.isPending}
          error={error}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// ClientEditModal — edit client fields
// ---------------------------------------------------------------------------
/**
 * "Provision Slack channels" retry banner — only renders when the previous
 * channel provisioning attempt left an error on the client record, or when no
 * Slack channels are linked yet. Hits POST /api/clients/[slug]/provision-slack-channels.
 */
function SlackProvisionRetry({
  slug,
  initialError,
}: {
  slug: string;
  initialError: string | null;
}) {
  const [running, setRunning] = useState(false);
  const [internal, setInternal] = useState(true);
  const [external, setExternal] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [success, setSuccess] = useState<string | null>(null);

  if (!initialError && !error) {
    // Collapsed by default — operator can still open via the Edit modal save flow.
    return null;
  }

  async function run() {
    if (external && !email.trim()) {
      setError("Slack Connect requires an invitee email.");
      return;
    }
    setError(null);
    setSuccess(null);
    setRunning(true);
    try {
      const { provisionClientSlackChannels } = await import("@/lib/api");
      const result = await provisionClientSlackChannels(slug, {
        createInternal: internal || undefined,
        createExternal: external || undefined,
        externalInviteeEmail: external ? email.trim() || undefined : undefined,
      });
      const parts: string[] = [];
      if (result.internal) parts.push(`Internal: #${result.internal.name}`);
      if (result.external) parts.push(`External: #${result.external.name}`);
      setSuccess(parts.join(" · ") || "Done.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="rounded-[8px] border border-amber-300 bg-amber-50 px-3 py-2.5">
      <p className="text-xs font-medium text-amber-900">
        Slack channel provisioning needed
      </p>
      {error && (
        <p className="mt-1 text-[11px] text-amber-900/80">
          Previous attempt failed: <code>{error}</code>
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-amber-900">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
          Internal
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={external} onChange={(e) => setExternal(e.target.checked)} />
          Slack Connect
        </label>
        {external && (
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            type="email"
            placeholder="client@theirdomain.com"
            className="app-input flex-1 min-w-[200px] text-[11px]"
          />
        )}
        <button
          type="button"
          onClick={() => void run()}
          disabled={running}
          className="app-button app-button-secondary px-3 py-1 text-[11px] disabled:opacity-40"
        >
          {running ? "Provisioning…" : "Retry"}
        </button>
      </div>
      {success && <p className="mt-1.5 text-[11px] text-emerald-700">{success}</p>}
    </div>
  );
}

/**
 * Product-team multi-select for the Edit-client modal. Shows the chosen Gitwork
 * leads as removable chips + a searchable "+ Add" dropdown (not a wall of every
 * member). Selection order is preserved. These surface as the "Product" avatars
 * on the client wiki header.
 */
function ProductTeamField({
  value,
  onChange,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const membersQuery = useTeamMembers();
  const members = membersQuery.data?.members ?? [];
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const byId = new Map(members.map((m) => [m.userId, m] as const));
  const label = (id: string) => {
    const m = byId.get(id);
    return m ? m.name?.trim() || m.email : id;
  };
  const q = query.trim().toLowerCase();
  const available = members.filter(
    (m) => !value.includes(m.userId) && (!q || (m.name ?? m.email).toLowerCase().includes(q)),
  );

  return (
    <div>
      <span className="app-field-label">Product team (wiki)</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {value.map((id) => (
          <span
            key={id}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-50)] py-1 pl-2.5 pr-1.5 text-[12px] font-medium text-[var(--brand-700)]"
          >
            {label(id)}
            <button
              type="button"
              onClick={() => onChange(value.filter((x) => x !== id))}
              aria-label={`Remove ${label(id)}`}
              className="leading-none text-[var(--brand-700)]/60 transition hover:text-[var(--brand-700)]"
            >
              <XMarkIcon className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
        <div ref={ref} className="contents">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--border-2)] px-2.5 py-1 text-[12px] text-[var(--text-3)] transition hover:border-[var(--brand-500)] hover:text-[var(--text-1)]"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            Add
          </button>
          {/* Opens in the flow under the chips, not as a popover: a popover was cut off by the
              dialog's right edge once the chips wrapped the Add button over there (§361). */}
          {open && (
            <div className="mt-1 basis-full overflow-hidden rounded-[10px] border border-[var(--border-1)] bg-[var(--surface-0)] sm:max-w-sm">
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search members…"
                className="w-full border-b border-[var(--border-1)] bg-transparent px-3 py-2 text-base text-[var(--text-1)] outline-none sm:text-[13px]"
              />
              <div className="max-h-56 overflow-y-auto py-1">
                {membersQuery.isLoading ? (
                  <p className="px-3 py-2 text-[12px] text-[var(--text-4)]">Loading…</p>
                ) : available.length === 0 ? (
                  <p className="px-3 py-2 text-[12px] text-[var(--text-4)]">
                    {q ? "No matches." : "Everyone's added."}
                  </p>
                ) : (
                  available.map((m) => (
                    <button
                      key={m.userId}
                      type="button"
                      onClick={() => {
                        onChange([...value, m.userId]);
                        setQuery("");
                      }}
                      className="block w-full px-3 py-2 text-left text-[13px] text-[var(--text-2)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
                    >
                      {m.name?.trim() || m.email}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      <p className="mt-1.5 text-[11px] text-[var(--text-4)]">
        Shown as the &ldquo;Product&rdquo; avatars on this client&apos;s wiki header. Order preserved.
      </p>
    </div>
  );
}

// The Edit client dialog, in sections (§351). It was one long two-column form that scrolled inside
// the dialog, with every Slack channel in a native select. Now a rail picks one short section at a
// time, the pane keeps one height so switching doesn't jump, and Save sits under all of them: a
// change in any section is saved together, as before.
const EDIT_SECTIONS = [
  { id: "client", label: "Client", hint: "Name, logo, website", icon: BriefcaseIcon },
  { id: "contact", label: "Contact", hint: "Who we talk to, and where", icon: UserGroupIcon },
  { id: "engagement", label: "Engagement", hint: "Type, end date, retainer", icon: CalendarDaysIcon },
  { id: "connections", label: "Slack & Drive", hint: "Channels and the folder", icon: ChatBubbleLeftRightIcon },
  { id: "team", label: "Team", hint: "Leads and developers", icon: SparklesIcon },
  { id: "notes", label: "Notes", hint: "Anything else", icon: DocumentTextIcon },
  // §394: set up here, so the page only shows them once there's something in them.
  { id: "projects", label: "Projects", hint: "Work tied to a proposal", icon: FolderIcon },
  { id: "integrations", label: "Integrations", hint: "Their tools, on this board", icon: LinkIcon },
] as const;
type EditSectionId = (typeof EDIT_SECTIONS)[number]["id"];

function EditSectionHeading({ title, description }: { title: string; description?: string }) {
  return (
    <div className="mb-4">
      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-1)]">{title}</h3>
      {description ? <p className="mt-0.5 text-[13px] text-[var(--text-3)]">{description}</p> : null}
    </div>
  );
}

function ClientEditModal({
  form,
  onChange,
  onSave,
  onClose,
  isSaving,
  error,
  slug,
  clientId,
  clientName,
  slackProvisionError,
  canManageIntegrations = false,
}: {
  form: EditFormState;
  onChange: (form: EditFormState) => void;
  onSave: () => void;
  onClose: () => void;
  isSaving: boolean;
  error: string | null;
  slug: string;
  clientId: string;
  clientName: string;
  slackProvisionError: string | null;
  /** Admin+: connecting a client's tools writes to their whole board. */
  canManageIntegrations?: boolean;
}) {
  const { canManageCode, canViewClientFinancials } = usePermissions();
  const sections = EDIT_SECTIONS.filter((s) => s.id !== "integrations" || canManageIntegrations);
  const [channels, setChannels] = useState<SlackAvailableChannel[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [section, setSection] = useState<EditSectionId>("client");

  useEffect(() => {
    setLoadingChannels(true);
    fetchSlackChannels()
      .then(setChannels)
      .catch(() => setChannels([]))
      .finally(() => setLoadingChannels(false));
  }, []);

  function set(field: keyof EditFormState, value: string) {
    onChange({ ...form, [field]: value });
  }
  // The name is stored beside the id and shown on the client's page and by Dispatch.
  const channelName = (id: string) => channels.find((c) => c.id === id)?.name ?? "";

  // Retainer is off for most clients — gate the day fields behind a toggle, on only when set.
  const [retainerOn, setRetainerOn] = useState(
    () => Boolean(form.retainerDays && form.retainerDays.trim() !== ""),
  );
  function toggleRetainer(on: boolean) {
    setRetainerOn(on);
    // Turning it off clears both day fields in one update (so they persist as null).
    if (!on) onChange({ ...form, retainerDays: "", retainerDaysUsed: "" });
  }

  const noSlack = channels.length === 0 && !loadingChannels;

  return (
    <Modal
      open
      onClose={onClose}
      title="EDIT CLIENT"
      panelClassName="flex w-full max-w-4xl flex-col max-h-[calc(100dvh-5rem)] sm:max-h-[calc(100dvh-2rem)]"
    >
      {/* Who this is: the logo and name as they stand in the form, so you can see the edit land. */}
      <div className="flex shrink-0 items-center gap-3 border-b border-[var(--border-2)] px-5 py-4 sm:px-6">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)]">
          {form.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={form.logoUrl} alt="" className="h-full w-full object-contain" />
          ) : (
            <span className="text-sm font-semibold text-[var(--text-3)]">{(form.name.trim()[0] ?? "?").toUpperCase()}</span>
          )}
        </span>
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold tracking-[-0.02em] text-[var(--text-1)]">
            {form.name.trim() || "Untitled client"}
          </h2>
          <p className="text-[12px] text-[var(--text-4)]">Every section saves together.</p>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        {/* Section rail: a column on a desktop, a row of chips on a phone. */}
        <SectionRail label="Client details" items={sections} active={section} onSelect={setSection} />

        {/* One section at a time, at one height, so moving between them doesn't resize the dialog. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:h-[540px] sm:px-7 sm:py-6">
          {section === "client" ? (
            <div>
              <EditSectionHeading title="Client" description="How the client appears across Foundry and on their wiki." />
              <div className="space-y-5">
                <div>
                  <span className="app-field-label mb-2 block">Logo</span>
                  <LogoImagePicker value={form.logoUrl} onChange={(value) => set("logoUrl", value)} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="app-field-label">Client name</span>
                    <input value={form.name} onChange={(e) => set("name", e.target.value)} className="app-input text-base sm:text-sm" />
                  </label>
                  <label className="block">
                    <span className="app-field-label">Website</span>
                    <WebsiteInput value={form.website} onChange={(v) => set("website", v)} />
                  </label>
                </div>
              </div>
            </div>
          ) : null}

          {section === "contact" ? (
            <div className="space-y-6">
              <div>
                <EditSectionHeading title="Primary contact" description="The person at the client we deal with day to day." />
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="app-field-label">Name</span>
                    <input
                      value={form.primaryContactName}
                      onChange={(e) => set("primaryContactName", e.target.value)}
                      className="app-input text-base sm:text-sm"
                      placeholder="Jane Smith"
                    />
                  </label>
                  <label className="block">
                    <span className="app-field-label">Email</span>
                    <input
                      value={form.primaryContactEmail}
                      onChange={(e) => set("primaryContactEmail", e.target.value)}
                      className="app-input text-base sm:text-sm"
                      placeholder="jane@client.com"
                      type="email"
                    />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="app-field-label">Phone</span>
                    <PhoneInput value={form.primaryContactPhone} onChange={(v) => set("primaryContactPhone", v)} />
                  </label>
                </div>
              </div>
              <div className="border-t border-[var(--border-2)] pt-5">
                <EditSectionHeading title="Address" />
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="app-field-label">Address line 1</span>
                    <input
                      value={form.addressLine1}
                      onChange={(e) => set("addressLine1", e.target.value)}
                      className="app-input text-base sm:text-sm"
                      placeholder="123 High Street"
                    />
                  </label>
                  <label className="block">
                    <span className="app-field-label">Address line 2</span>
                    <input
                      value={form.addressLine2}
                      onChange={(e) => set("addressLine2", e.target.value)}
                      className="app-input text-base sm:text-sm"
                      placeholder="Floor 2"
                    />
                  </label>
                  <label className="block">
                    <span className="app-field-label">City</span>
                    <input value={form.city} onChange={(e) => set("city", e.target.value)} className="app-input text-base sm:text-sm" placeholder="London" />
                  </label>
                  <label className="block">
                    <span className="app-field-label">Postcode</span>
                    <input value={form.postcode} onChange={(e) => set("postcode", e.target.value)} className="app-input text-base sm:text-sm" placeholder="SW1A 1AA" />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="app-field-label">Country</span>
                    <CountrySelect value={form.country} onChange={(v) => set("country", v)} />
                  </label>
                </div>
              </div>
            </div>
          ) : null}

          {section === "engagement" ? (
            <div>
              <EditSectionHeading title="Engagement" description="How the work is structured, and when it ends." />
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="app-field-label">Engagement type</span>
                  <select
                    value={form.engagementType}
                    onChange={(e) => onChange({ ...form, engagementType: e.target.value as ClientEngagementType | "" })}
                    className="app-select w-full"
                  >
                    <option value="">— Unset —</option>
                    <option value="FIXED_SCOPE">Fixed scope</option>
                    <option value="PHASED">Phased</option>
                    <option value="ROLLING">Rolling</option>
                    <option value="RETAINER">Retainer</option>
                  </select>
                </label>
                <label className="block">
                  <span className="app-field-label">End date</span>
                  <DatePicker value={form.endDate} onChange={(next) => set("endDate", next)} />
                </label>
              </div>

              {/* Financial viewers only (§434): anyone else is sent no retainer, so the switch would read off. */}
              {canViewClientFinancials ? (
              <div className="mt-6 border-t border-[var(--border-2)] pt-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium text-[var(--text-1)]">Retainer</p>
                    <p className="mt-0.5 text-[13px] text-[var(--text-3)]">A set number of days a month, with what&rsquo;s been used so far.</p>
                  </div>
                  <Switch checked={retainerOn} onChange={toggleRetainer} label="Retainer" />
                </div>
                {retainerOn ? (
                  <div className="mt-4 grid grid-cols-2 gap-4">
                    <label className="block">
                      <span className="app-field-label">Days / month</span>
                      <input
                        value={form.retainerDays}
                        onChange={(e) => set("retainerDays", e.target.value)}
                        className="app-input text-base sm:text-sm"
                        type="number"
                        min={0}
                        max={31}
                        placeholder="e.g. 28"
                      />
                    </label>
                    <label className="block">
                      <span className="app-field-label">Used this month</span>
                      <input
                        value={form.retainerDaysUsed}
                        onChange={(e) => set("retainerDaysUsed", e.target.value)}
                        className="app-input text-base sm:text-sm"
                        type="number"
                        min={0}
                        max={31}
                        placeholder="e.g. 12"
                      />
                    </label>
                  </div>
                ) : null}
              </div>
              ) : null}
            </div>
          ) : null}

          {section === "connections" ? (
            <div className="space-y-6">
              <div>
                <EditSectionHeading title="Slack" description="Type to find a channel. Foundry posts updates and answers in them." />
                <div className="space-y-4">
                  <div>
                    <span className="app-field-label flex items-center gap-1.5">
                      <SlackGlyph className="h-3.5 w-3.5 shrink-0" />
                      Internal channel
                      <span className="font-normal text-[var(--text-4)]">· the team</span>
                    </span>
                    <SlackChannelPicker
                      label="Internal Slack channel"
                      value={form.slackInternalChannelId || form.slackChannelId}
                      // The older single channel shows here when no internal one is set, so clearing clears both.
                      onChange={(id) =>
                        onChange({
                          ...form,
                          slackInternalChannelId: id,
                          slackInternalChannelName: channelName(id),
                          slackChannelId: id ? form.slackChannelId : "",
                        })
                      }
                      channels={channels}
                      loading={loadingChannels}
                      disabled={noSlack}
                    />
                  </div>
                  <div>
                    <span className="app-field-label flex items-center gap-1.5">
                      <SlackGlyph className="h-3.5 w-3.5 shrink-0" />
                      External channel
                      <span className="font-normal text-[var(--text-4)]">· shared with the client</span>
                    </span>
                    <SlackChannelPicker
                      label="External Slack channel"
                      value={form.slackExternalChannelId}
                      onChange={(id) =>
                        onChange({ ...form, slackExternalChannelId: id, slackExternalChannelName: channelName(id) })
                      }
                      channels={channels}
                      loading={loadingChannels}
                      disabled={noSlack}
                    />
                  </div>
                  {noSlack ? (
                    <p className="text-[13px] text-[var(--text-4)]">Connect Slack in Settings → Integrations to pick channels here.</p>
                  ) : null}
                  <SlackProvisionRetry slug={slug} initialError={slackProvisionError} />
                </div>
              </div>
              <div className="border-t border-[var(--border-2)] pt-5">
                <EditSectionHeading title="Google Drive" description="The client's folder, shown in Portal and on their wiki." />
                <label className="block">
                  <span className="app-field-label">Folder URL</span>
                  <input
                    value={form.googleDriveFolderUrl}
                    onChange={(e) => set("googleDriveFolderUrl", e.target.value)}
                    className="app-input text-base sm:text-sm"
                    placeholder="https://drive.google.com/drive/folders/…"
                    type="url"
                  />
                </label>
              </div>
            </div>
          ) : null}

          {section === "team" ? (
            <div className="space-y-6">
              <div>
                <EditSectionHeading title="Product team" description="Gitwork's leads for this client." />
                <ProductTeamField
                  value={form.productTeamUserIds}
                  onChange={(ids) => onChange({ ...form, productTeamUserIds: ids })}
                />
              </div>
              {/* Developers here too (§361), the same list as Assign developers. It places people
                  as you tick, not on Save, so it never disagrees with Staff and Pipeline. */}
              {canManageCode ? (
                <div>
                  <EditSectionHeading title="Developers" description="Who works on this client. Saved as you tick." />
                  <AssignDevelopersPanel clientId={clientId} clientName={clientName} />
                </div>
              ) : null}
            </div>
          ) : null}

          {section === "notes" ? (
            <div className="flex h-full flex-col">
              <EditSectionHeading title="Notes" description="For the team only. The client never sees these." />
              <textarea
                aria-label="Notes"
                value={form.notes}
                onChange={(e) => set("notes", e.target.value)}
                className="app-textarea min-h-[200px] flex-1 text-base sm:text-sm"
                placeholder="General notes about this client…"
              />
            </div>
          ) : null}

          {section === "projects" ? (
            <div>
              <EditSectionHeading
                title="Projects"
                description="A project ties a piece of work together: the proposal it came from, its dates, releases and tasks. It shows on the client's page once there is one. Saves as you go."
              />
              <ClientProjectsCard number="" slug={slug} clientId={clientId} canManage />
            </div>
          ) : null}

          {section === "integrations" && canManageIntegrations ? (
            <div>
              <EditSectionHeading
                title="Integrations"
                description="Connect the client's own tools. A connection shows on the client's page once it's live; an invite waiting for the client stays here. Saves as you go."
              />
              <ClientIntegrationsCard number="" slug={slug} />
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3.5 sm:px-6">
        {error ? (
          <p role="alert" className="mr-auto min-w-0 text-sm text-[var(--danger-500)]">
            {error}
          </p>
        ) : null}
        <Button type="button" variant="secondary" size="md" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" variant="primary" size="md" loading={isSaving} onClick={onSave}>
          Save changes
        </Button>
      </div>
    </Modal>
  );
}

// ─── Pending review banner ──────────────────────────────────────────────────

type ActivationChecklistItem = {
  id: string;
  label: string;
  detail: string;
  complete: boolean;
  required: boolean;
};

type ActivationChecklist = {
  items: ActivationChecklistItem[];
  readyCount: number;
  requiredMissing: number;
  totalCount: number;
};

const LEGAL_DOCUMENT_TYPES = new Set(["SOW", "MSA", "NDA", "DSA"]);

function documentSummary(document: ClientDetailRecord["proposals"][number] | undefined): string {
  if (!document) return "";
  const type = document.documentType === "PROPOSAL" ? "Proposal" : document.documentType;
  return `${type}: ${document.title}`;
}

function buildActivationChecklist({
  client,
  proposals,
  platforms,
  designs,
  showBank,
}: Pick<ClientDetailRecord, "client" | "proposals" | "platforms" | "designs"> & { showBank: boolean }): ActivationChecklist {
  const acceptedProposal = proposals.find(
    (document) => document.documentType === "PROPOSAL" && document.status === "ACCEPTED",
  );
  const acceptedLegalDocument = proposals.find(
    (document) => LEGAL_DOCUMENT_TYPES.has(document.documentType) && document.status === "ACCEPTED",
  );
  // A sent invoice or letter isn't waiting for sign-off, and Press doesn't say which it is.
  const sentCommercialDocument = proposals.find(
    (document) => document.documentType !== "PRESS" && ["SENT", "ACCEPTED"].includes(document.status),
  );
  const contactReady = Boolean(client.primaryContactName && client.primaryContactEmail);
  const deliveryReady = Boolean(
    client.googleDriveFolderUrl ||
      client.slackInternalChannelId ||
      client.slackChannelId ||
      platforms.length > 0 ||
      designs.length > 0,
  );

  const items: ActivationChecklistItem[] = [
    {
      id: "onboarding",
      label: "Onboarding submitted",
      complete: Boolean(client.onboardingId),
      required: true,
      detail: client.onboardingId ? "Linked onboarding record found." : "No onboarding record linked yet.",
    },
    {
      id: "commercial",
      label: "Commercial sign-off",
      complete: Boolean(acceptedProposal || acceptedLegalDocument),
      required: true,
      detail:
        documentSummary(acceptedLegalDocument ?? acceptedProposal) ||
        (sentCommercialDocument
          ? `${documentSummary(sentCommercialDocument)} is still awaiting acceptance.`
          : "No accepted proposal or legal document yet."),
    },
    {
      id: "contract",
      label: "Contract pack",
      complete: Boolean(acceptedLegalDocument),
      required: false,
      detail: acceptedLegalDocument
        ? documentSummary(acceptedLegalDocument)
        : acceptedProposal
          ? "Accepted proposal present; legal pack can be added separately."
          : "Add an SOW, MSA, NDA, or DSA where the engagement needs it.",
    },
    {
      id: "contact",
      label: "Primary contact",
      complete: contactReady,
      required: true,
      detail: contactReady
        ? `${client.primaryContactName} / ${client.primaryContactEmail}`
        : "Primary name and email are not both filled.",
    },
    {
      id: "delivery",
      label: "Delivery setup",
      complete: deliveryReady,
      required: false,
      detail: deliveryReady
        ? "At least one workspace, channel, platform, or design link exists."
        : "No delivery workspace, channel, platform, or design link yet.",
    },
    ...(showBank
      ? [
          {
            id: "bank",
            label: "Bank details",
            complete: Boolean(client.bank?.onFile),
            required: false,
            detail: client.bank?.onFile
              ? `Bank details on file${client.bank.accountNumberLast4 ? ` ending ${client.bank.accountNumberLast4}` : ""}.`
              : "Not on file.",
          },
        ]
      : []),
  ];

  return {
    items,
    readyCount: items.filter((item) => item.complete).length,
    requiredMissing: items.filter((item) => item.required && !item.complete).length,
    totalCount: items.length,
  };
}

function PendingReviewBanner({
  slug,
  companyName,
  checklist,
}: {
  slug: string;
  companyName: string;
  checklist: ActivationChecklist;
}) {
  const setStatus = useSetClientStatus(slug);
  const [error, setError] = useState<string | null>(null);

  const handleMove = async () => {
    setError(null);
    try {
      // The client already exists (materialised on submit) — moving to workflow
      // just flips PENDING_REVIEW → ACTIVE, which enables Pulse + full access.
      await setStatus.mutateAsync({ status: "ACTIVE" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Move failed");
    }
  };

  return (
    <section className="rounded-[10px] border border-amber-200 bg-amber-50 px-5 py-4 dark:border-amber-800/50 dark:bg-amber-950/30">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            Pending activation review
          </p>
          <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300/90">
            {companyName} has {checklist.readyCount}/{checklist.totalCount} checks ready.
            {checklist.requiredMissing > 0
              ? ` ${checklist.requiredMissing} required check${checklist.requiredMissing === 1 ? "" : "s"} still need attention.`
              : " Required checks are clear."}
          </p>
        </div>
        <Button
          type="button"
          variant="primary"
          size="sm"
          loading={setStatus.isPending}
          onClick={() => void handleMove()}
          data-slug={slug}
        >
          <CheckCircleIcon className="h-4 w-4" />
          {checklist.requiredMissing > 0 ? "Move anyway" : "Move to workflow"}
        </Button>
      </div>
      <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {checklist.items.map((item) => (
          <div
            key={item.id}
            className={cn(
              "flex min-w-0 items-start gap-2 rounded-[8px] border bg-white px-3 py-2",
              item.complete
                ? "border-emerald-200 dark:border-emerald-800/50"
                : item.required
                  ? "border-amber-300 dark:border-amber-700"
                  : "border-[var(--border-2)]",
            )}
          >
            {item.complete ? (
              <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : item.required ? (
              <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            ) : (
              <XMarkIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-4)]" />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-xs font-semibold text-[var(--text-1)]">{item.label}</p>
                {item.required ? (
                  <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                    Required
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-[var(--text-3)]">
                {item.detail}
              </p>
            </div>
          </div>
        ))}
      </div>
      {error && (
        <p className="mt-2 text-xs text-rose-700 dark:text-rose-400">{error}</p>
      )}
    </section>
  );
}

// ─── Bank details section (Reveal-on-demand) ───────────────────────────────

function BankDetailsModal({
  open,
  onClose,
  slug,
  bank,
}: {
  open: boolean;
  onClose: () => void;
  slug: string;
  bank: ClientBankSummary;
}) {
  const [revealed, setRevealed] = useState<ClientBankReveal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const revealMutation = useRevealClientBank();

  // Re-mask whenever the modal closes so decrypted values never linger in
  // component state after the operator is done looking.
  useEffect(() => {
    if (!open) {
      setRevealed(null);
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const handleReveal = async () => {
    setError(null);
    if (revealed) {
      setRevealed(null);
      return;
    }
    try {
      const result = await revealMutation.mutateAsync(slug);
      setRevealed(result.bank);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reveal failed");
    }
  };

  return (
    <div
      className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="app-dialog-panel w-full max-w-lg overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="widget-header">
          <span className="widget-header__label">
            <BanknotesIcon className="mr-1 inline h-3.5 w-3.5 text-[var(--brand-700)]" />
            BANK DETAILS
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[4px] p-1 text-[var(--text-4)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)] transition-colors"
            title="Close"
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="p-6">
          <div className="mb-4 flex items-center gap-2 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2 text-xs text-[var(--text-3)]">
            <BanknotesIcon className="h-4 w-4 shrink-0 text-[var(--brand-700)]" />
            Encrypted at rest. Reveal is server-side only and not cached.
          </div>
          {/* Fixed-height area so the modal doesn't change size on reveal/hide. */}
          <div className="min-h-[210px]">
          {!revealed ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <BankField label="Account" value={bank.accountNumberLast4 ? `•••• ${bank.accountNumberLast4}` : "On file"} />
              <BankField label="Currency" value={bank.currency ?? "—"} />
              <BankField label="Status" value="Encrypted" />
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <BankField label="Account holder" value={revealed.accountHolder ?? "—"} mono />
              <BankField label="Bank name" value={revealed.bankName ?? "—"} />
              <BankField label="Sort code" value={revealed.sortCode ?? "—"} mono />
              <BankField label="Account number" value={revealed.accountNumber ?? "—"} mono />
              {revealed.iban && <BankField label="IBAN" value={revealed.iban} mono />}
              {revealed.swiftBic && <BankField label="SWIFT / BIC" value={revealed.swiftBic} mono />}
              <BankField label="Currency" value={revealed.currency ?? "—"} />
            </div>
          )}
          </div>
          {error && <p className="mt-3 text-xs text-rose-700">{error}</p>}
          <div className="mt-6 flex justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void handleReveal()}
              disabled={revealMutation.isPending}
            >
              {revealed ? (
                <>
                  <EyeSlashIcon className="h-4 w-4" />
                  Hide
                </>
              ) : (
                <>
                  <EyeIcon className="h-4 w-4" />
                  {revealMutation.isPending ? "Revealing…" : "Reveal"}
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function BankField({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <p className="widget-data-label">{label}</p>
      <p
        className={cn(
          "text-sm text-[var(--text-1)]",
          mono && "font-mono",
        )}
      >
        {value}
      </p>
    </div>
  );
}

/**
 * The Documents card's two tabs, in the header band: Foundry documents and links, or the
 * client's Google Drive folder. Mono caps, like the band they sit in; the linked count rides
 * on its own tab so the band stays one 36px line.
 */
function DocsTabs({
  value,
  onChange,
  linkedCount,
}: {
  value: "docs" | "drive";
  onChange: (v: "docs" | "drive") => void;
  linkedCount: number;
}) {
  const tab = (v: "docs" | "drive", label: string) => {
    const on = value === v;
    return (
      <button
        type="button"
        role="tab"
        aria-selected={on}
        onClick={() => onChange(v)}
        className={`rounded-[4px] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] transition-colors ${
          on ? "bg-[var(--surface-brand)] text-[var(--brand-700)]" : "text-[var(--text-3)] hover:text-[var(--text-1)]"
        }`}
        style={{ fontFamily: "var(--font-mono)" }}
      >
        {label}
      </button>
    );
  };
  return (
    <div role="tablist" aria-label="Documents or Drive" className="flex shrink-0 items-center gap-0.5" data-docs-tabs>
      {tab("docs", `Linked ${linkedCount}`)}
      {tab("drive", "Drive")}
    </div>
  );
}
