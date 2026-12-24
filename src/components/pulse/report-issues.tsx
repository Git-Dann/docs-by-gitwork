import { reportIssues, type ReportDecisions } from "@/lib/pulse-report-issues";
import { TIERS, TIER_WORDS, EFFORT_WORDS, countIssuesByTier, type IssueCheck, type IssueTier } from "@/lib/pulse-issues";
import { EvidenceCrop } from "@/components/pulse/pulse-evidence";
import { itemsFor, shotName } from "@/lib/pulse-evidence";
import { cn } from "@/lib/format";
import type { ScanEvidence } from "@/types/pulse-evidence";

const TIER_DOT: Record<IssueTier, string> = {
  P1: "bg-[var(--danger-500)]",
  P2: "bg-[var(--warning-500)]",
  P3: "bg-[var(--text-4)]",
};

/**
 * Every problem in a shared report, worst first: what is wrong, why it matters and how to fix
 * it. No buttons, because this page is also printed. The polish list is titles only: a client
 * reads what to do first, and forty paragraphs of "could be better" bury it.
 */
export function ReportIssues({ checks, num, decided, evidence, imageBase }: { checks: IssueCheck[]; num: string; decided?: ReportDecisions; evidence?: ScanEvidence | null; imageBase?: string }) {
  const { open: issues, accepted } = reportIssues(checks, decided);
  if (issues.length === 0 && accepted.length === 0) return null;
  const tiers = countIssuesByTier(issues);
  return (
    <div className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // WHAT TO FIX`}</span>
        <span className="widget-header-right">{issues.length} {issues.length === 1 ? "finding" : "findings"}</span>
      </div>
      <div className="widget-body space-y-6">
        {TIERS.filter((t) => tiers[t] > 0).map((t) => {
          const list = issues.filter((i) => i.tier === t);
          return (
            <section key={t} aria-label={TIER_WORDS[t].title}>
              <div className="flex flex-wrap items-baseline gap-x-2.5">
                <span aria-hidden className={cn("h-2 w-2 shrink-0 self-center rounded-full", TIER_DOT[t])} />
                <h3 className="text-sm font-semibold text-[var(--text-1)]">{TIER_WORDS[t].title}</h3>
                <span className="font-mono text-xs tabular-nums text-[var(--text-3)]">{list.length}</span>
              </div>
              {t === "P3" ? (
                <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                  {list.map((i) => <li key={i.id} className="text-[13px] leading-5 text-[var(--text-2)]">{i.title}</li>)}
                </ul>
              ) : (
                <ul className="mt-2 divide-y divide-[var(--border-2)]">
                  {list.map((i) => (
                    <li key={i.id} className="py-3 first:pt-1 last:pb-0">
                      <p className="text-sm font-semibold leading-5 text-[var(--text-1)] [overflow-wrap:break-word]">{i.title}</p>
                      <p className="mt-1 text-[13px] leading-5 text-[var(--text-2)] [overflow-wrap:break-word]">{i.why ?? i.lead.check.detail}</p>
                      {i.fix && (
                        <p className="mt-1 text-[13px] leading-5 text-[var(--text-3)] [overflow-wrap:break-word]">
                          <span className="font-medium text-[var(--text-2)]">Fix: </span>{i.fix.replaceAll("`", "")}
                        </p>
                      )}
                      {imageBase && evidence && <Seen evidence={evidence} imageBase={imageBase} checkKeys={i.checkKeys} />}
                      <p className="mt-1 text-xs text-[var(--text-3)]">
                        {[i.effort ? EFFORT_WORDS[i.effort] : null, i.owner].filter(Boolean).join(" · ")}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
        {accepted.length > 0 && (
          <section aria-label="Risks accepted">
            <div className="flex flex-wrap items-baseline gap-x-2.5">
              <h3 className="text-sm font-semibold text-[var(--text-1)]">Risks accepted</h3>
              <span className="font-mono text-xs tabular-nums text-[var(--text-3)]">{accepted.length}</span>
            </div>
            <p className="mt-1 text-xs leading-5 text-[var(--text-3)]">Pulse still finds these. The team has looked at them and chosen to leave them for now.</p>
            <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
              {accepted.map((i) => <li key={i.id} className="text-[13px] leading-5 text-[var(--text-2)]">{i.title}</li>)}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

/** The first place a problem was seen, cut from the picture, with what was measured there. */
function Seen({ evidence, imageBase, checkKeys }: { evidence: ScanEvidence; imageBase: string; checkKeys: string[] }) {
  const items = itemsFor(evidence, checkKeys);
  const item = items.find((i) => i.marks.length > 0);
  const shot = item && evidence.shots.find((s) => s.key === item.marks[0].shot);
  if (!item || !shot) return null;
  const total = Math.max(items.length, checkKeys.reduce((n, k) => n + (evidence.totals[k] ?? 0), 0));
  return (
    <figure className="mt-2 max-w-sm break-inside-avoid">
      <EvidenceCrop imageBase={imageBase} shot={shot} mark={item.marks[0]} alt={`The problem outlined on the page${item.text ? `: ${item.text}` : ""}`} className="w-full" eager />
      <figcaption className="mt-1 text-xs leading-4 text-[var(--text-3)] [overflow-wrap:anywhere]">
        {[item.text ? `“${item.text}”` : null, item.value].filter(Boolean).join(": ")}. {shotName(shot)} width{total > 1 ? `, one of ${total} places` : ""}.
      </figcaption>
    </figure>
  );
}
