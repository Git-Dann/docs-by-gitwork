"use client";

/**
 * Walks someone through posting (§451). Pressing "Open in LinkedIn" has already opened it with the
 * words in and put the image on the clipboard; this is what they find when they come back: what to
 * do next, the first comment ready to copy, and one button that says it's done. Nothing here posts.
 */

import { useState, type ReactNode } from "react";
import { ArrowDownTrayIcon, ArrowTopRightOnSquareIcon, CheckIcon, ClipboardDocumentIcon, ExclamationTriangleIcon, PhotoIcon, ShareIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/format";
import type { SocialPostFields } from "@/types/social";
import { plainHead } from "./draw";
import { linkedInUrl, pagesOf, type PostActions, type Sent } from "./post-actions";

export function PostGuide({
  post,
  sent,
  sharing,
  actions,
  onShare,
  onDone,
  onClose,
}: {
  post: SocialPostFields;
  /** What is ready for LinkedIn. Null while the image is still being made. */
  sent: Sent | null;
  /** Through the phone's share sheet, rather than a new tab. */
  sharing: boolean;
  actions: PostActions;
  onShare: () => void;
  onDone: () => Promise<void>;
  onClose: () => void;
}) {
  const [commented, setCommented] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const run = (id: string, f: () => Promise<unknown>) => async () => {
    setBusy(id);
    try {
      await f();
    } finally {
      setBusy(null);
    }
  };
  const carousel = pagesOf(post).length > 1;
  const paste = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘V" : "Ctrl+V";
  const title = plainHead(post.slides[0].head);

  const steps: { title: string; done?: boolean; body: ReactNode }[] = [];
  if (sharing) {
    steps.push({
      title: !sent ? "Getting it ready…" : sent.shared ? "Finish it in LinkedIn" : "Share it, and pick LinkedIn",
      done: !!sent?.shared,
      body: (
        <>
          <p>The words are copied too. If LinkedIn opens without them, press and hold, then paste.</p>
          <Row>
            <Button size="xs" variant={sent && !sent.shared ? "primary" : "secondary"} leadingIcon={<ShareIcon className="size-4" />} loading={!sent} onClick={onShare}>
              {sent?.shared ? "Share again" : "Share"}
            </Button>
            <CopyWords post={post} actions={actions} />
          </Row>
        </>
      ),
    });
  } else {
    steps.push({
      title: !sent ? "Opening LinkedIn…" : sent.opened ? "Your words are in LinkedIn" : "Open LinkedIn",
      done: !!sent?.opened,
      body: (
        <>
          {sent && !sent.opened ? <p>Your browser stopped the new tab. This opens it with your words in the box.</p> : null}
          <Row>
            <a href={linkedInUrl(post.text)} target="_blank" rel="noopener noreferrer" className={cn("app-button app-button-xs", sent && !sent.opened ? "app-button-primary" : "app-button-secondary")}>
              <ArrowTopRightOnSquareIcon className="size-4" aria-hidden />
              {sent && !sent.opened ? "Open LinkedIn" : "Open it again"}
            </a>
            <CopyWords post={post} actions={actions} />
          </Row>
        </>
      ),
    });
    steps.push({
      title: !sent ? "Getting the image ready…" : carousel ? "Add the carousel" : sent.image === "copied" ? "Paste the image" : "Add the image",
      body: carousel ? (
        <>
          <p>
            {sent?.image === "none" ? "The PDF couldn't be made just then. Download it here first. " : "It's a PDF in your downloads. "}
            In LinkedIn press +, then the document button, and choose it. When it asks for a title, use the headline.
          </p>
          <Row>
            <Button size="xs" leadingIcon={<ArrowDownTrayIcon className="size-4" />} loading={busy === "pdf"} onClick={run("pdf", () => actions.downloadPdf(post))}>
              {sent?.image === "none" ? "Download" : "Download again"}
            </Button>
            {title ? (
              <Button size="xs" leadingIcon={<ClipboardDocumentIcon className="size-4" />} onClick={() => actions.copyText(title, "Title")}>
                Copy title
              </Button>
            ) : null}
          </Row>
        </>
      ) : (
        <>
          <p>
            {sent?.image === "none"
              ? "The image couldn't be made just then. Copy it here, then paste it into the post."
              : sent?.image === "file"
                ? "It's in your downloads. Add it with LinkedIn's photo button."
                : `It's copied. Click in the post and press ${paste}.`}
          </p>
          <Row>
            <Button size="xs" leadingIcon={<PhotoIcon className="size-4" />} loading={busy === "image"} onClick={run("image", () => actions.copyImage(post, 0))}>
              Copy image
            </Button>
            <Button size="xs" leadingIcon={<ArrowDownTrayIcon className="size-4" />} loading={busy === "down"} onClick={run("down", () => actions.downloadImage(post, 0))}>
              Download
            </Button>
          </Row>
        </>
      ),
    });
  }
  if (post.comment.trim()) {
    steps.push({
      title: "Press Post, then add the first comment",
      done: commented,
      body: (
        <>
          <p className="rounded-[6px] bg-[var(--surface-1)] p-2.5 text-[var(--text-1)] [overflow-wrap:anywhere]">{post.comment}</p>
          <Row>
            <Button
              size="xs"
              leadingIcon={<ClipboardDocumentIcon className="size-4" />}
              onClick={async () => {
                await actions.copyText(post.comment, "First comment");
                setCommented(true);
              }}
            >
              Copy comment
            </Button>
          </Row>
        </>
      ),
    });
  }

  return (
    <Modal open onClose={onClose} title={sharing ? "Share your post" : "Post it on LinkedIn"} panelClassName="w-full max-w-lg">
      <div className="space-y-5 p-4 sm:p-5">
        {post.check ? (
          <p className="flex gap-2 rounded-[6px] bg-[var(--warning-50)] p-3 text-sm leading-relaxed text-[var(--text-1)]">
            <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-[var(--warning-text)]" aria-hidden />
            <span>
              <strong className="font-semibold">Before you press Post:</strong> {post.check}
            </span>
          </p>
        ) : null}
        <ol className="space-y-5">
          {steps.map((s, i) => (
            <li key={i} className="flex gap-3">
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                  s.done ? "bg-[var(--success-50)] text-[var(--success-text)]" : "bg-[var(--surface-2)] text-[var(--text-2)]",
                )}
              >
                {s.done ? <CheckIcon className="size-4" aria-label="Done" /> : i + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-2 text-sm leading-relaxed text-[var(--text-2)]">
                <h3 className="font-semibold text-[var(--text-1)]">{s.title}</h3>
                {s.body}
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-1)] p-4">
        <Button onClick={onClose}>Not yet</Button>
        <Button variant="primary" leadingIcon={<CheckIcon className="size-4" />} loading={busy === "done"} onClick={run("done", onDone)}>
          I&apos;ve posted it
        </Button>
      </div>
    </Modal>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}

function CopyWords({ post, actions }: { post: SocialPostFields; actions: PostActions }) {
  return (
    <Button size="xs" leadingIcon={<ClipboardDocumentIcon className="size-4" />} onClick={() => actions.copyText(post.text, "Post")}>
      Copy post
    </Button>
  );
}
