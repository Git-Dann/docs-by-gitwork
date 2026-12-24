"use client";

import Link from "next/link";
import { BuildingOffice2Icon } from "@heroicons/react/24/solid";
import { NewTaskButton } from "@/components/tasks/new-task-button";
import { useClientList } from "@/hooks/use-proposals";
import { LoadFailed } from "@/components/dashboard/tile-parts";
import type { ClientListItem } from "@/types/client";
import { SkeletonRows } from "@/components/ui/motion/skeleton";
import { Avatar } from "@/components/ui/avatar";
import { TileHeader } from "@/components/dashboard/tile-header";

/**
 * `NN // CLIENTS`: every client the viewer can open, active first, with a small mono stat line
 * and the people on it. Scrolls inside the tile. A client's delivery health is on its own page:
 * the "need a look" count and dots came off here as they did off Portal (§396, §486).
 */
export default function ClientsWidget({ index }: { index: number }) {
  const { data, isLoading, isFetching, refetch } = useClientList();

  if (isLoading) {
    return (
      <div className="flex h-full flex-col">
        <TileHeader index={index} label="CLIENTS" href="/app/portal" />
        <SkeletonRows count={6} avatar className="p-4" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex h-full flex-col">
        <TileHeader index={index} label="CLIENTS" href="/app/portal" />
        <LoadFailed what="your clients" onRetry={() => void refetch()} retrying={isFetching} />
      </div>
    );
  }

  const clients = data.clients ?? [];
  // Active first, then most-recently-updated within each bucket.
  const sorted = [...clients].sort((a, b) => {
    if (a.status !== b.status) return a.status === "ACTIVE" ? -1 : 1;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
  const active = sorted.filter((c) => c.status === "ACTIVE").length;

  return (
    <div className="flex h-full flex-col">
      <TileHeader
        index={index}
        label="CLIENTS"
        href="/app/portal"
        status={active > 0 ? `${active} ACTIVE` : null}
      />
      {sorted.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 p-4 text-center">
          <BuildingOffice2Icon className="h-6 w-6 text-[var(--text-4)]" />
          <p className="text-xs text-[var(--text-3)]">No clients yet</p>
          <Link href="/app/portal" className="text-xs font-medium text-[var(--brand-700)] hover:underline">
            Add a client →
          </Link>
        </div>
      ) : (
        // Columns by the tile's own width, not the window's (§282): full-width on HQ's Clients
        // tab it's two or three across, so a row isn't a name at one end and avatars at the other.
        <div className="@container min-h-0 flex-1 overflow-y-auto p-3">
          <ul className="grid grid-cols-1 gap-1.5 @2xl:grid-cols-2 @5xl:grid-cols-3 [&>li>*]:h-full">
            {sorted.map((c) => (
              <li key={c.id}>
                <ClientRow client={c} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ClientRow({ client }: { client: ClientListItem }) {
  const stats: string[] = [];
  if (client.devCount > 0) stats.push(`${client.devCount} dev${client.devCount === 1 ? "" : "s"}`);
  if (client.proposalCount > 0) {
    stats.push(`${client.proposalCount} doc${client.proposalCount === 1 ? "" : "s"}`);
  }
  if (client.retainerDays != null && client.retainerDays > 0) {
    const used = client.retainerDaysUsed ?? 0;
    stats.push(`${used}/${client.retainerDays}d retainer`);
  } else if (client.workingDays != null) {
    stats.push(`${client.workingDays}d`);
  }

  return (
    <div className="group flex items-center gap-3 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2.5 py-2 transition-colors hover:bg-[var(--surface-1)]">
      <Link href={`/app/portal/${client.slug}`} className="flex min-w-0 flex-1 items-center gap-3">
        {client.logoUrl ? (
          // Logos come from arbitrary client domains — keep raw <img> to avoid
          // configuring next/image remote patterns for every new client.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={client.logoUrl}
            alt=""
            width={28}
            height={28}
            loading="lazy"
            decoding="async"
            className="h-7 w-7 shrink-0 rounded-[6px] object-cover"
          />
        ) : (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-[var(--surface-1)] text-[10px] font-semibold text-[var(--text-3)]">
            {initials(client.name)}
          </span>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-sm font-medium text-[var(--text-1)]" title={client.name}>{client.name}</p>
            {client.status === "PENDING_REVIEW" ? (
              <span className="shrink-0 rounded-[4px] bg-amber-50 px-1.5 py-0.5 text-[9px] font-medium text-amber-700">
                Pending
              </span>
            ) : null}
          </div>
          {stats.length > 0 ? (
            <p
              className="truncate text-[10px] uppercase tracking-[0.08em] text-[var(--text-4)]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              {stats.join(" · ")}
            </p>
          ) : null}
        </div>
      </Link>
      {(client.people ?? []).length > 0 ? (
        <span className="flex shrink-0 -space-x-1.5" aria-hidden>
          {(client.people ?? []).slice(0, 3).map((p) => (
            <Avatar key={p.id} src={p.avatarUrl} name={p.name} size={20} className="ring-2 ring-[var(--surface-0)]" />
          ))}
        </span>
      ) : null}
      <NewTaskButton
        clientId={client.id}
        clientName={client.name}
        // Shown on hover, except where there is no hover.
        className="opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
      />
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
