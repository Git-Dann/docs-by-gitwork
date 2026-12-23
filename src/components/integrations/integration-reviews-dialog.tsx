"use client";

/**
 * Items waiting for a person (CLAUDE.md §445): each is linked to a card already on the board, made
 * into a new one, or skipped. The suggestion is filled in, and nothing happens until Save.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Pager } from "@/components/ui/pager";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { useToast } from "@/components/ui/toast";
import { IntegrationDialog } from "@/components/integrations/integration-dialog";
import { formatDate } from "@/lib/format";
import { useDecideReviews, useIntegrationReviews } from "@/hooks/use-integrations";
import type { IntegrationReviewDTO, ReviewDecision, ReviewOutcome } from "@/types/integrations";

const CREATE = "create";
const SKIP = "skip";
const LATER = "later";

/** The likeliest answer: the closest card when there's one, otherwise a new card. */
export function suggestedChoice(r: Pick<IntegrationReviewDTO, "candidates">): string {
  return r.candidates[0] ? `link:${r.candidates[0].taskId}` : CREATE;
}

export function toDecision(id: string, choice: string): ReviewDecision | null {
  if (choice.startsWith("link:")) return { id, action: "link", taskId: choice.slice(5) };
  return choice === CREATE || choice === SKIP ? { id, action: choice } : null;
}

export function outcomeText(r: ReviewOutcome): string {
  const parts = [r.created && `${r.created} added`, r.linked && `${r.linked} linked`, r.skipped && `${r.skipped} skipped`].filter(Boolean);
  return parts.join(", ") || "Nothing changed";
}

function ReviewRow({ r, choice, onChoice }: { r: IntegrationReviewDTO; choice: string; onChoice: (c: string) => void }) {
  return (
    <li className="space-y-2 px-5 py-4" data-review-row>
      <div>
        <p className="text-[14px] font-medium text-[var(--text-1)] [overflow-wrap:anywhere]">{r.title}</p>
        <p className="mt-0.5 text-[12px] text-[var(--text-3)] [overflow-wrap:anywhere]">
          {r.reason}
          {r.externalKey ? ` · ${r.externalKey}` : ""}
          {r.dueDate ? ` · due ${formatDate(r.dueDate)}` : ""}
          {r.url ? (
            <>
              {" · "}
              <a href={r.url} target="_blank" rel="noreferrer" className="text-[var(--brand-700)] hover:underline">
                Open
              </a>
            </>
          ) : null}
        </p>
      </div>
      {r.description ? <p className="line-clamp-3 whitespace-pre-line text-[13px] leading-relaxed text-[var(--text-2)] [overflow-wrap:anywhere]">{r.description}</p> : null}
      <select className="app-select" aria-label={`What to do with ${r.title}`} value={choice} onChange={(e) => onChoice(e.target.value)}>
        {r.candidates.length ? (
          <optgroup label="It's already on the board">
            {r.candidates.map((c) => (
              <option key={c.taskId} value={`link:${c.taskId}`}>
                Link to: {c.title} ({c.why})
              </option>
            ))}
          </optgroup>
        ) : null}
        <option value={CREATE}>Add as a new card</option>
        <option value={SKIP}>Skip it for good</option>
        <option value={LATER}>Decide later</option>
      </select>
    </li>
  );
}

export function IntegrationReviewsDialog({ slug, connectionId, name, onClose }: { slug: string; connectionId: string; name: string; onClose: () => void }) {
  const [page, setPage] = useState(0);
  const q = useIntegrationReviews(slug, connectionId, page);
  const decide = useDecideReviews(slug, connectionId);
  const { success, error } = useToast();
  /** What was changed from the suggestion, kept while paging. */
  const [choices, setChoices] = useState<Record<string, string>>({});
  const data = q.data;
  const reviews = data?.reviews ?? [];
  const choiceFor = (r: IntegrationReviewDTO) => {
    const c = choices[r.id];
    // A card that was on offer may have gone since the list was read.
    return c && (!c.startsWith("link:") || r.candidates.some((x) => `link:${x.taskId}` === c)) ? c : suggestedChoice(r);
  };
  const decisions = reviews.flatMap((r) => toDecision(r.id, choiceFor(r)) ?? []);

  function save() {
    decide.mutate(decisions, {
      onSuccess: (r) => {
        if (r.failed.length) error(`${r.failed.length} couldn't be saved`, `${r.failed[0].title}: ${r.failed[0].message}`);
        else success("Saved", outcomeText(r));
        // Everything on the last page dealt with: there's nothing left to look at.
        if (!r.failed.length && data && data.total <= decisions.length) onClose();
      },
      onError: (e) => error("Couldn't save", e instanceof Error ? e.message : undefined),
    });
  }

  return (
    <IntegrationDialog title="REVIEW" onClose={onClose} panelClassName="app-dialog-fixed w-full max-w-[720px]">
      {/* The name sits here, not in the title bar: that doesn't wrap, and a long one pushed a phone's dialog sideways. */}
      <p className="shrink-0 truncate border-b border-[var(--border-1)] px-5 py-2.5 text-[13px] text-[var(--text-3)]" title={name}>
        From {name}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {q.isPending ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : q.isError ? (
          <p className="p-5 text-[14px] text-[var(--text-3)]">
            Couldn&apos;t load these just now.{" "}
            <button type="button" className="app-button app-button-hyperlink" onClick={() => void q.refetch()}>
              Try again
            </button>
          </p>
        ) : reviews.length === 0 ? (
          <p className="p-5 text-[14px] text-[var(--text-3)]">Nothing is waiting. Everything has been dealt with.</p>
        ) : (
          <ul className="divide-y divide-[var(--border-1)]">
            {reviews.map((r) => (
              <ReviewRow key={r.id} r={r} choice={choiceFor(r)} onChoice={(c) => setChoices((all) => ({ ...all, [r.id]: c }))} />
            ))}
          </ul>
        )}
      </div>
      {data && data.total > data.pageSize ? (
        <div className="shrink-0 border-t border-[var(--border-1)] px-5 py-1">
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} label="Review pages" />
        </div>
      ) : null}
      {reviews.length ? (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-[var(--border-1)] px-5 py-3">
          <p className="mr-auto text-[12px] text-[var(--text-3)]">Linking leaves the card as it is.</p>
          <Button type="button" variant="primary" size="sm" loading={decide.isPending} disabled={!decisions.length || q.isPlaceholderData} onClick={save}>
            Save {decisions.length === reviews.length && data!.total <= reviews.length ? "all" : `${decisions.length} on this page`}
          </Button>
        </div>
      ) : null}
    </IntegrationDialog>
  );
}
