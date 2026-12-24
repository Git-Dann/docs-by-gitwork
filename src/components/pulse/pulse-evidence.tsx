"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, MagnifyingGlassPlusIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/format";
import { cropAround, itemsFor, markOn, shotName, shotsWith } from "@/lib/pulse-evidence";
import type { EvidenceItem, EvidenceMark, EvidenceShot, ScanEvidence } from "@/types/pulse-evidence";

/**
 * The pictures a scan took, with the problems outlined on them. The outlines are drawn here from
 * the stored boxes, never into the picture, so one picture serves every finding.
 */

const pct = (n: number) => `${n * 100}%`;
/** Seen on any background: the outline has a light edge inside and out. */
const OUTLINE = "border-2 border-[var(--danger-500)] shadow-[0_0_0_1px_#fff,inset_0_0_0_1px_#fff]";

/** Part of a picture, around one element. An <img> rather than a CSS background, so it prints. */
export function EvidenceCrop({ imageBase, shot, mark, alt, className, eager }: { imageBase: string; shot: EvidenceShot; mark: EvidenceMark; alt: string; className?: string; eager?: boolean }) {
  const [gone, setGone] = useState(false);
  const c = cropAround(mark, shot);
  if (gone) return null;
  return (
    <span className={cn("relative block overflow-hidden rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] print:break-inside-avoid", className)} style={{ aspectRatio: `${c.w} / ${c.h}` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`${imageBase}/${shot.key}`}
        alt={alt}
        loading={eager ? "eager" : "lazy"}
        onError={() => setGone(true)}
        className="absolute max-w-none"
        style={{ width: pct(shot.width / c.w), left: pct(-c.x / c.w), top: pct(-c.y / c.h) }}
      />
      <span aria-hidden className={cn("absolute rounded-[3px]", OUTLINE)} style={{ left: pct((mark.x - 3 - c.x) / c.w), top: pct((mark.y - 3 - c.y) / c.h), width: pct((mark.w + 6) / c.w), height: pct((mark.h + 6) / c.h) }} />
    </span>
  );
}

/** Under a finding: the first place it was seen, and the way into the rest. */
export function IssueEvidence({ evidence, imageBase, checkKeys, title }: { evidence: ScanEvidence | null | undefined; imageBase: string; checkKeys: string[]; title: string }) {
  const [open, setOpen] = useState(false);
  const items = useMemo(() => itemsFor(evidence, checkKeys), [evidence, checkKeys]);
  if (!evidence || items.length === 0) return null;
  const total = Math.max(items.length, checkKeys.reduce((n, k) => n + (evidence.totals[k] ?? 0), 0));
  const first = items.find((i) => i.marks.length > 0);
  const shot = first && evidence.shots.find((s) => s.key === first.marks[0].shot);
  const words = `${total} ${total === 1 ? "place" : "places"}`;
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
      {first && shot && (
        <button type="button" onClick={() => setOpen(true)} className="block w-full shrink-0 sm:w-64" aria-label={`Open the picture: ${title}`}>
          <EvidenceCrop imageBase={imageBase} shot={shot} mark={first.marks[0]} alt="" className="w-full" />
        </button>
      )}
      <div className="min-w-0 space-y-1.5">
        <p className="text-sm leading-6 text-[var(--text-2)]">
          Seen in {words}{evidence.pages.length > 1 ? ` across ${new Set(items.map((i) => i.page)).size} of the ${evidence.pages.length} pages opened` : ""}.
          {items[0].text ? <> First: <span className="[overflow-wrap:anywhere]">“{items[0].text}”</span>, {lower(items[0].value)}</> : null}
        </p>
        <Button size="xs" variant="secondary" onClick={() => setOpen(true)}>
          <MagnifyingGlassPlusIcon aria-hidden className="h-3.5 w-3.5" /> {shot ? "Show me where" : "See the list"}
        </Button>
      </div>
      <EvidenceViewer open={open} onClose={() => setOpen(false)} title={title} evidence={evidence} imageBase={imageBase} items={items} total={total} />
    </div>
  );
}

const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** The whole picture with every place outlined and numbered, and the list beside it. */
export function EvidenceViewer({ open, onClose, title, evidence, imageBase, items, total, startShot }: {
  open: boolean;
  onClose: () => void;
  title: string;
  evidence: ScanEvidence;
  imageBase: string;
  items: EvidenceItem[];
  total?: number;
  /** Which picture to open on. Otherwise the first one with something on it. */
  startShot?: string;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} panelClassName="w-full max-w-6xl">
      <ViewerBody key={startShot ?? "first"} evidence={evidence} imageBase={imageBase} items={items} total={total ?? items.length} startShot={startShot} />
    </Modal>
  );
}

