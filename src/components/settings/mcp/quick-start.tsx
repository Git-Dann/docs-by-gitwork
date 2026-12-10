"use client";

// Settings → MCP → Quick start: three steps to connect Claude, one line each.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import type { McpSetupContext } from "@/hooks/use-mcp";

const CLAUDE_CONNECTORS_URL = "https://claude.ai/settings/connectors";

export function QuickStart({ setup }: { setup: McpSetupContext }) {
  return (
    <div className="space-y-4">
      <ol className="space-y-4">
        <Step n={1} title="Open Claude connectors">
          <p className="text-sm text-[var(--text-2)]">In claude.ai: Settings → Connectors → Add custom connector.</p>
          <a
            href={CLAUDE_CONNECTORS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="app-button app-button-primary app-button-sm mt-2"
          >
            Open Claude connectors ↗
          </a>
        </Step>

        <Step n={2} title="Paste this URL">
          <CopyBlock value={setup.mcpUrl} label="Copy the connector URL" />
        </Step>

        <Step n={3} title="Approve the Foundry sign-in">
          <p className="text-sm text-[var(--text-2)]">Claude opens it for you. The connection then shows below.</p>
        </Step>
      </ol>

      <details>
        <summary className="cursor-pointer text-sm font-medium text-[var(--text-2)] hover:text-[var(--text-1)]">
          Using Claude Desktop or Claude Code?
        </summary>
        <div className="mt-3 space-y-3">
          <div>
            <p className="app-field-label">Claude Code</p>
            <CopyBlock value={setup.claudeCodeSnippet} label="Copy the Claude Code command" mono />
          </div>
          <div>
            <p className="app-field-label">Claude Desktop config</p>
            <CopyBlock value={setup.claudeDesktopSnippet} label="Copy the Claude Desktop config" mono />
          </div>
        </div>
      </details>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--brand-50)] text-[12px] font-semibold text-[var(--brand-700)]">
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-[var(--text-1)]">{title}</p>
        <div className="mt-1">{children}</div>
      </div>
    </li>
  );
}

function CopyBlock({ value, label, mono = false }: { value: string; label: string; mono?: boolean }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy", "Select the text and copy it yourself.");
    }
  };
  return (
    <div className="flex items-start gap-2">
      <pre
        className={`min-w-0 flex-1 overflow-x-auto rounded-md border border-[var(--border-1)] bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--text-1)] ${mono ? "font-mono" : ""}`}
      >
        {value}
      </pre>
      <Button variant="secondary" size="sm" onClick={onCopy} aria-label={label}>
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}
