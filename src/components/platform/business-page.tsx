"use client";

/**
 * A business's own page in Platform: /app/platform/businesses/[id] (CLAUDE.md §420).
 *
 * Six tabs, kept in ?tab= so a link opens the right one:
 *   Overview  owner, plan, seats, counts, AI spend this month, last active, integrations,
 *             open help requests, support access and deletion state
 *   Edit      name, address, seat limit, custom hostname, owner, modules, AI keys, sign-in, billing
 *   Notes     platform admins' notes, never shown to the business
 *   Help      its help requests, each opening in Platform → Help requests
 *   Data      suspension, export, deletion with 30 days' grace, and the immediate delete
 *   Activity  platform changes, support visits and help requests, newest first
 *
 * "Open as support" opens the business read-only, only while it has given support access.
 * Gitwork's own workspace shows here like any business, but only its modules and AI keys can be
 * changed, behind the same confirm as before; nothing new applies to it.
 */

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Pager } from "@/components/ui/pager";
import { segmentedTabClass, segmentedTabsClass } from "@/components/ui/segmented-tabs";
import { cn, formatRelative } from "@/lib/format";
import type { PlatformWorkspace } from "@/lib/platform-types";
import type { BusinessOverview } from "@/lib/business-types";
import { NOTE_MAX, deletionDateLabel } from "@/lib/business-rules";
import { supportEndsLabel } from "@/lib/support-access";
import { usePlatformAudit, useUpdatePlatformWorkspace } from "@/hooks/use-platform";
import { useAccount } from "@/hooks/use-account";
import {
  useBusinessNoteActions,
  useBusinessNotes,
  useBusinessOverview,
  usePlatformHelpRequests,
  useStartSupportView,
  useTransferOwnership,
  useUpdateBusinessDetails,
} from "@/hooks/use-business";
import {
  ActivityList,
  AiBadge,
  AiKeysField,
  Badge,
  Fact,
  ModulesBadge,
  ModulesPicker,
  Panel,
  billingLabel,
  draftOf,
  draftProblem,
  formatDay,
  sameDraft,
  type Draft,
} from "@/components/platform/platform-console";
import { SignInDomains } from "@/components/platform/sign-in-domains";
import { BusinessBillingTab } from "@/components/platform/payments/business-billing-tab";
import { BusinessSuspension } from "@/components/platform/business-suspension";
import { BusinessData } from "@/components/platform/business-data";
import { ScheduledDeletion } from "@/components/platform/scheduled-deletion";

type Tab = "overview" | "edit" | "notes" | "help" | "data" | "activity";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "edit", label: "Edit" },
  { id: "notes", label: "Notes" },
  { id: "help", label: "Help" },
  { id: "data", label: "Data" },
  { id: "activity", label: "Activity" },
];

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

function Notice({ tone, children }: { tone: "ok" | "error"; children: React.ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={cn("text-[13px]", tone === "error" ? "text-[var(--danger-500)]" : "text-[var(--text-3)]")}>
      {children}
    </p>
  );
}

const usd = (n: number) => n.toLocaleString("en-GB", { style: "currency", currency: "USD" });

