"use client";

/**
 * The one list of what a scan found, and what the team is doing about each item.
 *
 * A row is an ISSUE (src/lib/pulse-issues.ts): one problem with one fix, however many checks
 * saw it, titled by the problem and carrying why it matters and how to fix it. The team can
 * send it to the client's board, accept the risk, or mark it not a real issue, and those
 * decisions carry to the next scan of the same project. Fixed is derived: a check that passes
 * now, after failing before.
 */

import Link from "next/link";
import { useMemo, useState } from "react";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { ChevronDownIcon, EllipsisHorizontalIcon } from "@heroicons/react/20/solid";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { CopyPromptButton } from "@/components/pulse/copy-prompt-button";
import { usePulseFindings, useSendPulseFindingToBoard, useSetPulseFindingDecision } from "@/hooks/use-pulse";
import { FINDING_VIEWS, findingTaskHref, stageLabel, type FindingDecision, type FindingView, type ReopenReason } from "@/lib/pulse-findings";
import { EFFORT_WORDS, TIERS, TIER_WORDS, buildIssues, countIssuesByTier, countIssuesByView, type IssueTier, type PulseIssue } from "@/lib/pulse-issues";
import { batchPrompt, issuePrompt, type PromptTarget } from "@/lib/pulse-fix-prompt";
import { cn, formatRelative } from "@/lib/format";
import { IssueEvidence } from "@/components/pulse/pulse-evidence";
import type { ScanEvidence } from "@/types/pulse-evidence";
import { itemsFor } from "@/lib/pulse-evidence";
import { FixKitButton, ReadyMadeFix, useFixKit } from "@/components/pulse/fix-kit";
import type { FixKit } from "@/lib/pulse-fix-kit";
import { CheckAgain, RecheckNote, RecheckSummary } from "@/components/pulse/pulse-recheck";
import type { PulseScanCheckRecord, PulseScanDiff } from "@/types/pulse";

type Issue = PulseIssue<PulseScanCheckRecord>;

/** Rows shown before "Show more" in the flat views (on the board, fixed, dismissed). */
const PAGE = 25;

const STAGE_TONE: Record<string, string> = {
  open: "",
  reopened: "text-[var(--warning-text)]",
  task_done: "text-[var(--danger-500)]",
  in_progress: "text-[var(--brand-600)]",
  fixed: "text-[var(--success-text)]",
  accepted: "text-[var(--text-3)]",
  false_positive: "text-[var(--text-3)]",
  unchecked: "text-[var(--text-3)]",
};

const TIER_DOT: Record<IssueTier, string> = {
  P1: "bg-[var(--danger-500)]",
  P2: "bg-[var(--warning-500)]",
  P3: "bg-[var(--text-4)]",
};

