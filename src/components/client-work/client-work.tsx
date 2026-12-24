"use client";

/**
 * Client work (/app/portal/client-work, CLAUDE.md §482): the open tasks that need a look on every
 * client, whichever tool they're planned in. The five figures are the filter; below them the
 * tasks, then each client's totals and whether its own tools are still connected.
 */

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { ProviderMark } from "@/components/integrations/provider-mark";
import { Avatar } from "@/components/ui/avatar";
import { SkeletonRows } from "@/components/ui/motion/skeleton";
import { Pager } from "@/components/ui/pager";
import { useClientWork } from "@/hooks/use-client-work";
import { cn } from "@/lib/format";
import { providerInfo, type IntegrationProviderId } from "@/lib/integrations/providers";
import { WORK_GROUPS, WORK_GROUP_LABEL, workWhy, type WorkGroup } from "@/lib/tasks/client-work";
import { TASK_STATUS_LABELS } from "@/types/tasks";
import type { ClientWorkClient, ClientWorkItem, ClientWorkResponse } from "@/types/client-work";

const PAGE = 20;
const CLIENTS_PAGE = 10;
const MONO = { fontFamily: "var(--font-mono)" };

const TONE: Record<WorkGroup, string> = {
  replied: "text-[var(--info-500)]",
  late: "text-[var(--danger-500)]",
  waiting: "text-[var(--warning-text)]",
  stuck: "text-[var(--warning-text)]",
  soon: "text-[var(--text-3)]",
};

interface Filter {
  group: WorkGroup | "";
  client: string;
  person: string;
  tool: IntegrationProviderId | "FOUNDRY" | "";
}

/** Everything but the group, so the figures answer for what's chosen beside them. */
export function filterWork(items: ClientWorkItem[], f: Omit<Filter, "group">): ClientWorkItem[] {
  return items.filter(
    (i) =>
      (!f.client || i.clientId === f.client) &&
      (!f.person || (f.person === "nobody" ? i.people.length === 0 : i.people.some((p) => p.id === f.person))) &&
      (!f.tool || (f.tool === "FOUNDRY" ? !i.tool : i.tool?.provider === f.tool)),
  );
}

export function ClientWork() {
  const { data, isError, refetch } = useClientWork();
  if (!data) {
    return (
      <section className="widget-card">
        <Header n="01" label="Client work" />
        <div className="widget-body">
          {isError ? (
            <p className="text-sm text-[var(--text-2)]">
              Couldn&apos;t load this just now.{" "}
              <button type="button" className="font-medium text-[var(--brand-700)] hover:underline" onClick={() => void refetch()}>
                Try again
              </button>
            </p>
          ) : (
            <SkeletonRows count={6} />
          )}
        </div>
      </section>
    );
  }
  return <Loaded data={data} />;
}

function Header({ n, label, status }: { n: string; label: string; status?: string }) {
  return (
    <div className="widget-header">
      <span className="widget-header__label">
        <span className="widget-header__label--number">{n}</span>
        {` // ${label}`}
      </span>
      {status ? (
        <span className="widget-header__status truncate" style={MONO}>
          {status}
        </span>
      ) : null}
    </div>
  );
}