export function BusinessPage({ id }: { id: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const tabParam = params.get("tab") as Tab | null;
  const tab: Tab = TABS.some((t) => t.id === tabParam) ? (tabParam as Tab) : "overview";
  const setTab = (next: Tab) => router.replace(`?tab=${next}`, { scroll: false });
  const overview = useBusinessOverview(id);
  const data = overview.data;

  if (overview.isPending) return <p className="text-sm text-[var(--text-3)]">Loading…</p>;
  if (!data) {
    return (
      <div className="space-y-3">
        <BackLink />
        <p role="alert" className="text-sm text-[var(--danger-500)]">{overview.error ? errorText(overview.error) : "This business could not be found."}</p>
      </div>
    );
  }
  const w = data.workspace;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <BackLink />
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-[var(--text-1)]">
            <span className="min-w-0 break-words">{w.name}</span>
            {w.isHome ? <Badge tone="blue">Gitwork</Badge> : null}
            {w.isDemo ? <Badge tone="neutral">Demo</Badge> : null}
            {w.deletionScheduledFor ? (
              <Badge tone="amber">Deleting {formatDay(w.deletionScheduledFor)}</Badge>
            ) : w.suspendedAt ? (
              <Badge tone="amber">Suspended</Badge>
            ) : null}
          </h2>
          <p className="font-mono text-[11px] text-[var(--text-4)]">{w.slug}</p>
        </div>
        <SupportViewButton data={data} />
      </div>

      <nav aria-label="Business sections" className={segmentedTabsClass}>
        {TABS.map((t) => (
          <button key={t.id} type="button" aria-current={tab === t.id ? "page" : undefined} className={segmentedTabClass(tab === t.id)} onClick={() => setTab(t.id)}>
            {t.label}
            {t.id === "help" && data.openHelpRequests ? <span className="ml-1.5 font-mono text-[11px] text-[var(--text-3)]">{data.openHelpRequests}</span> : null}
          </button>
        ))}
      </nav>

      {tab === "overview" ? (
        <OverviewTab data={data} />
      ) : tab === "edit" ? (
        <EditTab data={data} />
      ) : tab === "notes" ? (
        <NotesTab id={w.id} />
      ) : tab === "help" ? (
        <HelpTab id={w.id} />
      ) : tab === "data" ? (
        <DataTab workspace={w} onDeleted={() => router.push("/app/platform")} />
      ) : (
        <ActivityTab id={w.id} />
      )}
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/app/platform" className="font-mono text-[11px] uppercase tracking-[0.6px] text-[var(--text-3)] hover:text-[var(--text-1)]">
      ← All businesses
    </Link>
  );
}

function SupportViewButton({ data }: { data: BusinessOverview }) {
  const w = data.workspace;
  const start = useStartSupportView(w.id);
  if (w.isHome) return null;
  const grant = data.supportGrant;
  const blocked = !grant ? "No support access given" : w.suspendedAt ? "Suspended" : null;
  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={Boolean(blocked)}
        loading={start.isPending}
        onClick={() => start.mutate(undefined, { onSuccess: (r) => window.location.assign(r.redirect) })}
      >
        Open as support
      </Button>
      <span className="text-[12px] text-[var(--text-4)]">
        {blocked ?? `Access until ${supportEndsLabel(grant!.expiresAt)}`}
      </span>
      {start.isError ? <Notice tone="error">{errorText(start.error)}</Notice> : null}
    </div>
  );
}

// ─── Overview ────────────────────────────────────────────────────────────────

function OverviewTab({ data }: { data: BusinessOverview }) {
  const w = data.workspace;
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel number="01" title="Business">
        <dl className="grid gap-4 sm:grid-cols-2">
          <Fact label="Owner">
            {data.owner ? (
              <span className="block min-w-0">
                <span className="block truncate">{data.owner.name ?? data.owner.email}</span>
                <span className="block truncate font-mono text-[11px] text-[var(--text-4)]">{data.owner.email}</span>
              </span>
            ) : (
              "No Super Admin"
            )}
          </Fact>
          <Fact label="Created">{formatDay(w.createdAt)}</Fact>
          <Fact label="Last active">{data.lastActiveAt ? formatRelative(data.lastActiveAt) : "Not yet"}</Fact>
          <Fact label="Seats">
            {data.seats.used}
            {data.seats.limit ? ` of ${data.seats.limit}` : ""}
          </Fact>
          <Fact label="Members">{data.counts.members}</Fact>
          <Fact label="Clients">{data.counts.clients}</Fact>
          <Fact label="Documents">{data.counts.documents}</Fact>
          <Fact label="AI spend this month">{usd(data.aiSpendThisMonthUsd)}</Fact>
        </dl>
      </Panel>

      <Panel number="02" title="Plan and access">
        <dl className="grid gap-4 sm:grid-cols-2">
          {w.billing ? (
            <Fact label="Billing">
              <span className="flex flex-wrap items-center gap-1.5">
                <Badge tone={w.billing.access === "read_only" ? "amber" : w.billing.status === "COMPLIMENTARY" ? "neutral" : "green"}>
                  {billingLabel(w.billing.status)}
                  {w.billing.access === "read_only" ? " · read-only" : ""}
                </Badge>
                {w.billing.planName ? <span className="text-[13px] text-[var(--text-3)]">{w.billing.planName}</span> : null}
              </span>
            </Fact>
          ) : null}
          <Fact label="Modules"><ModulesBadge w={w} /></Fact>
          <Fact label="AI keys"><AiBadge w={w} /></Fact>
          <Fact label="Open help requests">{data.openHelpRequests}</Fact>
          <Fact label="Support access">
            {w.isHome ? "Never for Gitwork" : data.supportGrant ? `Until ${supportEndsLabel(data.supportGrant.expiresAt)}` : "Not given"}
          </Fact>
          <Fact label="Deletion">
            {w.deletionScheduledFor ? `Scheduled for ${deletionDateLabel(w.deletionScheduledFor)}` : "Not scheduled"}
          </Fact>
        </dl>
      </Panel>

      {w.integrations ? (
        <Panel number="03" title="Integrations">
          <dl className="grid gap-4 sm:grid-cols-2">
            <Fact label="Slack">{w.integrations.slack}</Fact>
            <Fact label="Google">{w.integrations.google}</Fact>
            <Fact label="GitHub">{w.integrations.github}</Fact>
            <Fact label="Email">{w.integrations.email}</Fact>
            <Fact label="AI">{w.integrations.ai}</Fact>
          </dl>
        </Panel>
      ) : null}
    </div>
  );
}

