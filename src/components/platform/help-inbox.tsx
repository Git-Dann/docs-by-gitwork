"use client";

/**
 * Platform → Help requests (/app/platform/support, CLAUDE.md §420): every business's "Get help"
 * requests in one list, filtered by status, with the conversation beside it. A reply emails the
 * person who asked and marks the request Waiting on them; their reply opens it again.
 *
 * The open request lives in ?request=<id>, so the business page can link straight to one.
 */

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { cn, formatRelative } from "@/lib/format";
import { HELP_BODY_MAX } from "@/lib/business-rules";
import type { HelpStatus } from "@/lib/business-types";
import { usePlatformHelpActions, usePlatformHelpRequests, usePlatformHelpThread } from "@/hooks/use-business";
import { Badge, Panel } from "@/components/platform/platform-console";
import { Message } from "@/components/help/help-message";

const STATUS_LABELS: Record<HelpStatus, string> = { OPEN: "Open", WAITING: "Waiting on them", DONE: "Done" };
const tone = (s: HelpStatus) => (s === "OPEN" ? "amber" : s === "WAITING" ? "blue" : "neutral") as "amber" | "blue" | "neutral";

type Filter = "OPEN" | "WAITING" | "DONE" | "ALL";

export function HelpInbox() {
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get("request");
  const [filter, setFilter] = useState<Filter>("OPEN");
  const list = usePlatformHelpRequests(filter === "ALL" ? null : filter);
  const open = (id: string | null) => router.replace(id ? `?request=${encodeURIComponent(id)}` : "?", { scroll: false });

  return (
    <div className="space-y-5">
      <Link href="/app/platform" className="font-mono text-[11px] uppercase tracking-[0.6px] text-[var(--text-3)] hover:text-[var(--text-1)]">
        ← All businesses
      </Link>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel number="01" title="Help requests" status={list.data ? `${list.data.length}` : undefined}>
          <div className="space-y-3">
            <Segmented
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "OPEN", label: "Open" },
                { value: "WAITING", label: "Waiting" },
                { value: "DONE", label: "Done" },
                { value: "ALL", label: "All" },
              ]}
            />
            {list.isPending ? (
              <p className="text-sm text-[var(--text-3)]">Loading…</p>
            ) : list.isError ? (
              <p role="alert" className="text-sm text-[var(--danger-500)]">Could not load help requests.</p>
            ) : !list.data?.length ? (
              <p className="text-sm text-[var(--text-3)]">Nothing here.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-2)]" aria-label="Help requests">
                {list.data.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => open(r.id)}
                      aria-current={openId === r.id ? "true" : undefined}
                      className={cn(
                        "flex w-full flex-col gap-1 px-2 py-2.5 text-left",
                        openId === r.id ? "bg-[var(--brand-50)]" : "hover:bg-[var(--surface-1)]",
                      )}
                    >
                      <span className="flex min-w-0 items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium text-[var(--text-1)]">{r.subject}</span>
                        <Badge tone={tone(r.status)}>{STATUS_LABELS[r.status]}</Badge>
                      </span>
                      <span className="truncate text-[12px] text-[var(--text-3)]">
                        {r.workspaceName} · {r.requesterName} · {formatRelative(r.updatedAt)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>

        {openId ? <Thread key={openId} id={openId} onClose={() => open(null)} /> : (
          <Panel number="02" title="Conversation">
            <p className="text-sm text-[var(--text-3)]">Choose a request to read it and reply.</p>
          </Panel>
        )}
      </div>
    </div>
  );
}

function Thread({ id, onClose }: { id: string; onClose: () => void }) {
  const thread = usePlatformHelpThread(id);
  const { reply, setStatus } = usePlatformHelpActions();
  const [body, setBody] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const t = thread.data;

  return (
    <Panel number="02" title="Conversation" status={t ? STATUS_LABELS[t.status] : undefined}>
      {thread.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Loading…</p>
      ) : !t ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">This request could not be found.</p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="break-words text-sm font-semibold text-[var(--text-1)]">{t.subject}</h3>
              <p className="text-[12px] text-[var(--text-3)]">
                {t.workspaceId ? (
                  <Link href={`/app/platform/businesses/${encodeURIComponent(t.workspaceId)}`} className="underline">
                    {t.workspaceName}
                  </Link>
                ) : null}{" "}
                · {t.requesterName} {t.requesterEmail ? `(${t.requesterEmail})` : ""}
              </p>
            </div>
            <div className="flex gap-2">
              <select
                required
                className="app-select"
                aria-label="Status"
                value={t.status}
                onChange={(e) => setStatus.mutate({ requestId: t.id, status: e.target.value as HelpStatus })}
              >
                <option value="OPEN">Open</option>
                <option value="WAITING">Waiting on them</option>
                <option value="DONE">Done</option>
              </select>
              <Button type="button" variant="tertiary" size="sm" onClick={onClose} className="lg:hidden">
                Close
              </Button>
            </div>
          </div>

          <ol className="space-y-3">
            <Message author={t.requesterName} when={t.createdAt} body={t.body} />
            {t.thread.map((m) => (
              <Message key={m.id} author={m.authorName} when={m.createdAt} body={m.body} ours={m.fromPlatform} />
            ))}
          </ol>

          <div className="space-y-2 border-t border-[var(--border-2)] pt-3">
            <textarea
              className="app-input min-h-[110px] w-full py-2"
              placeholder="Reply. They are emailed it, from Foundry."
              aria-label="Reply"
              maxLength={HELP_BODY_MAX}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            {reply.isError ? (
              <p role="alert" className="text-[13px] text-[var(--danger-500)]">{reply.error instanceof Error ? reply.error.message : "Could not send"}</p>
            ) : sent ? (
              <p role="status" className="text-[13px] text-[var(--text-3)]">{sent}</p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!body.trim()}
                loading={reply.isPending}
                onClick={() =>
                  reply.mutate(
                    { requestId: t.id, body: body.trim(), status: "DONE" },
                    {
                      onSuccess: (r) => {
                        setBody("");
                        setSent(r.request.emailed ? "Sent and closed." : "Saved and closed, but the email could not be sent.");
                      },
                    },
                  )
                }
              >
                Reply and close
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!body.trim()}
                loading={reply.isPending}
                onClick={() =>
                  reply.mutate(
                    { requestId: t.id, body: body.trim() },
                    {
                      onSuccess: (r) => {
                        setBody("");
                        setSent(r.request.emailed ? "Sent." : "Saved, but the email could not be sent.");
                      },
                    },
                  )
                }
              >
                Send reply
              </Button>
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}
