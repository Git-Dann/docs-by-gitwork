"use client";

/**
 * Settings → Privacy & data → Support (CLAUDE.md §420). Only inside a business, never Gitwork's.
 *
 *   Help requests    everyone: what you've asked Foundry, the replies, and replying. Admins see
 *                    the whole business's.
 *   Support access   Admins see it; Super Admins give it (24 hours, 7 days, or a date up to 30
 *                    days away) and take it back. While it is given, Foundry support can open the
 *                    business read-only: it can look, never change anything. Every visit is in
 *                    the access log below.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsCard } from "@/components/settings/settings-card";
import { GetHelpDialog } from "@/components/help/get-help-dialog";
import { Message } from "@/components/help/help-message";
import { cn, formatRelative } from "@/lib/format";
import { GRANT_REASON_MAX, MAX_GRANT_DAYS, supportEndsLabel, type GrantChoice } from "@/lib/support-access";
import { HELP_BODY_MAX } from "@/lib/business-rules";
import type { HelpStatus, SupportAccessLogItem } from "@/lib/business-types";
import { useHelpActions, useMyHelpRequests, useMyHelpThread, useSupportAccess, useSupportAccessActions } from "@/hooks/use-business";

const STATUS_LABELS: Record<HelpStatus, string> = { OPEN: "With Foundry", WAITING: "Replied", DONE: "Closed" };

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

export function SupportSection({ isSuperAdmin, isAdmin }: { isSuperAdmin: boolean; isAdmin: boolean }) {
  return (
    <div className="space-y-8">
      <HelpRequests />
      {isAdmin ? <SupportAccess canChange={isSuperAdmin} /> : null}
    </div>
  );
}

function HelpRequests() {
  const list = useMyHelpRequests();
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  return (
    <SettingsCard
      title="Help requests"
      description="Ask Foundry support anything. You'll get replies here and by email."
      right={
        <Button type="button" variant="primary" size="sm" onClick={() => setAsking(true)}>
          Get help
        </Button>
      }
    >
      <GetHelpDialog open={asking} onClose={() => setAsking(false)} onSent={(id) => setOpen(id)} />
      {list.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">{errorText(list.error)}</p>
      ) : !list.data?.length ? (
        <p className="text-sm text-[var(--text-3)]">No requests yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-2)]">
          {list.data.map((r) => (
            <li key={r.id} className="py-2.5">
              <button
                type="button"
                aria-expanded={open === r.id}
                onClick={() => setOpen(open === r.id ? null : r.id)}
                className="flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-left"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-[var(--text-1)]">{r.subject}</span>
                  <span className="block text-[12px] text-[var(--text-3)]">
                    {r.requesterName} · {formatRelative(r.updatedAt)} · {r.replies} repl{r.replies === 1 ? "y" : "ies"}
                  </span>
                </span>
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center whitespace-nowrap rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide",
                    r.status === "WAITING"
                      ? "border-blue-200 bg-blue-50 text-blue-700"
                      : r.status === "OPEN"
                        ? "border-amber-200 bg-amber-50 text-amber-700"
                        : "border-slate-300 bg-slate-100 text-slate-600",
                  )}
                >
                  {STATUS_LABELS[r.status]}
                </span>
              </button>
              {open === r.id ? <Thread id={r.id} /> : null}
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}

function Thread({ id }: { id: string }) {
  const thread = useMyHelpThread(id);
  const { reply } = useHelpActions();
  const [body, setBody] = useState("");
  const t = thread.data;
  if (thread.isPending) return <p className="mt-2 text-sm text-[var(--text-3)]">Loading…</p>;
  if (!t) return <p role="alert" className="mt-2 text-sm text-[var(--danger-500)]">Could not load this request.</p>;
  return (
    <div className="mt-3 space-y-3">
      <ol className="space-y-2">
        <Message author={t.requesterName} when={t.createdAt} body={t.body} />
        {t.thread.map((m) => (
          <Message key={m.id} author={m.authorName} when={m.createdAt} body={m.body} ours={m.fromPlatform} />
        ))}
      </ol>
      <textarea
        className="app-input min-h-[80px] w-full py-2"
        aria-label="Reply"
        placeholder="Reply to Foundry support…"
        maxLength={HELP_BODY_MAX}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      {reply.isError ? <p role="alert" className="text-[13px] text-[var(--danger-500)]">{errorText(reply.error)}</p> : null}
      <div className="flex justify-end">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!body.trim()}
          loading={reply.isPending}
          onClick={() => reply.mutate({ requestId: t.id, body: body.trim() }, { onSuccess: () => setBody("") })}
        >
          Send reply
        </Button>
      </div>
    </div>
  );
}

const LOG_LABELS: Record<string, string> = {
  "support.access.granted": "gave support access",
  "support.access.revoked": "took support access back",
  "support.access.started": "opened the business as support",
  "support.access.ended": "left the support view",
  "support.access.viewed": "looked at",
};

function logLine(item: SupportAccessLogItem): string {
  const what = LOG_LABELS[item.action] ?? item.action;
  return item.action === "support.access.viewed" && item.target ? `${what} ${item.target}` : what;
}

function todayPlus(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function SupportAccess({ canChange }: { canChange: boolean }) {
  const access = useSupportAccess();
  const { grant, revoke } = useSupportAccessActions();
  const [choice, setChoice] = useState<GrantChoice>("24h");
  const [until, setUntil] = useState(todayPlus(3));
  const [reason, setReason] = useState("");
  const state = access.data;

  return (
    <SettingsCard
      title="Support access"
      description="Let Foundry support see your business to help you. They can look, but can't change anything, and it ends when you say."
    >
      {access.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : access.isError || !state ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">{errorText(access.error)}</p>
      ) : (
        <div className="space-y-5">
          {state.active ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2.5">
              <p className="min-w-0 text-sm text-[var(--text-1)]">
                Support can see your business until <span className="font-semibold">{supportEndsLabel(state.active.expiresAt)}</span>
                <span className="block text-[12px] text-[var(--text-3)]">
                  Given by {state.active.grantedByName}
                  {state.active.reason ? `: ${state.active.reason}` : ""}
                </span>
              </p>
              {canChange ? (
                <Button type="button" variant="secondary" size="sm" loading={revoke.isPending} onClick={() => revoke.mutate()}>
                  End access now
                </Button>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-[var(--text-3)]">Support can&rsquo;t see your business.</p>
          )}

          {canChange ? (
            <div className="space-y-2">
              <p className="text-sm font-medium text-[var(--text-1)]">{state.active ? "Change how long" : "Give access"}</p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  required
                  className="app-select w-full sm:w-auto"
                  aria-label="For how long"
                  value={choice}
                  onChange={(e) => setChoice(e.target.value as GrantChoice)}
                >
                  <option value="24h">For 24 hours</option>
                  <option value="7d">For 7 days</option>
                  <option value="custom">Until a date</option>
                </select>
                {choice === "custom" ? (
                  <input
                    type="date"
                    className="app-input w-full sm:w-auto"
                    aria-label="Access ends"
                    min={todayPlus(0)}
                    max={todayPlus(MAX_GRANT_DAYS - 1)}
                    value={until}
                    onChange={(e) => setUntil(e.target.value)}
                  />
                ) : null}
              </div>
              <input
                className="app-input w-full"
                placeholder="What should they look at? (optional)"
                aria-label="Reason"
                maxLength={GRANT_REASON_MAX}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              {grant.isError ? <p role="alert" className="text-[13px] text-[var(--danger-500)]">{errorText(grant.error)}</p> : null}
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={grant.isPending}
                  disabled={choice === "custom" && !until}
                  onClick={() =>
                    grant.mutate(
                      { choice, customUntil: choice === "custom" ? until : null, reason: reason.trim() || null },
                      { onSuccess: () => setReason("") },
                    )
                  }
                >
                  Give access
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-[13px] text-[var(--text-3)]">A Super Admin can give or end support access.</p>
          )}

          <div className="space-y-2">
            <p className="text-sm font-medium text-[var(--text-1)]">Access log</p>
            {state.log.length ? (
              <ul className="divide-y divide-[var(--border-2)]">
                {state.log.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                    <p className="min-w-0 break-words text-[13px] text-[var(--text-2)]">
                      <span className="font-medium text-[var(--text-1)]">{l.actorName}</span> {logLine(l)}
                    </p>
                    <time dateTime={l.createdAt} className="shrink-0 font-mono text-[11px] text-[var(--text-4)]">
                      {formatRelative(l.createdAt)}
                    </time>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-[var(--text-3)]">Nothing yet.</p>
            )}
          </div>
        </div>
      )}
    </SettingsCard>
  );
}