// ─── Edit ────────────────────────────────────────────────────────────────────

function EditTab({ data }: { data: BusinessOverview }) {
  const w = data.workspace;
  return (
    <div className="space-y-5">
      {w.isHome ? (
        <p className="rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2 text-[13px] text-[var(--text-3)]">
          Gitwork&rsquo;s own workspace keeps its name, address and owner. Change its branding and people in its own Settings.
        </p>
      ) : (
        <>
          <Panel number="01" title="Details">
            <DetailsForm key={w.updatedAt} data={data} />
          </Panel>
          <Panel number="02" title="Owner">
            <OwnerForm data={data} />
          </Panel>
        </>
      )}
      <Panel number={w.isHome ? "01" : "03"} title="Modules and AI keys">
        <ModulesAndAi key={w.updatedAt} workspace={w} />
      </Panel>
      {!w.isHome ? (
        <>
          <Panel number="04" title="Sign-in">
            <SignInDomains workspace={w} />
          </Panel>
          <Panel number="05" title="Billing">
            <BusinessBillingTab workspaceId={w.id} />
          </Panel>
        </>
      ) : null}
    </div>
  );
}

function DetailsForm({ data }: { data: BusinessOverview }) {
  const w = data.workspace;
  const update = useUpdateBusinessDetails(w.id);
  const [name, setName] = useState(w.name);
  const [slug, setSlug] = useState(w.slug);
  const [seats, setSeats] = useState(w.billing?.billingSeats ? String(w.billing.billingSeats) : "");
  const [host, setHost] = useState(data.customHostname ?? "");
  const [saved, setSaved] = useState(false);
  const seatsValue = seats.trim() === "" ? null : Number(seats);
  const changed =
    name.trim() !== w.name ||
    slug.trim() !== w.slug ||
    seatsValue !== (w.billing?.billingSeats ?? null) ||
    (host.trim().toLowerCase() || null) !== (data.customHostname ?? null);
  const slugChanged = slug.trim() !== w.slug;

  const save = () => {
    setSaved(false);
    update.mutate(
      {
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        billingSeats: seatsValue,
        customHostname: host.trim() || null,
        expectedUpdatedAt: w.updatedAt,
      },
      { onSuccess: () => setSaved(true) },
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="widget-data-label mb-1.5 block">Name</span>
          <input className="app-input w-full" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span className="widget-data-label mb-1.5 block">Address</span>
          <input
            className="app-input w-full font-mono"
            value={slug}
            maxLength={40}
            disabled={w.isDemo}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setSlug(e.target.value)}
          />
        </label>
        <label className="block">
          <span className="widget-data-label mb-1.5 block">Seat limit</span>
          <input
            className="app-input w-full"
            inputMode="numeric"
            placeholder="No limit"
            value={seats}
            onChange={(e) => setSeats(e.target.value.replace(/[^0-9]/g, ""))}
          />
        </label>
        <label className="block">
          <span className="widget-data-label mb-1.5 block">Custom hostname</span>
          <input
            className="app-input w-full font-mono"
            placeholder="docs.example.com"
            value={host}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setHost(e.target.value)}
          />
          {data.customHostname ? (
            <span className="mt-1 block text-[12px] text-[var(--text-4)]">
              {data.customHostnameVerified ? "Verified." : "Not verified yet. The business verifies it in Settings."}
            </span>
          ) : null}
        </label>
      </div>
      {slugChanged ? (
        <p className="rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] leading-snug text-amber-800">
          Changing the address changes links that include it. Anyone with an old link will need the new one.
        </p>
      ) : null}
      {update.isError ? <Notice tone="error">{errorText(update.error)}</Notice> : saved ? <Notice tone="ok">Saved.</Notice> : null}
      <div className="flex justify-end">
        <Button type="button" variant="primary" size="sm" disabled={!changed} loading={update.isPending} onClick={save}>
          Save details
        </Button>
      </div>
    </div>
  );
}