function Loaded({ data }: { data: ClientWorkResponse }) {
  const params = useSearchParams();
  const [filter, setFilter] = useState<Filter>(() => {
    const g = params?.get("show") as WorkGroup | null;
    const slug = params?.get("client");
    return { group: g && WORK_GROUPS.includes(g) ? g : "", client: data.clients.find((c) => c.slug === slug)?.id ?? "", person: "", tool: "" };
  });
  const [page, setPage] = useState(0);
  const set = (patch: Partial<Filter>) => {
    setFilter((f) => ({ ...f, ...patch }));
    setPage(0);
  };

  const clients = useMemo(() => new Map(data.clients.map((c) => [c.id, c])), [data.clients]);
  const people = useMemo(() => {
    const seen = new Map(data.items.flatMap((i) => i.people.map((p) => [p.id, p.name] as const)));
    return [...seen].sort((a, b) => a[1].localeCompare(b[1]));
  }, [data.items]);
  const tools = useMemo(() => [...new Set(data.items.flatMap((i) => (i.tool ? [i.tool.provider] : [])))], [data.items]);

  const { group, client, person, tool } = filter;
  const chosen = useMemo(() => filterWork(data.items, { client, person, tool }), [data.items, client, person, tool]);
  const counts = useMemo(() => {
    // The whole list is counted on the server, so it's right even when more than fits needs a look.
    const whole = !client && !person && !tool;
    return Object.fromEntries(WORK_GROUPS.map((g) => [g, whole ? data.clients.reduce((k, c) => k + c.counts[g], 0) : chosen.filter((i) => i.group === g).length])) as Record<WorkGroup, number>;
  }, [chosen, client, person, tool, data.clients]);
  const list = group ? chosen.filter((i) => i.group === group) : chosen;
  // The list can shrink under the page as work is done.
  const at = Math.min(page, Math.max(0, Math.ceil(list.length / PAGE) - 1));
  const select = "app-select app-select-chevron w-full min-w-0 pr-9";

  return (
    <div className="space-y-5">
      <section className="widget-card" aria-label="Client work">
        <Header n="01" label="Client work" status={`${data.clients.length} active client${data.clients.length === 1 ? "" : "s"}`} />

        <div role="group" aria-label="Show" className="grid grid-cols-2 gap-px border-b border-[var(--border-1)] bg-[var(--border-1)] sm:grid-cols-5">
          {WORK_GROUPS.map((g, i) => (
            <button
              key={g}
              type="button"
              aria-pressed={group === g}
              onClick={() => set({ group: group === g ? "" : g })}
              className={cn(
                "min-w-0 px-4 py-3 text-left transition",
                // Five on a phone: the last takes the whole row rather than leaving a gap.
                i === WORK_GROUPS.length - 1 && "col-span-2 sm:col-span-1",
                group === g ? "bg-[var(--brand-50)]" : "bg-[var(--surface-0)] hover:bg-[var(--surface-1)]",
              )}
            >
              <span className={cn("block text-[24px] leading-tight tabular-nums", counts[g] ? "text-[var(--text-1)]" : "text-[var(--text-4)]")} style={{ fontFamily: "var(--font-display)" }}>
                {counts[g]}
              </span>
              <span className="widget-data-label mt-0.5 block truncate">{WORK_GROUP_LABEL[g]}</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2 border-b border-[var(--border-1)] px-4 py-3 sm:grid-cols-3">
          <select aria-label="Client" className={cn(select, "col-span-2 sm:col-span-1")} value={client} onChange={(e) => set({ client: e.target.value })}>
            <option value="">Every client</option>
            {data.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select aria-label="Person" className={select} value={person} onChange={(e) => set({ person: e.target.value })}>
            <option value="">Everyone</option>
            <option value="nobody">Nobody assigned</option>
            {people.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select aria-label="Tool" className={select} value={tool} onChange={(e) => set({ tool: e.target.value as Filter["tool"] })}>
            <option value="">Every tool</option>
            <option value="FOUNDRY">Only in Foundry</option>
            {tools.map((t) => (
              <option key={t} value={t}>
                {providerInfo(t).label}
              </option>
            ))}
          </select>
        </div>

        {list.length ? (
          <ul className="divide-y divide-[var(--border-1)]">
            {list.slice(at * PAGE, (at + 1) * PAGE).map((i) => (
              <Row key={i.id} item={i} client={clients.get(i.clientId)!} />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-10 text-center text-sm text-[var(--text-3)]">{group || client || person || tool ? "Nothing here with these filters." : "Nothing late, stuck or waiting."}</p>
        )}
        {list.length > PAGE || data.more ? (
          <div className="border-t border-[var(--border-1)] px-4 py-2">
            <Pager page={at} pageSize={PAGE} total={list.length} onPage={setPage} label="Tasks" />
            {data.more ? <p className="py-1 text-[12px] text-[var(--text-4)]">{data.more} more aren&apos;t listed. Open a client&apos;s board to see them all.</p> : null}
          </div>
        ) : null}
      </section>

      <ByClient clients={data.clients} onPick={(id) => set({ client: id, group: "" })} />
    </div>
  );
}

function Row({ item, client }: { item: ClientWorkItem; client: ClientWorkClient }) {
  return (
    <li>
      <Link href={`/app/portal/${client.slug}/tasks?task=${item.id}`} className="flex items-center gap-3 px-4 py-2.5 transition hover:bg-[var(--surface-1)]" data-work-row>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-[var(--text-1)]">{item.title}</span>
          <span className="mt-0.5 block truncate text-[12px] text-[var(--text-3)]">
            <span className={cn("font-medium", TONE[item.group])}>{workWhy(item)}</span>
            {" · "}
            {client.name}
            {item.tool?.key ? ` · ${item.tool.key}` : ""}
            {item.ask ? ` · “${item.ask}”` : ""}
          </span>
        </span>
        <span className="hidden w-24 shrink-0 text-right text-[12px] text-[var(--text-3)] sm:block">{TASK_STATUS_LABELS[item.status]}</span>
        <span className="flex w-14 shrink-0 justify-end -space-x-1.5">
          {item.people.length ? (
            item.people.slice(0, 2).map((p) => <Avatar key={p.id} src={p.avatarUrl} name={p.name} size={24} className="ring-2 ring-[var(--surface-0)]" />)
          ) : (
            <span className="text-[12px] text-[var(--text-4)]">Nobody</span>
          )}
        </span>
        <span className="hidden w-7 shrink-0 sm:block">{item.tool ? <ProviderMark provider={item.tool.provider} /> : null}</span>
      </Link>
    </li>
  );
}

function ByClient({ clients, onPick }: { clients: ClientWorkClient[]; onPick: (id: string) => void }) {
  const [page, setPage] = useState(0);
  // Most needing us first. What's waiting on the client, or simply coming up, doesn't count.
  const ranked = useMemo(() => {
    const weight = (c: ClientWorkClient) => c.counts.replied + c.counts.late + c.counts.stuck;
    return [...clients].sort((a, b) => weight(b) - weight(a) || a.name.localeCompare(b.name));
  }, [clients]);
  const at = Math.min(page, Math.max(0, Math.ceil(ranked.length / CLIENTS_PAGE) - 1));
  if (!ranked.length) return null;
  return (
    <section className="widget-card" aria-label="By client">
      <Header n="02" label="By client" />
      <div className="overflow-x-auto">
        <table className="app-table app-table--dense min-w-[720px]">
          <thead>
            <tr>
              <th>Client</th>
              <th className="w-[70px]">Open</th>
              {WORK_GROUPS.map((g) => (
                <th key={g} className="w-[90px]">
                  {{ replied: "Replied", late: "Late", waiting: "Waiting", stuck: "Stuck", soon: "This week" }[g]}
                </th>
              ))}
              <th className="w-[200px]">Tools</th>
            </tr>
          </thead>
          <tbody>
            {ranked.slice(at * CLIENTS_PAGE, (at + 1) * CLIENTS_PAGE).map((c) => (
              <tr key={c.id}>
                <td>
                  <button type="button" onClick={() => onPick(c.id)} className="block max-w-[140px] truncate text-left font-medium text-[var(--text-1)] sm:max-w-[260px] hover:text-[var(--brand-700)] hover:underline" title={`Show only ${c.name}`}>
                    {c.name}
                  </button>
                </td>
                <td className="tabular-nums">{c.open}</td>
                {WORK_GROUPS.map((g) => (
                  <td key={g} className={cn("tabular-nums", c.counts[g] ? "text-[var(--text-1)]" : "text-[var(--text-4)]")}>
                    {c.counts[g]}
                  </td>
                ))}
                <td>
                  <Tools client={c} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ranked.length > CLIENTS_PAGE ? (
        <div className="border-t border-[var(--border-1)] px-4 py-2">
          <Pager page={at} pageSize={CLIENTS_PAGE} total={ranked.length} onPage={setPage} label="Clients" />
        </div>
      ) : null}
    </section>
  );
}

function Tools({ client }: { client: ClientWorkClient }) {
  if (!client.tools.length) return <span className="text-[var(--text-4)]">Foundry only</span>;
  const problem = client.tools.find((t) => t.problem);
  const reviews = client.tools.reduce((n, t) => n + t.reviews, 0);
  return (
    <span className="flex items-center gap-1.5">
      {client.tools.slice(0, 3).map((t, i) => (
        <ProviderMark key={i} provider={t.provider} />
      ))}
      {problem || reviews ? (
        <Link href={`/app/portal/${client.slug}`} className={cn("truncate text-[12px] hover:underline", problem ? "text-[var(--danger-500)]" : "text-[var(--brand-700)]")}>
          {problem?.problem ?? `${reviews} to review`}
        </Link>
      ) : null}
    </span>
  );
}
