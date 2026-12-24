"use client";

import { ClipboardDocumentIcon } from "@heroicons/react/20/solid";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { SortHeader } from "@/components/ui/sort-header";
import { useStoredSort } from "@/hooks/use-stored-sort";
import { cookieTableHtml, cookieTableMarkdown, sayKind, sayLifetime, sayOwner, sayParty, sayPurpose, sayWhen } from "@/lib/pulse-cookie-table";
import { cn } from "@/lib/format";
import { sortRows, type SortValue } from "@/lib/table-sort";
import type { CookieInventory, StoredItem } from "@/types/pulse-privacy";

/** What the site stores on a visitor's device, ready to paste into its cookie policy. Names only, never values. */

const KEYS = ["name", "owner", "life", "when", "policy"] as const;
type Key = (typeof KEYS)[number];
const FIRST = 8;

const valueOf: Record<Key, (i: StoredItem) => SortValue> = {
  name: (i) => i.name.toLowerCase(),
  owner: (i) => sayOwner(i).toLowerCase(),
  life: (i) => i.lifetimeSeconds ?? (i.kind === "local-storage" ? Number.MAX_SAFE_INTEGER : -1),
  when: (i) => sayWhen(i),
  policy: (i) => (i.inPolicy === null ? 2 : i.inPolicy ? 1 : 0),
};

function Copy({ text, label }: { text: () => string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try { await navigator.clipboard.writeText(text()); setState("copied"); } catch { setState("failed"); }
    setTimeout(() => setState("idle"), 2000);
  }
  return (
    <Button size="sm" variant="secondary" onClick={() => void copy()} leadingIcon={<ClipboardDocumentIcon className="h-4 w-4" />}>
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : label}</span>
    </Button>
  );
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the site's policy leaves out, or that there was none to compare with. */
function PolicyLine({ inventory }: { inventory: CookieInventory }) {
  const { items, policyUrl } = inventory;
  if (!policyUrl) return <p>Pulse did not find a cookie policy it could read, so it can&apos;t say which of these are missing from it.</p>;
  const missing = items.filter((i) => i.inPolicy === false);
  const link = <a href={policyUrl} target="_blank" rel="noreferrer nofollow" className="text-[var(--brand-600)] hover:underline [overflow-wrap:anywhere]">{new URL(policyUrl).pathname}</a>;
  if (missing.length === 0) return <p>The site&apos;s own policy ({link}) names {items.some((i) => i.inPolicy === null) ? "all the ones Pulse could look for" : "all of them"}.</p>;
  if (missing.length === items.length) return <p>The site&apos;s own policy ({link}) names none of them. If the list is kept somewhere else, such as a cookie settings box, compare it with that.</p>;
  return <p>The site&apos;s own policy ({link}) leaves out {missing.length} of them: <span className="font-mono text-xs text-[var(--text-1)] [overflow-wrap:anywhere]">{missing.slice(0, 12).map((i) => i.name).join(", ")}</span>{missing.length > 12 ? ` and ${missing.length - 12} more` : ""}.</p>;
}

export function CookiesCard({ inventory, num }: { inventory: CookieInventory; num: string }) {
  const { sort, sortBy } = useStoredSort<Key>("foundry.pulse.cookies.sort", KEYS);
  const [all, setAll] = useState(false);
  const rows = useMemo(() => (sort ? sortRows(inventory.items, valueOf[sort.key], sort.dir) : inventory.items), [inventory.items, sort]);
  const cookies = inventory.items.filter((i) => i.kind === "cookie").length;
  const stored = inventory.items.length - cookies;
  const compared = inventory.policyUrl !== null;
  return (
    <div className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // COOKIES`}</span>
        <span className="widget-header-right">{count(inventory.pagesRead, "page")} read</span>
      </div>
      <div className="widget-body space-y-4">
        {inventory.items.length === 0 ? (
          <p className="text-sm text-[var(--text-2)]">Nothing was stored on the visitor&apos;s device on {inventory.pagesRead === 1 ? "the page" : "the pages"} Pulse read.{inventory.acceptSeen ? " Pulse did not accept cookies, so any that wait for that are not known." : ""}</p>
        ) : (
          <>
            <div className="max-w-[46rem] space-y-1.5 text-sm leading-6 text-[var(--text-2)]">
              <p className="text-base font-semibold text-[var(--text-1)]">The site stored {[cookies > 0 ? count(cookies, "cookie") : null, stored > 0 ? count(stored, "item") + " in local storage" : null].filter(Boolean).join(" and ")} on a visitor&apos;s device.</p>
              <PolicyLine inventory={inventory} />
              <p>Pulse {inventory.rejectPressed ? "pressed Reject and " : ""}never accepted cookies, so any that are only set after accepting, or after signing in, are not here. Add those before you publish the list.</p>
              {inventory.notes.map((n) => <p key={n}>{n}</p>)}
            </div>
            <div className="flex flex-wrap gap-2">
              <Copy label="Copy as Markdown" text={() => cookieTableMarkdown(inventory)} />
              <Copy label="Copy as HTML" text={() => cookieTableHtml(inventory)} />
            </div>
            <div className="app-table-shell overflow-x-auto">
              <table className="app-table app-table--dense min-w-[860px] text-sm">
                <thead>
                  <tr>
                    <SortHeader label="Name" k="name" sort={sort} onSort={sortBy} className="w-[24%]" />
                    <SortHeader label="Set by" k="owner" sort={sort} onSort={sortBy} />
                    <SortHeader label="Lasts" k="life" sort={sort} onSort={sortBy} />
                    <SortHeader label="Set" k="when" sort={sort} onSort={sortBy} />
                    <th className="text-left">What it is for</th>
                    {compared && <SortHeader label="In policy" k="policy" sort={sort} onSort={sortBy} />}
                  </tr>
                </thead>
                <tbody>
                  {(all ? rows : rows.slice(0, FIRST)).map((i) => (
                    <tr key={`${i.kind}${i.name}${i.domain}`}>
                      <td><span className="font-mono text-xs text-[var(--text-1)] [overflow-wrap:anywhere]">{i.name}</span>{i.kind === "local-storage" && <span className="block text-xs text-[var(--text-3)]">{sayKind(i)}</span>}</td>
                      <td title={i.setBy ?? undefined}><span className="text-[var(--text-1)]">{sayOwner(i)}</span><span className="block whitespace-nowrap text-xs text-[var(--text-3)]">{sayParty(i)}</span></td>
                      <td className="whitespace-nowrap">{sayLifetime(i)}</td>
                      <td className="whitespace-nowrap">{sayWhen(i)}</td>
                      <td className={cn(!i.purpose && "text-[var(--text-3)]")}>{i.source ? <a href={i.source} target="_blank" rel="noreferrer" className="hover:underline" title="Where this is published">{sayPurpose(i)}</a> : sayPurpose(i)}</td>
                      {compared && <td className={i.inPolicy === false ? "font-semibold text-[var(--warning-text)]" : undefined}>{i.inPolicy === null ? "Couldn't tell" : i.inPolicy ? "Yes" : "Missing"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > FIRST && <Button variant="secondary" size="sm" onClick={() => setAll((x) => !x)}>{all ? "Show fewer" : `Show all ${rows.length}`}</Button>}
          </>
        )}
      </div>
    </div>
  );
}
