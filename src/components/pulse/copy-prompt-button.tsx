"use client";

import { useState } from "react";
import { ClipboardDocumentCheckIcon, SparklesIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";

/**
 * Copies a ready-made prompt for a coding agent. The text is built on click, so a page with
 * sixty issues does not build sixty prompts to render. If the browser refuses the clipboard
 * (an insecure origin, a denied permission) it says so instead of claiming it copied.
 */
export function CopyPromptButton({ build, label = "Copy fix prompt", size = "xs", variant = "secondary" }: {
  build: () => string;
  label?: string;
  size?: "xs" | "sm";
  variant?: "primary" | "secondary";
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(build());
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2200);
  }
  const Icon = state === "copied" ? ClipboardDocumentCheckIcon : SparklesIcon;
  return (
    <Button
      size={size}
      variant={variant}
      onClick={() => void copy()}
      title="Paste it into Claude Code, Cursor, Lovable or any coding agent"
      leadingIcon={<Icon className="h-3.5 w-3.5" />}
    >
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : label}</span>
    </Button>
  );
}