export function PulseFindings({
  scanId,
  clientId,
  scanAgain,
  checks,
  diff,
  canManage,
  num,
  target,
  view,
  onView: setView,
  onShowAllChecks,
  evidence,
}: {
  scanId: string;
  clientId: string | null;
  /** The new-scan form filled in from this scan, or null for someone who can't run one. */
  scanAgain?: string | null;
  checks: PulseScanCheckRecord[];
  diff: PulseScanDiff | null;
  canManage: boolean;
  num: string;
  /** What the fix prompts say they are about. */
  target: PromptTarget;
  view: FindingView;
  onView: (view: FindingView) => void;
  onShowAllChecks: () => void;
  /** Where on the page each problem was seen. Absent on an older scan. */
  evidence?: ScanEvidence | null;
}) {
  const { data } = usePulseFindings(scanId);
  const decide = useSetPulseFindingDecision(scanId);
  const send = useSendPulseFindingToBoard(scanId);
  const [open, setOpen] = useState<string | null>(null);
  const [owner, setOwner] = useState("");
  const [showLater, setShowLater] = useState(false);
  const [dialog, setDialog] = useState<{ issue: Issue; decision: FindingDecision } | null>(null);
  const [note, setNote] = useState("");
  const [again, setAgain] = useState("3");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);

  const issues = useMemo(
    () => buildIssues(checks, data?.states ?? [], data?.tasks ?? [], new Set((diff?.fixed ?? []).map((d) => d.checkKey))),
    [checks, data, diff],
  );
  // A finding someone dismissed, or whose risk they accepted, needs no fix written for it.
  const toFix = useMemo(() => {
    const dismissed = new Set(issues.filter((i) => i.view === "dismissed").flatMap((i) => i.checkKeys));
    return dismissed.size ? checks.filter((c) => !dismissed.has(c.checkKey)) : checks;
  }, [issues, checks]);
  const kit = useFixKit(scanId, toFix, target);
  const counts = countIssuesByView(issues);
  const inView = issues.filter((i) => i.view === view);
  const owners = [...new Set(inView.map((i) => i.owner))].sort();
  const visible = inView.filter((i) => !owner || i.owner === owner);
  const tiers = countIssuesByTier(visible);
  const urgentFirst = visible.filter((i) => i.tier !== "P3");
  const toPrompt = urgentFirst.length > 0 ? urgentFirst : visible;

  async function run(key: string, fn: () => Promise<unknown>) {
    setError(null);
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not save. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const rows = (list: Issue[]) => (
    <ul className="divide-y divide-[var(--border-2)] rounded-[8px] border border-[var(--border-2)]">
      {list.map((issue) => (
        <IssueRow
          key={issue.id}
          scanId={scanId}
          evidence={evidence}
          issue={issue}
          expanded={open === issue.id}
          onToggle={() => setOpen(open === issue.id ? null : issue.id)}
          busy={busy === issue.id}
          canManage={canManage}
          canSend={Boolean(clientId)}
          target={target}
          kit={kit}
          onSend={() => run(issue.id, () => send.mutateAsync(issue.lead.check.checkKey))}
          onDecide={(decision) => { setNote(""); setDialog({ issue, decision }); }}
          onReopen={() => run(issue.id, () => decide.mutateAsync({ checkKey: issue.checkKeys[0]!, alsoKeys: issue.checkKeys.slice(1), decision: null }))}
        />
      ))}
    </ul>
  );

  return (
    <div className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // FINDINGS`}</span>
        <span className="widget-header-right">
          <button type="button" onClick={onShowAllChecks} className="hover:text-[var(--text-1)] hover:underline">
            Every check →
          </button>
        </span>
      </div>
      <div className="widget-body space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="tablist" aria-label="Findings" className="flex flex-wrap gap-1 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-1">
            {FINDING_VIEWS.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={view === v.id}
                onClick={() => { setView(v.id); setLimit(PAGE); setOwner(""); }}
                className={cn(
                  "flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.04em] transition",
                  view === v.id
                    ? "bg-[var(--surface-0)] text-[var(--brand-700)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-[var(--text-3)] hover:text-[var(--text-1)]",
                )}
              >
                {v.label}
                <span className="rounded-[4px] bg-[var(--surface-2)] px-1 tabular-nums text-[var(--text-3)]">{counts[v.id]}</span>
              </button>
            ))}
          </div>
          {view === "open" && visible.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {owners.length > 1 && (
                <select aria-label="Who fixes it" value={owner} onChange={(e) => setOwner(e.target.value)} className="app-select-compact max-w-[15rem]">
                  <option value="">Anyone&apos;s to fix</option>
                  {owners.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              )}
              <FixKitButton scanId={scanId} kit={kit} />
              <CopyPromptButton size="sm" variant="primary" label={`Copy prompt to fix ${toPrompt.length === 1 ? "it" : `these ${toPrompt.length}`}`} build={() => batchPrompt(toPrompt, target, kit)} />
            </div>
          )}
        </div>

        {!clientId && canManage && view === "open" && counts.open > 0 && (
          <p className="text-xs leading-5 text-[var(--text-3)]">
            Link this scan to a client to send findings to their board.
          </p>
        )}
        {view === "unchecked" && visible.length > 0 && (
          <p className="text-xs leading-5 text-[var(--text-3)]">
            Pulse could not see enough to judge these, so they do not count for or against the score.
            {scanAgain && !(target.inputUrl && target.inputGithubRepo) && (
              <>
                {" "}
                <Link href={scanAgain} className="text-[var(--brand-600)] hover:underline">
                  Scan again with {target.inputUrl ? "its GitHub repository" : "its live address"} added
                </Link>
                {" "}to settle most of them.
              </>
            )}
          </p>
        )}
        {view === "open" && <RecheckSummary scanId={scanId} issues={issues.filter((i) => i.view === "open")} scanAgain={scanAgain} />}
        {error && <p role="alert" className="text-xs text-[var(--danger-500)]">{error}</p>}

        {visible.length === 0 ? (
          <p className="rounded-[8px] border border-dashed border-[var(--border-2)] px-3 py-6 text-center text-sm text-[var(--text-3)]">
            {EMPTY[view]}
          </p>
        ) : view === "open" ? (
          TIERS.filter((t) => tiers[t] > 0).map((t) => {
            const list = visible.filter((i) => i.tier === t);
            // The polish list is long and rarely what someone came for, so it starts folded,
            // unless it is all there is.
            const folded = t === "P3" && !showLater && urgentFirst.length > 0;
            return (
              <section key={t} aria-label={TIER_WORDS[t].title} className="space-y-2">
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                  <span aria-hidden className={cn("h-2 w-2 shrink-0 self-center rounded-full", TIER_DOT[t])} />
                  <h3 className="text-sm font-semibold text-[var(--text-1)]">{TIER_WORDS[t].title}</h3>
                  <span className="font-mono text-xs tabular-nums text-[var(--text-3)]">{list.length}</span>
                  <span className="basis-full text-xs text-[var(--text-3)] sm:basis-auto">{TIER_WORDS[t].hint}</span>
                </div>
                {folded ? (
                  <button type="button" onClick={() => setShowLater(true)} className="w-full rounded-[8px] border border-[var(--border-2)] py-2 text-xs text-[var(--text-3)] hover:text-[var(--text-1)]">
                    Show {list.length} {list.length === 1 ? "improvement" : "improvements"}
                  </button>
                ) : rows(list)}
              </section>
            );
          })
        ) : view === "unchecked" ? (
          // By area and folded: this is often a hundred rows, and rarely what someone came to do.
          <div className="divide-y divide-[var(--border-2)] rounded-[8px] border border-[var(--border-2)]">
            {[...new Set(visible.map((i) => i.category))].map((category) => {
              const list = visible.filter((i) => i.category === category);
              return (
                <details key={category} className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-medium text-[var(--text-1)] hover:bg-[var(--surface-1)] [&::-webkit-details-marker]:hidden">
                    <ChevronDownIcon aria-hidden className="h-4 w-4 shrink-0 -rotate-90 text-[var(--text-4)] transition group-open:rotate-0" />
                    {category}
                    <span className="font-mono text-xs font-normal tabular-nums text-[var(--text-3)]">{list.length}</span>
                  </summary>
                  <div className="px-3 pb-3">{rows(list)}</div>
                </details>
              );
            })}
          </div>
        ) : (
          rows(visible.slice(0, limit))
        )}

        {view !== "open" && view !== "unchecked" && visible.length > limit && (
          <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="w-full rounded-[8px] border border-[var(--border-2)] py-2 text-xs text-[var(--text-3)] hover:text-[var(--text-1)]">
            Show {Math.min(PAGE, visible.length - limit)} more of {visible.length - limit}
          </button>
        )}

        {view === "dismissed" && visible.length > 0 && (
          <p className="text-xs leading-5 text-[var(--text-3)]">
            Dismissed findings still count in the score, which measures what Pulse found, not what was decided about it.
          </p>
        )}
      </div>

      <Modal open={Boolean(dialog)} onClose={() => setDialog(null)} title={dialog?.decision === "ACCEPTED_RISK" ? "Accept the risk" : "Not a real issue"}>
        {dialog && (
          <div className="widget-body space-y-3">
            <p className="text-sm text-[var(--text-2)]">
              <span className="font-medium text-[var(--text-1)]">{dialog.issue.title}</span>
              {dialog.decision === "ACCEPTED_RISK"
                ? " moves to Dismissed for this project and stays there on later scans. Say why, so the next person can see the reasoning."
                : " moves to Dismissed for this project and stays there on later scans. Say what Pulse got wrong, so the check can be fixed."}
            </p>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              maxLength={1000}
              placeholder={dialog.decision === "ACCEPTED_RISK" ? "Why it is acceptable" : "What Pulse got wrong"}
              className="app-input w-full px-3 py-2 text-base sm:text-sm"
            />
            {dialog.decision === "ACCEPTED_RISK" && (
              <label className="block text-sm text-[var(--text-2)]">
                Bring it back to Open
                <select value={again} onChange={(e) => setAgain(e.target.value)} className="app-select app-select-chevron mt-1 w-full pr-9 text-base sm:text-sm">
                  <option value="1">In a month</option>
                  <option value="3">In 3 months</option>
                  <option value="6">In 6 months</option>
                  <option value="12">In a year</option>
                  <option value="">Only if it gets worse</option>
                </select>
              </label>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDialog(null)}>Cancel</Button>
              <Button
                variant="primary"
                disabled={busy === dialog.issue.id}
                onClick={() => {
                  const d = dialog;
                  void run(d.issue.id, async () => {
                    await decide.mutateAsync({ checkKey: d.issue.checkKeys[0]!, alsoKeys: d.issue.checkKeys.slice(1), decision: d.decision, note: note.trim() || null, reviewInMonths: d.decision === "ACCEPTED_RISK" && again ? Number(again) : null });
                    setDialog(null);
                  });
                }}
              >
                {dialog.decision === "ACCEPTED_RISK" ? "Accept risk" : "Dismiss"}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function IssueRow({ scanId, evidence, issue, expanded, onToggle, busy, canManage, canSend, target, kit, onSend, onDecide, onReopen }: {
  scanId: string;
  evidence?: ScanEvidence | null;
  issue: Issue;
  expanded: boolean;
  onToggle: () => void;
  busy: boolean;
  canManage: boolean;
  canSend: boolean;
  target: PromptTarget;
  kit: FixKit | null;
  onSend: () => void;
  onDecide: (d: FindingDecision) => void;
  onReopen: () => void;
}) {
  // The stage worth telling: a check that came back or whose task is done says more than "open".
  const f = issue.findings.find((x) => x.stage !== issue.lead.stage && x.stage !== "open") ?? issue.lead;
  const taskHref = f.task ? findingTaskHref(f.task) : null;
  const adverse = issue.view === "open" || issue.view === "in_progress" || issue.view === "dismissed";
  // "Open" needs no label of its own under a heading that already says how serious it is.
  const stage = f.stage === "open" || f.stage === "unchecked" ? null : stageLabel(f);
  const state = f.state;
  const action = taskHref
    ? <Link href={taskHref} className="whitespace-nowrap text-xs leading-6 text-[var(--brand-600)] hover:underline" title={f.task?.title}>View task</Link>
    : canManage && canSend && (f.stage === "open" || f.stage === "reopened")
      ? <Button size="xs" variant="secondary" disabled={busy} onClick={onSend}>{busy ? "Sending…" : "Send to board"}</Button>
      : null;
  return (
    <li className="px-3 py-3">
      <div className="flex items-start gap-x-2 sm:gap-x-3">
        <button type="button" onClick={onToggle} aria-expanded={expanded} className="min-w-0 flex-1 text-left">
          <span className="flex items-start gap-1.5 text-sm font-medium leading-5 text-[var(--text-1)]">
            <span className="min-w-0">{issue.title}</span>
            <ChevronDownIcon aria-hidden className={cn("mt-0.5 h-4 w-4 shrink-0 text-[var(--text-4)] transition", expanded && "rotate-180")} />
          </span>
          {!expanded && issue.view === "unchecked" && f.check.detail && (
            <span className="mt-0.5 line-clamp-2 block text-xs leading-5 text-[var(--text-3)]">{f.check.detail}</span>
          )}
          <span className="mt-1 block text-xs leading-4 text-[var(--text-3)]">
            {[
              issue.view === "unchecked" ? null : issue.category,
              adverse && issue.effort ? `${EFFORT_WORDS[issue.effort]} to fix` : null,
              adverse ? issue.owner : null,
            ].filter(Boolean).join(" · ")}
            {stage && <> · <span className={STAGE_TONE[f.stage]}>{stage}</span></>}
            {f.task?.assigneeName ? ` · ${f.task.assigneeName}` : ""}
            {adverse && <RecheckNote scanId={scanId} checkKeys={issue.checkKeys} />}
          </span>
        </button>
        {/* On a phone the button moves under the title, so the title keeps the width. */}
        <div className="hidden shrink-0 sm:block">{action}</div>
        {canManage && <IssueMenu issue={issue} onDecide={onDecide} onReopen={onReopen} />}
      </div>
      {action && <div className="mt-2 sm:hidden">{action}</div>}

      {expanded && (
        <div className="mt-3 max-w-[46rem] space-y-3 text-sm leading-6 text-[var(--text-2)]">
          {issue.why && <Part label="Why it matters">{issue.why}</Part>}
          {issue.fix && <Part label="How to fix it"><Inline text={issue.fix} /></Part>}
          {adverse && <ReadyMadeFix scanId={scanId} kit={kit} checkKeys={issue.checkKeys} />}
          {adverse && <IssueEvidence evidence={evidence} imageBase={`/api/pulse/scans/${scanId}/images`} checkKeys={issue.checkKeys} title={issue.title} />}
          <div>
            <p className="widget-data-label">{issue.view === "fixed" ? "What Pulse sees now" : "What Pulse saw"}</p>
            <div className="mt-1 space-y-2">
              {issue.findings.map((x) => (
                <div key={x.check.checkKey}>
                  <p>
                    {issue.findings.length > 1 && <span className="font-medium text-[var(--text-1)]">{x.check.label}: </span>}
                    {x.check.detail ?? "No further detail."}
                  </p>
                  {/* The places are listed above, so the raw version would only repeat them. */}
                  {x.check.evidence && itemsFor(evidence, [x.check.checkKey]).length === 0 && (
                    <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-[6px] bg-[var(--surface-1)] p-2 font-mono text-[11px] leading-5 text-[var(--text-3)]">{x.check.evidence}</pre>
                  )}
                </div>
              ))}
            </div>
          </div>
          {state?.decision && (
            <p className="text-xs text-[var(--text-3)]">
              {state.decision === "ACCEPTED_RISK" ? "Risk accepted" : "Marked not a real issue"}
              {state.decidedByName ? ` by ${state.decidedByName}` : ""}
              {state.decidedAt ? `, ${formatRelative(state.decidedAt)}` : ""}
              {state.note ? `: "${state.note}"` : "."}
              {state.reviewAt && !f.reopened && ` Comes back on ${new Date(state.reviewAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`}
              {f.reopened && ` Back in Open because ${REOPEN_REASON[f.reopened]}.`}
            </p>
          )}
          {adverse && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <CopyPromptButton build={() => issuePrompt(issue, target, kit)} />
              {canManage && (target.inputUrl || target.inputGithubRepo) && <CheckAgain scanId={scanId} checkKeys={issue.checkKeys} />}
              <span className="font-mono text-[10px] text-[var(--text-4)]">
                {issue.checkKeys.join(", ")}
                {issue.standards > 0 ? ` · also fails ${issue.standards} ${issue.standards === 1 ? "standards control" : "standards controls"}` : ""}
              </span>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function Part({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="widget-data-label">{label}</p>
      <p className="mt-1">{children}</p>
    </div>
  );
}

/** Backticked code in guidance, set in mono. Nothing else is interpreted. */
function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/g).map((part, i) =>
        part.startsWith("`") && part.endsWith("`") && part.length > 2
          ? <code key={i} className="break-words rounded-[4px] bg-[var(--surface-1)] px-1 py-0.5 font-mono text-[12px] text-[var(--text-1)]">{part.slice(1, -1)}</code>
          : part)}
    </>
  );
}

const REOPEN_REASON: Record<ReopenReason, string> = {
  due: "the date to look again has come",
  returned: "a later scan passed this check and it is failing again",
  worse: "it was a warning then and is a failure now",
  changed: "what Pulse found has changed since",
};

const EMPTY: Record<FindingView, string> = {
  open: "Nothing open. Every failing or warning check is on the board, fixed or dismissed.",
  in_progress: "Nothing has been sent to the board yet.",
  fixed: "Nothing fixed since the last scan yet. A finding moves here when a later scan passes it.",
  dismissed: "Nothing dismissed.",
  unchecked: "Pulse could check everything it looked at.",
};

function IssueMenu({ issue, onDecide, onReopen }: { issue: Issue; onDecide: (d: FindingDecision) => void; onReopen: () => void }) {
  const adverse = issue.view === "open" || issue.view === "in_progress";
  const dismissed = issue.view === "dismissed";
  if (!adverse && !dismissed) return null;
  return (
    <Menu>
      <MenuButton aria-label={`More actions for ${issue.title}`} className="rounded-[6px] p-1 text-[var(--text-3)] hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]">
        <EllipsisHorizontalIcon className="h-4 w-4" />
      </MenuButton>
      <MenuItems anchor="bottom end" className={cn(menuPanel, "min-w-[12rem]")}>
        {adverse && (
          <>
            <MenuItem><button type="button" className={menuItem} onClick={() => onDecide("ACCEPTED_RISK")}>Accept the risk…</button></MenuItem>
            <MenuItem><button type="button" className={menuItem} onClick={() => onDecide("FALSE_POSITIVE")}>Not a real issue…</button></MenuItem>
          </>
        )}
        {dismissed && (
          <MenuItem><button type="button" className={menuItem} onClick={onReopen}>Reopen</button></MenuItem>
        )}
      </MenuItems>
    </Menu>
  );
}
