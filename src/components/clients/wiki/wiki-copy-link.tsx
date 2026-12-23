"use client";

/**
 * "Copy link" for a client's wiki (§399): every page of the wiki, a page in Pages, and a heading
 * on one. The link is `/wiki/<client>?section=…` (src/lib/wiki-forward.ts), the same from the
 * team's wiki and the client's, and it opens on that place for whoever follows it: a Gitwork
 * login in Portal, a client user on their own copy, anyone else after signing in. No share token
 * goes in it, so it is safe to paste in Slack or an email.
 */

import { useState } from "react";
import { CheckIcon, LinkIcon } from "@heroicons/react/24/outline";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/format";

export async function copyWikiLink(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    // The clipboard API is refused in some embedded and older browsers: the old way still works there.
    try {
      const field = document.createElement("textarea");
      field.value = url;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      const ok = document.execCommand("copy");
      field.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** Copy a link, with the toast that says what it does. Returns whether it worked. */
export function useCopyWikiLink() {
  const toast = useToast();
  return async (url: string, note = "It opens here for anyone who can sign in to this wiki.") => {
    if (await copyWikiLink(url)) {
      toast.success("Link copied", note);
      return true;
    }
    toast.error("Couldn't copy the link", url);
    return false;
  };
}

/** The labelled button: "Copy link", ticking to "Copied" for a moment. */
export function WikiCopyLinkButton({
  url,
  note,
  title = "Copy a link that opens on this page",
  className,
}: {
  /** Built when clicked, so it carries where the reader is at that moment. */
  url: () => string;
  note?: string;
  title?: string;
  className?: string;
}) {
  const copy = useCopyWikiLink();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={cn("app-button app-button-secondary app-button-sm inline-flex items-center gap-1.5", className)}
      title={title}
      aria-label={copied ? "Link copied" : "Copy link"}
      onClick={async () => {
        if (!(await copy(url(), note))) return;
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      }}
      data-wiki-copy-link
    >
      {copied ? <CheckIcon className="h-4 w-4 text-[var(--success-text)]" /> : <LinkIcon className="h-4 w-4" />}
      {/* The icon alone on a phone, where the label crowded the page's title. */}
      <span className="hidden sm:inline">{copied ? "Copied" : "Copy link"}</span>
    </button>
  );
}

/**
 * The small link after a heading on a Page. Shown when the heading is pointed at or the button
 * has focus, and always on a touch screen, where nothing is ever pointed at.
 */
export function WikiHeadingLink({ label, onCopy }: { label: string; onCopy: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        // Inside an FAQ question this sits in its <summary>: copying must not fold it open or shut.
        e.preventDefault();
        e.stopPropagation();
        onCopy();
      }}
      aria-label={`Copy a link to “${label}”`}
      title="Copy a link to this section"
      className="ml-1.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] align-middle text-[var(--text-4)] opacity-0 transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)] focus-visible:opacity-100 group-hover/h:opacity-100 [@media(hover:none)]:opacity-100"
      data-wiki-heading-link
    >
      <LinkIcon className="h-3.5 w-3.5" />
    </button>
  );
}
