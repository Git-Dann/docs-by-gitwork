"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ClipboardDocumentCheckIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { gateTarget, gateWorkflow, type GateBar, type GateMoment } from "@/lib/pulse-gate-workflow";

/**
 * A project's deploy gate: the workflow to paste into its repository so every deploy is checked,
 * and stopped when it made something worse. Nothing here calls Pulse; the file does, from CI.
 */
export function PulseDeployGate({ projectKey, num }: { projectKey: string; num: string }) {
  const target = gateTarget(projectKey);
  const [moment, setMoment] = useState<GateMoment>("deploy");
  const [bar, setBar] = useState<GateBar>("new");
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => setOrigin(window.location.origin), []);
  if (!target) return null;
  const file = gateWorkflow(target, origin, moment, bar);

  async function copy() {
    try {
      await navigator.clipboard.writeText(file);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
    setTimeout(() => setCopied("idle"), 2200);
  }

  return (
    <div className="widget-card">
      <div className="widget-header"><span className="widget-header-label">{`${num} // CHECK EVERY DEPLOY`}</span></div>
      <div className="widget-body space-y-4">
        <p className="max-w-[72ch] text-sm leading-6 text-[var(--text-2)]">
          Add this to the project&apos;s repository and GitHub runs Pulse on each {target.site && moment === "deploy" ? "deploy" : "push to main"}. {bar === "new"
            ? "It fails only when the change made something worse than the last scan here, so an older problem never holds up a release."
            : "It fails when Pulse would not release the product as it stands, whoever caused the problem."}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          {target.site && (
            <label className="text-xs text-[var(--text-3)]">
              Run it
              <select value={moment} onChange={(e) => setMoment(e.target.value as GateMoment)} className="app-select mt-1 block min-w-[220px]">
                <option value="deploy">When a deploy finishes</option>
                <option value="main">On a push to main</option>
              </select>
            </label>
          )}
          <label className="text-xs text-[var(--text-3)]">
            Fail when
            <select value={bar} onChange={(e) => setBar(e.target.value as GateBar)} className="app-select mt-1 block min-w-[220px]">
              <option value="new">The change made something worse</option>
              <option value="decision">The product isn&apos;t ready to release</option>
            </select>
          </label>
        </div>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-6 text-[var(--text-2)]">
          <li>Make a key in <Link href="/app/settings/developer" className="text-[var(--brand-600)] hover:underline">Settings → API</Link> and save it in the repository as the secret <code className="font-mono text-xs">PULSE_API_KEY</code>.</li>
          <li>Save this as <code className="font-mono text-xs">.github/workflows/pulse.yml</code>.</li>
        </ol>
        <div className="space-y-2">
          <pre className="max-h-[420px] overflow-auto rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-3 font-mono text-xs leading-5 text-[var(--text-1)] [font-variant-ligatures:none]"><code>{file}</code></pre>
          <Button size="sm" variant="secondary" onClick={() => void copy()} leadingIcon={copied === "copied" ? <ClipboardDocumentCheckIcon className="h-4 w-4" /> : <ClipboardDocumentIcon className="h-4 w-4" />}>
            {copied === "copied" ? "Copied" : copied === "failed" ? "Couldn't copy" : "Copy the file"}
          </Button>
        </div>
        <p className="max-w-[72ch] text-xs leading-5 text-[var(--text-3)]">
          {target.site && moment === "deploy" ? "Vercel, Netlify, Cloudflare Pages and Render tell GitHub when a deploy finishes. A preview behind a login can't be read, and the gate says so rather than passing it. " : target.site ? "A push to main starts this straight away, so it reads whatever is live at that moment. " : "Pulse reads the code on the default branch. "}
          The run&apos;s summary lists what is new and what got fixed.
        </p>
      </div>
    </div>
  );
}
