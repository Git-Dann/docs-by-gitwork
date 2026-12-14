"use client";

/**
 * A shared Press document, read-only, on its share page (§338).
 *
 * The .docx is drawn by the same editor Press uses, with every editing control hidden, so the
 * client sees exactly the pages that were written: the cover, the running header and footer, the
 * tables. Each drawn page is tagged `data-doc-section="page-N"`, which is what lets the share
 * page's tracker time each page and attribute each link click to the page it sat on. Pages are
 * drawn after the file loads and can be redrawn (a resize re-flows them), so the tagging runs
 * again on every change and tells the tracker to look again.
 */

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import "@casualoffice/docs/styles.css";
import { SECTIONS_CHANGED_EVENT } from "./view-beacon";

const EDITOR_THEME_KEY = "casual-editor:color-theme";

const DocxEditor = dynamic(() => import("@casualoffice/docs").then((m) => ({ default: m.DocxEditor })), {
  ssr: false,
  loading: () => <ViewerMessage>Loading the document…</ViewerMessage>,
});

function ViewerMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center p-10">
      <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--text-4)]">{children}</p>
    </div>
  );
}

/** Tag every drawn page with its page number. Returns whether anything changed. */
export function tagPages(container: ParentNode): boolean {
  let changed = false;
  for (const page of Array.from(container.querySelectorAll<HTMLElement>(".layout-page[data-page-number]"))) {
    const key = `page-${page.dataset.pageNumber}`;
    if (page.getAttribute("data-doc-section") === key) continue;
    page.setAttribute("data-doc-section", key);
    page.setAttribute("data-doc-section-title", `Page ${page.dataset.pageNumber}`);
    changed = true;
  }
  return changed;
}

export function PressShareViewer({ token }: { token: string }) {
  const [buffer, setBuffer] = useState<ArrayBuffer | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const observerRef = useRef<MutationObserver | null>(null);

  useEffect(() => {
    // A client reads the document on paper colours, whatever their editor theme was last time.
    try {
      window.localStorage.setItem(EDITOR_THEME_KEY, "light");
    } catch {
      // Blocked storage only costs the theme.
    }
    setReady(true);
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/docs/${token}/file`);
        if (!response.ok) throw new Error(String(response.status));
        const bytes = await response.arrayBuffer();
        if (!cancelled) setBuffer(bytes);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      observerRef.current?.disconnect();
    };
  }, [token]);

  const onDomReady = useCallback((context: { pagesContainer: HTMLElement }) => {
    observerRef.current?.disconnect();
    const container = context.pagesContainer;
    const retag = () => {
      if (tagPages(container)) window.dispatchEvent(new Event(SECTIONS_CHANGED_EVENT));
    };
    retag();
    const observer = new MutationObserver(retag);
    observer.observe(container, { childList: true, subtree: true });
    observerRef.current = observer;
  }, []);

  if (failed) return <ViewerMessage>This document could not be loaded.</ViewerMessage>;
  if (!ready || !buffer) return <ViewerMessage>Loading the document…</ViewerMessage>;

  return (
    <div className="press-share-viewer h-[calc(100dvh-64px)] w-full">
      <DocxEditor
        documentBuffer={buffer}
        readOnly
        showToolbar={false}
        showStatusBar={false}
        showRuler={false}
        showVerticalRuler={false}
        showPanelRail={false}
        showZoomControl={false}
        showOutlineButton={false}
        showPrintButton={false}
        onRenderedDomContextReady={onDomReady}
      />
    </div>
  );
}
