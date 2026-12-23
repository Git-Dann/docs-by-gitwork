"use client";

/**
 * A card's place in the client's own tool, in the task drawer (CLAUDE.md §447): a link to it there
 * and anything the tool wouldn't take, or, for an Admin, a button that adds it.
 */

import { ArrowTopRightOnSquareIcon, ArrowUpTrayIcon } from "@heroicons/react/24/outline";
import { Spinner } from "@/components/ui/motion/spinner";
import { useToast } from "@/components/ui/toast";
import { useAddCardToTool, useCardIntegration } from "@/hooks/use-integrations";

export function CardToolRow({ taskId, className }: { taskId: string; className: string }) {
  const q = useCardIntegration(taskId);
  const add = useAddCardToTool(taskId);
  const { success, error } = useToast();
  // Nothing to say when it can't be read: the card itself is unaffected.
  if (!q.data) return null;
  const { linked, canAddTo } = q.data;

  if (linked) {
    const name = linked.key ? `${linked.tool} ${linked.key}` : linked.tool;
    return (
      <>
        {linked.url ? (
          <a href={linked.url} target="_blank" rel="noreferrer" className={className}>
            <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
            {name}
          </a>
        ) : null}
        {linked.stuck.length ? (
          <div className="w-full rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2 text-xs text-[var(--text-3)]" data-card-stuck>
            <p className="font-medium text-[var(--warning-text)]">Changed here but not in {linked.tool}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 [overflow-wrap:anywhere]">
              {linked.stuck.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </>
    );
  }

  return canAddTo.map((c) => (
    <button
      key={c.id}
      type="button"
      className={className}
      disabled={add.isPending}
      onClick={() => {
        if (!window.confirm(`Add this card to ${c.name} in the client's ${c.tool}? They'll see its title and description, and the two stay in step from then on.`)) return;
        add.mutate(c.id, {
          onSuccess: (r) => success(`Added to ${c.tool}`, r.linked?.key ?? undefined),
          onError: (e) => error(`Couldn't add it to ${c.tool}`, e instanceof Error ? e.message : undefined),
        });
      }}
    >
      {add.isPending && add.variables === c.id ? <Spinner size="xs" /> : <ArrowUpTrayIcon className="h-3.5 w-3.5" />}
      Add to {canAddTo.length > 1 ? `${c.tool}: ${c.name}` : c.tool}
    </button>
  ));
}
