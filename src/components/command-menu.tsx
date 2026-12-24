"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRightIcon,
  BuildingOffice2Icon,
  ChatBubbleLeftRightIcon,
  CheckCircleIcon,
  MegaphoneIcon,
  MicrophoneIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  InboxArrowDownIcon,
  LifebuoyIcon,
  MagnifyingGlassIcon,
  MoonIcon,
  PlusIcon,
  SunIcon,
  UserIcon,
} from "@heroicons/react/24/outline";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "@/components/providers/theme-provider";
import { EasyCommandMenu, type EasyCommandItem } from "@/components/ui/easyui/command-menu";
import { useClientList, useProposalList } from "@/hooks/use-proposals";
import { cn } from "@/lib/format";
import { isCommandMenuShortcut, rankCommands, type CommandItem } from "@/lib/command-menu";
import { normaliseQuery, type SearchGroup, type SearchHit, type SearchResponse } from "@/lib/global-search";
import { apiFetch } from "@/lib/api";
import { useToast } from "@/components/ui/toast";
import { openDispatch } from "@/lib/dispatch/open";
import { DISPATCH_HOME } from "@/lib/dispatch/page";
import { useDispatchAvailable } from "@/hooks/use-dispatch";
import { MY_WORK_KEY } from "@/hooks/use-my-work";
import { parseQuickAdd } from "@/lib/my-work/quick-add";
import { localToday } from "@/lib/my-work/views";
import type { MyWorkSnapshot } from "@/types/my-work";

const SEARCH_ICON: Record<SearchGroup, React.ComponentType<{ className?: string }>> = {
  Tasks: CheckCircleIcon,
  Requests: InboxArrowDownIcon,
  Meetings: ChatBubbleLeftRightIcon,
  Care: LifebuoyIcon,
  People: UserIcon,
};

const SEARCH_LABEL: Record<SearchGroup, string> = {
  Tasks: "Task",
  Requests: "Request",
  Meetings: "Meeting",
  Care: "Care",
  People: "Person",
};

/** Waits until typing pauses, so each keystroke isn't a request. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** A sidebar entry, as the shell already has it: filtered to what this viewer may open. */
export interface CommandPage {
  href?: string;
  label: string;
  description?: string;
  icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
}

const OPEN_EVENT = "foundry:command-menu";