function ViewerBody({ evidence, imageBase, items, total, startShot }: { evidence: ScanEvidence; imageBase: string; items: EvidenceItem[]; total: number; startShot?: string }) {
  const shots = useMemo(() => (startShot ? evidence.shots : shotsWith(evidence, items)), [evidence, items, startShot]);
  const [shotKey, setShotKey] = useState(startShot ?? items.find((i) => i.marks.length)?.marks[0].shot ?? shots[0]?.key ?? "");
  const [at, setAt] = useState(0);
  const [gone, setGone] = useState<Record<string, boolean>>({});
  const frame = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const shot = shots.find((s) => s.key === shotKey) ?? null;
  const pages = [...new Set([...shots.map((s) => s.page), ...items.map((i) => i.page)])].sort((a, b) => a - b);
  const page = shot?.page ?? items[at]?.page ?? pages[0] ?? 0;
  const here = items.map((item, n) => ({ item, n })).filter((x) => x.item.page === page);
  const position = here.findIndex((x) => x.n === at);
  const current = position >= 0 ? items[at] : null;
  const currentMark = shot && current ? markOn(current, shot.key) : null;

  function choose(n: number) {
    setAt(n);
    const item = items[n];
    // The one chosen may only be drawn at another width: go to where it can be seen.
    if (item && item.marks.length && !item.marks.some((m) => m.shot === shotKey)) setShotKey(item.marks[0].shot);
  }
  function openShot(key: string) {
    setShotKey(key);
    const next = shots.find((s) => s.key === key);
    if (next && items[at]?.page !== next.page) {
      const n = items.findIndex((i) => i.page === next.page);
      if (n >= 0) setAt(n);
    }
  }

  // Bring the chosen place into the middle of the frame, and its row into the list.
  useEffect(() => {
    const el = frame.current;
    if (el && shot && currentMark) {
      const scale = (el.firstElementChild as HTMLElement | null)?.clientWidth ? (el.firstElementChild as HTMLElement).clientWidth / shot.width : 1;
      el.scrollTo({ top: Math.max(0, (currentMark.y + currentMark.h / 2) * scale - el.clientHeight / 2) });
    }
    const row = listRef.current?.querySelector<HTMLElement>("[aria-current=true]");
    if (row && listRef.current) listRef.current.scrollTop = Math.max(0, row.offsetTop - listRef.current.clientHeight / 2 + row.clientHeight / 2);
  }, [shot, currentMark]);

  const step = (by: number) => {
    const next = here[(position + by + here.length) % here.length];
    if (next) choose(next.n);
  };

  return (
    <div className="flex max-h-[calc(100dvh-7rem)] flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--border-2)] px-4 py-2.5">
        {pages.length > 1 && (
          <Choices label="Page" options={pages.map((p) => ({ id: String(p), label: pageName(evidence, p) }))} value={String(page)}
            onChange={(id) => { const s = shots.find((x) => String(x.page) === id && x.width === shot?.width) ?? shots.find((x) => String(x.page) === id); if (s) openShot(s.key); else { const n = items.findIndex((i) => String(i.page) === id); if (n >= 0) { setShotKey(""); setAt(n); } } }} />
        )}
        {shots.filter((s) => s.page === page).length > 0 && (
          <Choices label="Screen size" options={shots.filter((s) => s.page === page).sort((a, b) => a.width - b.width).map((s) => ({ id: s.key, label: shotName(s) }))} value={shot?.key ?? ""} onChange={openShot} />
        )}
        {here.length > 1 && (
          <span className="ml-auto inline-flex items-center gap-1 text-xs tabular-nums text-[var(--text-3)]">
            <Button size="icon-sm" variant="tertiary" aria-label="Previous place" onClick={() => step(-1)}><ChevronLeftIcon className="h-4 w-4" /></Button>
            {Math.max(0, position) + 1} of {here.length}
            <Button size="icon-sm" variant="tertiary" aria-label="Next place" onClick={() => step(1)}><ChevronRightIcon className="h-4 w-4" /></Button>
          </span>
        )}
      </div>

      <div className={cn("flex min-h-0 flex-1 flex-col lg:flex-row", !shot && "lg:block")}>
        {shot && (
          <div ref={frame} className="h-[42dvh] shrink-0 overflow-y-auto overflow-x-hidden bg-[var(--surface-2)] lg:h-[70dvh] lg:min-w-0 lg:flex-1">
            <div className="relative mx-auto w-full" style={{ maxWidth: shot.width, aspectRatio: `${shot.width} / ${shot.height}` }}>
              {gone[shot.key] ? (
                <p className="p-6 text-sm text-[var(--text-3)]">This picture is no longer kept. Pulse keeps them for the newest few scans of each site. The list is still right, and a new scan takes new pictures.</p>
              ) : (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${imageBase}/${shot.key}`} alt={`${pageName(evidence, shot.page)} at ${shot.width}px wide, as Pulse saw it`} className="absolute inset-0 h-full w-full" onError={() => setGone((g) => ({ ...g, [shot.key]: true }))} />
                  {here.map(({ item, n }) => {
                    const m = markOn(item, shot.key);
                    if (!m) return null;
                    const active = n === at;
                    return (
                      <button key={n} type="button" onClick={() => choose(n)} aria-label={`Place ${n + 1}: ${item.text || item.selector}`}
                        className={cn("absolute rounded-[3px]", OUTLINE, active ? "z-10 bg-[color-mix(in_srgb,var(--danger-500)_14%,transparent)]" : "opacity-70 hover:opacity-100")}
                        style={{ left: pct((m.x - 3) / shot.width), top: pct((m.y - 3) / shot.height), width: pct((m.w + 6) / shot.width), height: pct((m.h + 6) / shot.height) }}>
                        <span className={cn("absolute left-0 rounded-[3px] bg-[var(--danger-500)] px-1 text-[10px] font-semibold leading-4 text-white", m.y < 20 ? "top-full" : "bottom-full")}>{n + 1}</span>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        )}
        <ul ref={listRef} className="relative min-h-0 flex-1 divide-y divide-[var(--border-2)] overflow-y-auto border-t border-[var(--border-2)] lg:max-h-[70dvh] lg:border-t-0 lg:border-l lg:max-w-sm">
          {here.map(({ item, n }) => (
            <li key={n} aria-current={n === at} className={cn("px-4 py-3", n === at && "bg-[var(--surface-1)]")}>
              <button type="button" onClick={() => choose(n)} className="block w-full text-left">
                <span className="flex gap-2 text-sm font-medium leading-5 text-[var(--text-1)]">
                  <span className="tabular-nums text-[var(--text-3)]">{n + 1}</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{item.text || "No visible text"}</span>
                </span>
                <span className="mt-0.5 block text-xs leading-5 text-[var(--text-2)] [overflow-wrap:anywhere]">{item.value}</span>
              </button>
              <p className="mt-1 flex items-start gap-2 font-mono text-[11px] leading-4 text-[var(--text-3)]">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.selector}</span>
                <CopySelector text={item.selector} />
              </p>
              {shot && !markOn(item, shot.key) && (
                <p className="mt-1 text-[11px] leading-4 text-[var(--text-3)]">{item.marks.length ? "Not a problem at this screen size." : "Not on the picture: it is further down the page, or not drawn when the page opens."}</p>
              )}
            </li>
          ))}
          {here.length === 0 && <li className="px-4 py-3 text-sm text-[var(--text-3)]">Pulse outlined nothing on this page.</li>}
          {total > items.length && <li className="px-4 py-3 text-xs leading-5 text-[var(--text-3)]">Showing {items.length} of {total}. The rest are the same kind of thing.</li>}
        </ul>
      </div>
      {shot && shot.pageHeight > shot.height + 50 && <p className="border-t border-[var(--border-2)] px-4 py-2 text-[11px] leading-4 text-[var(--text-3)]">The picture stops {shot.height.toLocaleString("en-GB")}px down a page {shot.pageHeight.toLocaleString("en-GB")}px long.</p>}
    </div>
  );
}

function pageName(evidence: ScanEvidence, page: number): string {
  try {
    const path = new URL(evidence.pages[page]?.url ?? "").pathname.replace(/\/$/, "");
    return path && page > 0 ? path : "First page";
  } catch {
    return "First page";
  }
}

function Choices({ label, options, value, onChange }: { label: string; options: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full gap-0.5 overflow-x-auto rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}
          className={cn("max-w-[11rem] truncate whitespace-nowrap rounded-[6px] px-2.5 py-1 text-xs font-medium", o.id === value ? "bg-[var(--surface-0)] text-[var(--text-1)] shadow-sm" : "text-[var(--text-3)] hover:text-[var(--text-1)]")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function CopySelector({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="shrink-0 font-sans text-[11px] font-medium text-[var(--brand-600)] hover:underline"
      onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => undefined); }}>
      {done ? "Copied" : "Copy selector"}
    </button>
  );
}
