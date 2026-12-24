"use client";

import { useMemo, useState } from "react";
import { ArrowDownTrayIcon, ChevronDownIcon, ClipboardDocumentIcon, WrenchScrewdriverIcon } from "@heroicons/react/20/solid";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { usePulseFixFacts, usePulseFixStack } from "@/hooks/use-pulse";
import { cn } from "@/lib/format";
import { STACKS, buildFixKit, fixesFor, kitFiles, type DnsRecord, type FixFile, type FixKit, type ReadyFix, type StackId } from "@/lib/pulse-fix-kit";
import { isCommand, kitBundle } from "@/lib/pulse-fix-kit/bundle";
import type { PromptTarget } from "@/lib/pulse-fix-prompt";
import type { PulseScanCheckRecord } from "@/types/pulse";

/**
 * Ready-made fixes: the file, header or DNS record itself, written from what the scan measured
 * (src/lib/pulse-fix-kit). No AI. Only shown to someone who can open the scan, never on the
 * public report, because a kit can hold the product's own files.
 */

/** The kit for a scan, or null until its facts have loaded. An older scan has fewer facts and gets a shorter kit. */
export function useFixKit(scanId: string, checks: PulseScanCheckRecord[], target: PromptTarget): FixKit | null {
  const { data, isPending } = usePulseFixFacts(scanId);
  const { stack } = usePulseFixStack(scanId);
  // By field: the target is a new object on every render, and the kit is not free to build.
  const { projectName, inputUrl, inputGithubRepo, techStack } = target;
  return useMemo(
    () => (isPending ? null : buildFixKit({ projectName, inputUrl, inputGithubRepo, techStack, checks, facts: data?.facts ?? null }, { stack: stack ?? undefined })),
    [isPending, data, checks, projectName, inputUrl, inputGithubRepo, techStack, stack],
  );
}

function CopyText({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try { await navigator.clipboard.writeText(text); setState("copied"); } catch { setState("failed"); }
    setTimeout(() => setState("idle"), 2000);
  }
  return (
    <Button size="xs" variant="secondary" onClick={() => void copy()} leadingIcon={<ClipboardDocumentIcon className="h-3.5 w-3.5" />}>
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : label}</span>
    </Button>
  );
}

function StackSwitch({ scanId, stacks, value }: { scanId: string; stacks: StackId[]; value: StackId }) {
  const { setStack } = usePulseFixStack(scanId);
  if (stacks.length < 2) return <span className="text-xs text-[var(--text-3)]">For {STACKS[value]}</span>;
  return (
    <label className="flex items-center gap-1.5 text-xs text-[var(--text-3)]">
      For
      <select value={value} onChange={(e) => setStack(e.target.value as StackId)} className="app-select-compact max-w-[11rem]">
        {stacks.map((s) => <option key={s} value={s}>{STACKS[s]}</option>)}
      </select>
    </label>
  );
}

const MODE_WORDS: Record<FixFile["mode"], string> = { create: "New file", merge: "Add to your file", replace: "Your file, changed" };

function Code({ file, before }: { file: FixFile; before?: string }) {
  // A content security policy is one line of several hundred characters: fold it so it can be read.
  const long = file.content.split("\n").some((l) => l.length > 160);
  const old = before === undefined ? null : new Set(before.split("\n"));
  return (
    <div className="overflow-hidden rounded-[8px] border border-[var(--border-2)]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-[var(--border-2)] bg-[var(--surface-1)] px-2.5 py-1.5">
        <span className="min-w-0 break-all font-mono text-[12px] text-[var(--text-1)]">{file.path}</span>
        <span className="text-xs text-[var(--text-3)]">{MODE_WORDS[file.mode]}</span>
        <span className="ml-auto"><CopyText text={file.content} /></span>
      </div>
      {file.note && <p className="border-b border-[var(--border-2)] px-2.5 py-1.5 text-xs leading-5 text-[var(--text-3)]">{file.note}{old ? " New lines are marked." : ""}</p>}
      <pre tabIndex={0} aria-label={file.path} className={cn("max-h-80 overflow-auto p-2.5 font-mono text-[12px] leading-5 text-[var(--text-1)]", long && "whitespace-pre-wrap [overflow-wrap:anywhere]")}>
        {old
          ? file.content.split("\n").map((line, i) => (
            <span key={i} className={cn("block min-w-fit whitespace-pre", line && !old.has(line) && "bg-[color-mix(in_srgb,var(--success-500)_16%,transparent)]")}>{line || " "}</span>
          ))
          : file.content}
      </pre>
    </div>
  );
}