function OwnerForm({ data }: { data: BusinessOverview }) {
  const transfer = useTransferOwnership(data.workspace.id);
  const [chosen, setChosen] = useState("");
  const [confirming, setConfirming] = useState(false);
  const candidates = data.members.filter((m) => m.userId !== data.owner?.userId);
  const next = candidates.find((m) => m.userId === chosen);

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-[var(--text-3)]">
        {data.owner ? (
          <>
            <span className="font-medium text-[var(--text-1)]">{data.owner.name ?? data.owner.email}</span> owns this business
            {data.owner.named ? "." : ", as its first Super Admin."}
          </>
        ) : (
          "This business has no Super Admin."
        )}{" "}
        A new owner becomes a Super Admin, and the previous owner stays on as an Admin.
      </p>
      {candidates.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <select required className="app-select w-full sm:w-auto sm:min-w-[260px]" aria-label="New owner" value={chosen} onChange={(e) => setChosen(e.target.value)}>
            <option value="">Choose a member…</option>
            {candidates.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name ?? m.email} ({m.email})
              </option>
            ))}
          </select>
          <Button type="button" variant="secondary" size="sm" disabled={!next} onClick={() => setConfirming(true)}>
            Make owner
          </Button>
        </div>
      ) : (
        <p className="text-[13px] text-[var(--text-3)]">Nobody else is an active member yet.</p>
      )}
      {transfer.isSuccess ? <Notice tone="ok">Owner changed.</Notice> : null}
      <Modal open={confirming && Boolean(next)} onClose={() => setConfirming(false)} title="Change owner" panelClassName="w-full max-w-md">
        <div className="space-y-4 p-5">
          <p className="text-sm text-[var(--text-1)]">
            Make <span className="font-semibold">{next?.name ?? next?.email}</span> the owner of {data.workspace.name}?
          </p>
          {transfer.isError ? <Notice tone="error">{errorText(transfer.error)}</Notice> : null}
          <div className="flex justify-end gap-2 border-t border-[var(--border-2)] pt-3">
            <Button type="button" variant="tertiary" onClick={() => setConfirming(false)} disabled={transfer.isPending}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={transfer.isPending}
              onClick={() =>
                next &&
                transfer.mutate(next.userId, {
                  onSuccess: () => {
                    setConfirming(false);
                    setChosen("");
                  },
                })
              }
            >
              Make owner
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/** The modules and AI keys draft, as the console's popup had it: Save / Discard, confirm for Gitwork. */
function ModulesAndAi({ workspace }: { workspace: PlatformWorkspace }) {
  const update = useUpdatePlatformWorkspace();
  const base = draftOf(workspace);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmHome, setConfirmHome] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const current = draft ?? base;
  const dirty = !sameDraft(current, base);
  const problem = draftProblem(current);
  const needsConfirm = workspace.isHome && dirty;
  const edit = (fn: (d: Draft) => Draft) => {
    setNotice(null);
    setDraft(fn(current));
  };
  const save = () => {
    if (problem) return;
    update.mutate(
      {
        id: workspace.id,
        update: { ...current, confirmHome: workspace.isHome ? confirmHome : undefined, expectedUpdatedAt: workspace.updatedAt },
      },
      {
        onSuccess: () => {
          setDraft(null);
          setConfirmHome(false);
          setNotice({ tone: "ok", text: "Saved. Open sessions pick it up within five minutes." });
        },
        onError: (e) => setNotice({ tone: "error", text: errorText(e) }),
      },
    );
  };

  return (
    <div className="space-y-5">
      <ModulesPicker current={current} edit={edit} />
      <AiKeysField current={current} edit={edit} />
      <div className="space-y-2 border-t border-[var(--border-2)] pt-3">
        {needsConfirm ? (
          <label className="flex gap-3 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
            <input type="checkbox" className="app-checkbox mt-0.5 shrink-0" checked={confirmHome} onChange={(e) => setConfirmHome(e.target.checked)} />
            <span className="text-[13px] leading-snug">
              This is Gitwork&rsquo;s own workspace, used by the whole team. I understand this changes what everyone at Gitwork can open.
            </span>
          </label>
        ) : null}
        {dirty && problem ? <Notice tone="error">{problem}</Notice> : notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {dirty ? <span className="mr-auto text-[12px] text-[var(--text-3)]">Unsaved changes</span> : null}
          <Button type="button" variant="secondary" size="sm" disabled={!dirty || update.isPending} onClick={() => setDraft(null)}>
            Discard
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={!dirty || Boolean(problem) || (needsConfirm && !confirmHome)}
            loading={update.isPending}
            onClick={save}
          >
            Save changes
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── Notes ───────────────────────────────────────────────────────────────────

function NotesTab({ id }: { id: string }) {
  const notes = useBusinessNotes(id);
  const actions = useBusinessNoteActions(id);
  const [body, setBody] = useState("");
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  return (
    <Panel number="01" title="Notes" status="Only platform admins see these">
      <div className="space-y-4">
        <div className="space-y-2">
          <textarea
            className="app-input min-h-[88px] w-full py-2"
            placeholder="Add a note about this business…"
            aria-label="New note"
            maxLength={NOTE_MAX}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          {actions.add.isError ? <Notice tone="error">{errorText(actions.add.error)}</Notice> : null}
          <div className="flex justify-end">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!body.trim()}
              loading={actions.add.isPending}
              onClick={() => actions.add.mutate(body.trim(), { onSuccess: () => setBody("") })}
            >
              Add note
            </Button>
          </div>
        </div>

        {notes.isPending ? (
          <p className="text-sm text-[var(--text-3)]">Loading…</p>
        ) : notes.isError ? (
          <Notice tone="error">Could not load notes.</Notice>
        ) : !notes.data?.length ? (
          <p className="text-sm text-[var(--text-3)]">No notes yet.</p>
        ) : (
          <ul className="divide-y divide-[var(--border-2)]">
            {notes.data.map((n) => (
              <li key={n.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="text-[13px] text-[var(--text-3)]">
                    <span className="font-medium text-[var(--text-1)]">{n.authorName}</span> · {formatRelative(n.createdAt)}
                    {n.updatedAt !== n.createdAt ? " · edited" : ""}
                  </p>
                  {n.pinned ? <Badge tone="blue">Pinned</Badge> : null}
                </div>
                {editing?.id === n.id ? (
                  <div className="space-y-2">
                    <textarea
                      className="app-input min-h-[88px] w-full py-2"
                      aria-label="Edit note"
                      maxLength={NOTE_MAX}
                      value={editing.body}
                      onChange={(e) => setEditing({ id: n.id, body: e.target.value })}
                    />
                    <div className="flex justify-end gap-2">
                      <Button type="button" variant="tertiary" size="sm" onClick={() => setEditing(null)}>
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={!editing.body.trim()}
                        loading={actions.edit.isPending}
                        onClick={() => actions.edit.mutate({ noteId: n.id, body: editing.body.trim() }, { onSuccess: () => setEditing(null) })}
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap break-words text-sm text-[var(--text-1)]">{n.body}</p>
                )}
                <div className="flex flex-wrap gap-1">
                  <Button type="button" variant="tertiary" size="sm" onClick={() => actions.edit.mutate({ noteId: n.id, pinned: !n.pinned })}>
                    {n.pinned ? "Unpin" : "Pin"}
                  </Button>
                  <NoteOwnerActions noteAuthorId={n.authorId} onEdit={() => setEditing({ id: n.id, body: n.body })} onDelete={() => setRemoving(n.id)} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {actions.edit.isError ? <Notice tone="error">{errorText(actions.edit.error)}</Notice> : null}
      </div>
      <Modal open={Boolean(removing)} onClose={() => setRemoving(null)} title="Delete note" panelClassName="w-full max-w-md">
        <div className="space-y-4 p-5">
          <p className="text-sm text-[var(--text-1)]">Delete this note? It can&rsquo;t be brought back.</p>
          {actions.remove.isError ? <Notice tone="error">{errorText(actions.remove.error)}</Notice> : null}
          <div className="flex justify-end gap-2 border-t border-[var(--border-2)] pt-3">
            <Button type="button" variant="tertiary" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={actions.remove.isPending}
              onClick={() => removing && actions.remove.mutate(removing, { onSuccess: () => setRemoving(null) })}
            >
              Delete note
            </Button>
          </div>
        </div>
      </Modal>
    </Panel>
  );
}

/**
 * Edit and Delete for a note's own author. The server refuses anyone else; this only hides the
 * buttons, using the signed-in person's id from the account endpoint.
 */
function NoteOwnerActions({ noteAuthorId, onEdit, onDelete }: { noteAuthorId: string | null; onEdit: () => void; onDelete: () => void }) {
  const me = useMyUserId();
  if (!me || me !== noteAuthorId) return null;
  return (
    <>
      <Button type="button" variant="tertiary" size="sm" onClick={onEdit}>
        Edit
      </Button>
      <Button type="button" variant="tertiary" size="sm" onClick={onDelete}>
        Delete
      </Button>
    </>
  );
}

function useMyUserId(): string | null {
  const account = useAccount();
  return account.data?.id ?? null;
}

// ─── Help ────────────────────────────────────────────────────────────────────

const STATUS_LABELS = { OPEN: "Open", WAITING: "Waiting on them", DONE: "Done" } as const;

function HelpTab({ id }: { id: string }) {
  const list = usePlatformHelpRequests(null, id);
  return (
    <Panel number="01" title="Help requests" status={list.data ? `${list.data.length}` : undefined}>
      {list.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : list.isError ? (
        <Notice tone="error">Could not load help requests.</Notice>
      ) : !list.data?.length ? (
        <p className="text-sm text-[var(--text-3)]">This business hasn&rsquo;t asked for help.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-2)]">
          {list.data.map((r) => (
            <li key={r.id}>
              <Link href={`/app/platform/support?request=${encodeURIComponent(r.id)}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2.5 hover:text-[var(--brand-600)]">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-[var(--text-1)]">{r.subject}</span>
                  <span className="block text-[12px] text-[var(--text-3)]">
                    {r.requesterName} · {formatRelative(r.updatedAt)}
                  </span>
                </span>
                <Badge tone={r.status === "OPEN" ? "amber" : r.status === "WAITING" ? "blue" : "neutral"}>{STATUS_LABELS[r.status]}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ─── Data ────────────────────────────────────────────────────────────────────

function DataTab({ workspace, onDeleted }: { workspace: PlatformWorkspace; onDeleted: () => void }) {
  return (
    <div className="space-y-5">
      {!workspace.deletionScheduledFor ? (
        <Panel number="01" title="Suspension">
          <BusinessSuspension workspace={workspace} />
        </Panel>
      ) : null}
      <Panel number={workspace.deletionScheduledFor ? "01" : "02"} title="Delete with 30 days' grace">
        <ScheduledDeletion workspace={workspace} />
      </Panel>
      <Panel number={workspace.deletionScheduledFor ? "02" : "03"} title="Export and delete now">
        <BusinessData workspace={workspace} onDeleted={onDeleted} />
      </Panel>
    </div>
  );
}

// ─── Activity ────────────────────────────────────────────────────────────────

function ActivityTab({ id }: { id: string }) {
  const [page, setPage] = useState(0);
  const audit = usePlatformAudit(page, id);
  return (
    <Panel number="01" title="Activity" status={audit.data ? `${audit.data.total}` : undefined}>
      {audit.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : audit.isError ? (
        <Notice tone="error">Could not load activity.</Notice>
      ) : (
        <div className="space-y-3">
          <ActivityList entries={audit.data?.entries ?? []} showBusiness={false} />
          {audit.data ? <Pager page={audit.data.page} pageSize={audit.data.pageSize} total={audit.data.total} onPage={setPage} label="Activity pages" /> : null}
        </div>
      )}
    </Panel>
  );
}