/** Open the menu from anywhere, e.g. a header button. */
export function openCommandMenu() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** "IN_PROGRESS" → "In Progress". Tolerates a missing value: list rows are API data, not a guarantee. */
function titleCase(s: string | null | undefined): string {
  return (s ?? "")
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** The label shown beside each result, in EasyUI's category slot. */
const CATEGORY_LABEL: Record<CommandItem["group"], string> = {
  "Go to": "Page",
  Clients: "Client",
  Documents: "Document",
  Actions: "Action",
};

/**
 * ⌘K / Ctrl+K: jump to any product, client or document, or run an action, without the mouse.
 * The palette itself is EasyUI's Command Menu (src/components/ui/easyui/command-menu.tsx); this
 * file decides what is in it.
 *
 * The pages are the shell's own nav, so the menu can never offer a product the sidebar hides.
 * Clients and documents load only once the menu is first opened, and only when the viewer has
 * that module, so a closed menu costs nothing and a developer without Docs never calls the API.
 */
export function CommandMenu({
  pages,
  canSeeClients,
  canSeeDocs,
  mapHref = (href) => href,
  searchRecords = true,
  canUseMyWork = false,
  canUseSocial = false,
  canUseRecordings = false,
  canManageDispatch = false,
}: {
  pages: CommandPage[];
  canSeeClients: boolean;
  canSeeDocs: boolean;
  /** The demo shell maps /app links onto its /demo pages. */
  mapHref?: (href: string) => string;
  /** Search tasks, requests, meetings, Care and people on the server as you type. */
  searchRecords?: boolean;
  /** Offer "Open My work" and "Add to my work" (§282). Internal people only; not the demo. */
  canUseMyWork?: boolean;
  /** The Social planner (§444): everyone inside a business that has Labs. */
  canUseSocial?: boolean;
  /** Your own phone recordings (§449): anyone who may connect the phone app. */
  canUseRecordings?: boolean;
  /** Offer Dispatch's page (§371): its settings, knowledge base, library and tuning. Super Admins. */
  canManageDispatch?: boolean;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const { resolved, setMode } = useTheme();
  const [open, setOpen] = useState(false);
  const [everOpened, setEverOpened] = useState(false);

  const clients = useClientList(undefined, { enabled: everOpened && canSeeClients });
  const dispatchAvailable = useDispatchAvailable();
  const [query, setQuery] = useState("");
  const searchQ = normaliseQuery(useDebounced(query, 220));
  const search = useQuery({
    queryKey: ["global-search", searchQ],
    queryFn: () => apiFetch<SearchResponse>(`/api/search?q=${encodeURIComponent(searchQ ?? "")}`),
    enabled: open && searchRecords && Boolean(searchQ),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
  // Only show hits for what's typed now, never a previous query's.
  const current = normaliseQuery(query) === searchQ;
  const hits = useMemo<SearchHit[]>(
    () => (search.data && search.data.query === searchQ && current ? search.data.hits : []),
    [search.data, searchQ, current],
  );
  const docs = useProposalList({}, { enabled: everOpened && canSeeDocs });

  const show = useCallback(() => {
    setEverOpened(true);
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isCommandMenuShortcut(e)) return;
      e.preventDefault();
      setOpen((wasOpen) => {
        if (!wasOpen) setEverOpened(true);
        return !wasOpen;
      });
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, show);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, show);
    };
  }, [show]);

  const commands = useMemo<CommandItem[]>(() => {
    const out: CommandItem[] = pages
      .filter((p) => p.href)
      .map((p) => ({ id: `page:${p.href}`, group: "Go to", label: p.label, hint: p.description, href: p.href }));
    out.push({ id: "page:/app/settings", group: "Go to", label: "Settings", hint: "Workspace and account", href: "/app/settings" });
    for (const c of clients.data?.clients ?? []) {
      out.push({
        id: `client:${c.id}`,
        group: "Clients",
        label: c.name,
        hint: titleCase(c.status) || undefined,
        keywords: c.slug,
        href: `/app/portal/${c.slug}`,
      });
    }
    for (const d of docs.data?.proposals ?? []) {
      out.push({
        id: `doc:${d.id}`,
        group: "Documents",
        label: d.title,
        hint: [titleCase(d.documentType), d.clientName].filter(Boolean).join(" · "),
        keywords: d.documentNumber ?? undefined,
        href: `/app/docs/${d.id}`,
      });
    }
    if (dispatchAvailable) {
      out.push({
        id: "action:dispatch",
        group: "Actions",
        label: "Ask Dispatch",
        hint: "Ask Claude about a client you work on",
        keywords: "dispatch ask ai claude question help",
        action: "ask-dispatch",
      });
    }
    if (canManageDispatch) {
      out.push({
        id: `page:${DISPATCH_HOME}`,
        group: "Go to",
        label: "Dispatch",
        hint: "Settings, AI spend, knowledge base, library and tuning",
        keywords: "dispatch settings budget spend knowledge base library tuning tune tests vocabulary",
        href: DISPATCH_HOME,
      });
    }
    if (canSeeClients && canUseMyWork) {
      out.push({ id: "page:/app/portal/client-work", group: "Go to", label: "Client work", hint: "Late, stuck or waiting, across every client", keywords: "overdue blocked late stuck waiting all clients work tasks", href: "/app/portal/client-work" });
    }
    if (canUseMyWork) {
      out.push({ id: "page:/app/my-work", group: "Go to", label: "My work", hint: "Your own to-dos", keywords: "todo to-do list personal today", href: "/app/my-work" });
      out.push({
        id: "action:my-work",
        group: "Actions",
        label: "Add to my work…",
        hint: "Type it, then pick this",
        keywords: "add todo to-do task remind reminder note",
        action: "add-my-work",
      });
    }
    if (canUseSocial) {
      out.push({ id: "page:/app/social", group: "Go to", label: "Social", hint: "Your LinkedIn posts and images", keywords: "social planner linkedin post carousel image", href: "/app/social" });
    }
    if (canUseRecordings) {
      out.push({ id: "page:/app/recordings", group: "Go to", label: "Recordings", hint: "Your voice notes and meetings from the phone", keywords: "recordings voice note transcript phone foundry os audio memo", href: "/app/recordings" });
    }
    out.push({
      id: "action:theme",
      group: "Actions",
      label: resolved === "dark" ? "Switch to light mode" : "Switch to dark mode",
      keywords: "theme appearance dark light",
      action: "toggle-theme",
    });
    return out;
  }, [pages, clients.data, docs.data, resolved, dispatchAvailable, canSeeClients, canUseMyWork, canUseSocial, canUseRecordings, canManageDispatch]);

  const items = useMemo<EasyCommandItem[]>(() => {
    const iconFor = (item: CommandItem) => {
      if (item.group === "Go to") {
        if (item.href === "/app/settings") return Cog6ToothIcon;
        if (item.href === "/app/my-work") return CheckCircleIcon;
        if (item.href === "/app/social") return MegaphoneIcon;
        if (item.href === "/app/recordings") return MicrophoneIcon;
        if (item.href === DISPATCH_HOME) return ChatBubbleLeftRightIcon;
        return pages.find((p) => p.href === item.href)?.icon ?? ArrowRightIcon;
      }
      if (item.group === "Clients") return BuildingOffice2Icon;
      if (item.group === "Documents") return DocumentTextIcon;
      if (item.action === "ask-dispatch") return ChatBubbleLeftRightIcon;
      if (item.action === "add-my-work") return PlusIcon;
      return resolved === "dark" ? SunIcon : MoonIcon;
    };
    const recordItems: EasyCommandItem[] = hits.map((h) => {
      const Icon = SEARCH_ICON[h.group];
      return {
        id: h.id,
        title: h.title,
        hint: h.hint,
        category: SEARCH_LABEL[h.group],
        icon: <Icon aria-hidden className="h-4 w-4 shrink-0 text-[var(--text-3)]" />,
        onSelect: () => {
          setOpen(false);
          router.push(mapHref(h.href));
        },
      };
    });
    return [...commands.map((item) => {
      const Icon = iconFor(item);
      return {
        id: item.id,
        title:
          item.action === "ask-dispatch" && query.trim()
            ? `Ask Dispatch: “${query.trim()}”`
            : item.action === "add-my-work" && query.trim()
              ? `Add to my work: “${query.trim()}”`
              : item.label,
        category: CATEGORY_LABEL[item.group],
        icon: <Icon aria-hidden className="h-4 w-4 shrink-0 text-[var(--text-3)]" />,
        onSelect: () => {
          setOpen(false);
          if (item.action === "toggle-theme") setMode(resolved === "dark" ? "light" : "dark");
          else if (item.action === "add-my-work") {
            const text = query.trim();
            if (!text) {
              router.push("/app/my-work");
              return;
            }
            // The typed words become the to-do, read like the quick add ("fri 3pm #Hiring").
            const today = localToday();
            const lists = queryClient.getQueryData<MyWorkSnapshot>(MY_WORK_KEY)?.lists ?? [];
            const parsed = parseQuickAdd(text, { today, lists });
            void apiFetch("/api/my-work/items", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ title: parsed.title, dueDate: parsed.dueDate ?? today, dueTime: parsed.dueTime, listId: parsed.listId }),
            })
              .then(() => queryClient.invalidateQueries({ queryKey: MY_WORK_KEY }))
              .then(() => router.push("/app/my-work"))
              .catch(() => toast.error("Couldn't add that to My work", `“${text}” wasn't saved. Please try again.`));
          }
          else if (item.action === "ask-dispatch") {
            const m = /^\/app\/portal\/([^/?#]+)/.exec(window.location.pathname);
            openDispatch({ clientSlug: m?.[1], prompt: query.trim() });
          }
          else if (item.href) router.push(mapHref(item.href));
        },
      };
    }), ...recordItems];
  }, [commands, hits, pages, resolved, setMode, router, mapHref, query, queryClient, toast]);

  // Foundry's ranking, not EasyUI's substring filter: grouped, capped, typo-tolerant, and clients
  // and documents only once you type.
  const rank = useCallback(
    (list: EasyCommandItem[], query: string) => {
      const byId = new Map(list.map((i) => [i.id, i]));
      const local = rankCommands(commands, query).flatMap((c) => byId.get(c.id) ?? []);
      // With words typed, "Ask Dispatch" is always offered (last), carrying the words as the question.
      // Likewise "Add to my work", so anything typed can be jotted down (§282).
      const always = query.trim()
        ? ["action:my-work", "action:dispatch"].flatMap((id) => byId.get(id) ?? []).filter((i) => !local.includes(i))
        : [];
      // Server hits already matched every word; they follow, in the server's order. The offers come
      // after them, or a search for a task put "Add to my work" on the row Enter opens.
      const records = query.trim() ? hits.flatMap((h) => byId.get(h.id) ?? []) : [];
      return [...local, ...records, ...always];
    },
    [commands, hits],
  );

  const typed = normaliseQuery(query);
  const note = !searchRecords || !typed
    ? null
    : search.isFetching || searchQ !== typed
      ? "Searching tasks, requests, meetings and people…"
      : search.isError
        ? "Couldn't search tasks, requests and meetings just now."
        : search.data?.failed.length
          ? `Couldn't search ${search.data.failed.join(", ").toLowerCase()} just now.`
          : null;

  return (
    <EasyCommandMenu
      isOpen={open}
      onClose={close}
      items={items}
      rank={rank}
      placeholder="Search Foundry"
      footerLabel="Foundry"
      onQueryChange={setQuery}
      note={note}
    />
  );
}

/** The header button that opens the menu, so it can be found without knowing the shortcut. */
export function CommandMenuButton({ className }: { className?: string }) {
  const [mac, setMac] = useState(true);
  // Read after mount: the server cannot know the platform, so it renders the Mac label.
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.userAgent)), []);
  return (
    <button
      type="button"
      onClick={openCommandMenu}
      aria-label="Search Foundry"
      title={`Search Foundry (${mac ? "⌘" : "Ctrl+"}K)`}
      className={cn(
        "flex items-center gap-2 rounded-[6px] border border-[var(--border-1)] bg-[var(--surface-0)] px-2.5 py-1.5 text-[13px] text-[var(--text-3)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]",
        className,
      )}
    >
      <MagnifyingGlassIcon aria-hidden className="h-4 w-4" />
      <span className="hidden xl:inline">Search</span>
      <kbd className="hidden rounded-[4px] border border-[var(--border-1)] px-1 font-mono text-[10.5px] text-[var(--text-4)] xl:inline">
        {mac ? "⌘K" : "Ctrl K"}
      </kbd>
    </button>
  );
}