function DnsTable({ records }: { records: DnsRecord[] }) {
  return (
    <div className="overflow-x-auto rounded-[8px] border border-[var(--border-2)]">
      <table className="w-full min-w-[34rem] text-left text-xs">
        <thead className="bg-[var(--surface-1)] text-[var(--text-3)]">
          <tr>{["Type", "Name", "Value", ""].map((h, i) => <th key={i} scope="col" className="px-2.5 py-1.5 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-2)]">
          {records.map((r) => (
            <tr key={`${r.type}${r.name}${r.value}`} className="align-top">
              <td className="px-2.5 py-2 font-mono text-[var(--text-1)]">{r.type}</td>
              <td className="break-all px-2.5 py-2 font-mono text-[var(--text-1)]">{r.name}</td>
              <td className="min-w-[14rem] px-2.5 py-2">
                <p className="break-all font-mono text-[var(--text-1)]">{r.value}</p>
                {r.replaces && <p className="mt-1 break-all text-[var(--text-3)]">Replaces <span className="whitespace-pre-line font-mono">{r.replaces}</span></p>}
              </td>
              <td className="px-2.5 py-2 text-right"><CopyText text={r.value} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Lines({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-medium text-[var(--text-1)]">{label}</p>
      <ul className="mt-1 list-disc space-y-1 pl-4 text-xs leading-5 text-[var(--text-2)]">
        {items.map((s) => <li key={s} className="whitespace-pre-line break-words">{s}</li>)}
      </ul>
    </div>
  );
}

function FixBody({ kit, fix }: { kit: FixKit; fix: ReadyFix }) {
  return (
    <div className="space-y-3">
      {fix.files.map((f) => <Code key={f.path} file={f} before={f.mode === "replace" ? kit.scan.facts?.repo?.files.find((x) => x.path === f.path)?.text : undefined} />)}
      {fix.dns.length > 0 && <DnsTable records={fix.dns} />}
      {fix.caution && <p className="rounded-[6px] bg-[var(--surface-1)] px-2.5 py-2 text-xs leading-5 text-[var(--text-1)]"><span className="font-semibold text-[var(--warning-text)]">Careful. </span>{fix.caution}</p>}
      {fix.steps.length > 0 && (
        <div>
          <p className="text-xs font-medium text-[var(--text-1)]">What to do</p>
          <ol className="mt-1 list-decimal space-y-1 pl-4 text-xs leading-5 text-[var(--text-2)]">
            {fix.steps.map((s) => <li key={s} className="whitespace-pre-line break-words">{s}</li>)}
          </ol>
        </div>
      )}
      <Lines label="Check first" items={fix.mustCheck} />
      <div>
        <p className="text-xs font-medium text-[var(--text-1)]">To confirm it worked</p>
        {fix.verify.map((v) => isCommand(v)
          ? <pre key={v} tabIndex={0} aria-label="Command to confirm the fix" className="mt-1 overflow-x-auto rounded-[6px] bg-[var(--surface-1)] px-2.5 py-1.5 font-mono text-[12px] leading-5 text-[var(--text-2)]">{v}</pre>
          : <p key={v} className="mt-1 text-xs leading-5 text-[var(--text-2)]">{v}</p>)}
      </div>
    </div>
  );
}

const Confidence = ({ fix }: { fix: ReadyFix }) => (
  <span className={cn("shrink-0 rounded-[4px] border border-[var(--border-2)] px-2 py-0.5 text-[11px] font-semibold uppercase", fix.confidence === "ready" ? "text-[var(--success-text)]" : "text-[var(--warning-text)]")}>
    {fix.confidence === "ready" ? "Ready" : "Check first"}
  </span>
);

/** On an issue: the fix or fixes Pulse has written for it. Nothing when it has none. */
export function ReadyMadeFix({ scanId, kit, checkKeys }: { scanId: string; kit: FixKit | null; checkKeys: string[] }) {
  const fixes = fixesFor(kit, checkKeys);
  if (!kit || fixes.length === 0) return null;
  return (
    <section aria-label="Ready-made fix" className="space-y-3">
      {fixes.map((fix) => (
        <div key={fix.id} className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <p className="widget-data-label">Ready-made fix</p>
            <Confidence fix={fix} />
            {fix.stack && <span className="ml-auto"><StackSwitch scanId={scanId} stacks={fix.stacks} value={fix.stack} /></span>}
          </div>
          <p className="text-sm font-medium leading-5 text-[var(--text-1)]">{fix.title}</p>
          <FixBody kit={kit} fix={fix} />
        </div>
      ))}
    </section>
  );
}

async function downloadKit(kit: FixKit) {
  const { strToU8, zipSync } = await import("fflate");
  const zip = zipSync(Object.fromEntries(Object.entries(kitBundle(kit)).map(([path, text]) => [path, strToU8(text)])));
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([zip as BlobPart], { type: "application/zip" }));
  link.download = `${kit.scan.projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "pulse"}-fix-kit.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** "Fix kit": every ready-made fix for the scan in one list, and as a download. */
export function FixKitButton({ scanId, kit }: { scanId: string; kit: FixKit | null }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!kit || kit.fixes.length === 0) return null;
  const files = open ? kitFiles(kit).length : 0;
  const records = kit.fixes.reduce((n, f) => n + f.dns.length, 0);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)} leadingIcon={<WrenchScrewdriverIcon className="h-3.5 w-3.5" />}>
        Fix kit ({kit.fixes.length})
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Fix kit" panelClassName="w-full max-w-3xl">
        <div className="widget-body max-h-[78vh] space-y-4 overflow-y-auto">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="min-w-[15rem] flex-1 text-sm leading-6 text-[var(--text-2)]">
              Pulse wrote these from what it measured in this scan. No AI was used. Work from the top, and release and check one group at a time.
            </p>
            <Button size="sm" variant="primary" leadingIcon={<ArrowDownTrayIcon className="h-3.5 w-3.5" />} onClick={() => { setError(null); downloadKit(kit).catch(() => setError("The download could not be made. Try again.")); }}>
              Download all (.zip)
            </Button>
          </div>
          {error && <p role="alert" className="text-xs text-[var(--danger-500)]">{error}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-3)]">
            <span>
              {files} {files === 1 ? "file" : "files"}{records > 0 ? `, ${records} DNS ${records === 1 ? "record" : "records"}` : ""}. Fixes that share a file are already in it together in the download.
            </span>
            {kit.stacks.length > 0 && <StackSwitch scanId={scanId} stacks={kit.stacks} value={kit.stack} />}
          </div>
          {!kit.complete && (
            <p className="rounded-[6px] bg-[var(--surface-1)] px-2.5 py-2 text-xs leading-5 text-[var(--text-2)]">
              This scan is from before Pulse kept what most fixes are written from. Scan again to get the rest, such as DNS records and a content security policy.
            </p>
          )}
          <div className="divide-y divide-[var(--border-2)] rounded-[8px] border border-[var(--border-2)]">
            {kit.fixes.map((fix) => (
              <details key={fix.id} className="group">
                <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm hover:bg-[var(--surface-1)] [&::-webkit-details-marker]:hidden">
                  <ChevronDownIcon aria-hidden className="h-4 w-4 shrink-0 -rotate-90 text-[var(--text-4)] transition group-open:rotate-0" />
                  <span className="min-w-0 flex-1 font-medium leading-5 text-[var(--text-1)]">{fix.title}</span>
                  <Confidence fix={fix} />
                </summary>
                <div className="space-y-3 px-3 pb-4 pt-1">
                  <p className="text-sm leading-6 text-[var(--text-2)]">{fix.why}</p>
                  <FixBody kit={kit} fix={fix} />
                </div>
              </details>
            ))}
          </div>
        </div>
      </Modal>
    </>
  );
}
