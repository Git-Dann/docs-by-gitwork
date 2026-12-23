"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useClientDetail } from "@/hooks/use-proposals";
import {
  useClientDesignSystem,
  useSetClientDesignSystemShare,
  useSetClientDesignSystemFoundryBranding,
  useSetClientDesignSystemGuidelinesEnabled,
} from "@/hooks/use-design-system";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import {
  ChevronDownIcon,
  EllipsisHorizontalIcon,
  ClipboardDocumentIcon,
  CheckIcon,
  ArrowTopRightOnSquareIcon,
  ArrowDownTrayIcon,
  DocumentTextIcon,
  GlobeAltIcon,
  CubeTransparentIcon,
  BookOpenIcon,
} from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { DesignSystemViewer } from "./design-system-viewer";
import { GuidelinesDeck } from "./guidelines-deck";
import { ImportModal } from "./import-modal";
import { LogoManagerModal } from "./logo-manager-modal";
import { WikiPageActions } from "@/components/clients/wiki/wiki-page-header";
import { useToast } from "@/components/ui/toast";

const MONO = "var(--font-mono), 'SF Mono', Menlo, Consolas, monospace";
const chipBtn =
  "inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--border-2)] bg-white px-2.5 py-1.5 text-[13px] font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)] disabled:opacity-50";

/** Pill toggle — matches WikiShareMenu. */
function Toggle({
  on,
  disabled,
  onClick,
}: {
  on: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      className="relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50"
      style={{ background: on ? "var(--brand-600)" : "var(--border-2)" }}
    >
      <span
        className="absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all"
        style={{ left: on ? 18 : 2 }}
      />
    </button>
  );
}

/** URL pill + Copy / Open actions for an active share link. */
function LinkRow({
  url,
  openHref,
  copied,
  onCopy,
}: {
  url: string;
  openHref: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="mt-3 space-y-2">
      {/* Smart preview — the actual social/unfurl card recipients will see. */}
      <div className="overflow-hidden rounded-[8px] border border-[rgba(0,0,0,0.08)] bg-[var(--surface-1)]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`${openHref}/opengraph-image`}
          alt="Link preview"
          loading="lazy"
          className="block aspect-[1200/630] w-full object-cover"
        />
      </div>
      <p
        className="truncate rounded-[7px] border border-[rgba(0,0,0,0.08)] bg-[var(--surface-1)] px-2.5 py-2 text-[11px] text-[var(--text-3)]"
        style={{ fontFamily: MONO }}
      >
        {url}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[7px] bg-[var(--brand-600)] px-3 py-2 text-[12px] font-semibold text-white transition hover:bg-[var(--brand-700)]"
        >
          {copied ? (
            <>
              <CheckIcon className="h-3.5 w-3.5 shrink-0" />
              Copied
            </>
          ) : (
            <>
              <ClipboardDocumentIcon className="h-3.5 w-3.5 shrink-0" />
              Copy link
            </>
          )}
        </button>
        <a
          href={openHref}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center gap-1.5 rounded-[7px] border border-[var(--border-2)] bg-white px-3 py-2 text-[12px] font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
        >
          <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 shrink-0" />
          Open
        </a>
      </div>
    </div>
  );
}

/** Whole-wiki share controls, passed in when the DS workspace is embedded in the wiki. */
export interface WikiShareControls {
  enabled: boolean;
  token: string | null;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
}

export function DesignSystemWorkspace({
  slug,
  embedded = false,
  wikiShare,
}: {
  slug: string;
  /** When true, hides the "← Client" back link (used when embedded in the wiki). */
  embedded?: boolean;
  /** When provided, the Share menu also offers a whole-wiki share toggle. */
  wikiShare?: WikiShareControls;
}) {
  const { data: clientData } = useClientDetail(slug);
  const client = clientData?.client;
  const { data: ds, isPending } = useClientDesignSystem(slug);
  const share = useSetClientDesignSystemShare(slug);
  const foundryBranding = useSetClientDesignSystemFoundryBranding(slug);
  const showFoundryBranding = ds?.showFoundryBranding ?? true;
  const guidelines = useSetClientDesignSystemGuidelinesEnabled(slug);
  const guidelinesEnabled = ds?.guidelinesEnabled ?? false;

  const [importOpen, setImportOpen] = useState(false);
  const [logoOpen, setLogoOpen] = useState(false);
  const [copiedCss, setCopiedCss] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedWiki, setCopiedWiki] = useState(false);
  const [copiedDesignMd, setCopiedDesignMd] = useState(false);
  // Tokens is always the default view; Guidelines only when the client opts in.
  const [view, setView] = useState<"tokens" | "guidelines">("tokens");
  const [pdfBusy, setPdfBusy] = useState(false);
  const [systemBusy, setSystemBusy] = useState(false);
  const deckRef = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const activeView = guidelinesEnabled ? view : "tokens";

  async function handleDownloadPdf() {
    if (!deckRef.current) return;
    setPdfBusy(true);
    try {
      const nodes = Array.from(deckRef.current.querySelectorAll<HTMLElement>("[data-brand-page]"));
      if (!nodes.length) return;
      const { exportGuidelinesPdf } = await import("@/lib/design-system/guidelines-pdf");
      const base = (tokens?.clientName ?? client?.name ?? slug)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      await exportGuidelinesPdf(nodes, `${base}-brand-guidelines.pdf`);
    } catch {
      toast.error("Couldn't make the PDF", "Try again in a moment.");
    } finally {
      setPdfBusy(false);
    }
  }

  /** Download the whole design system as one organised folder (tokens, fonts, logos). */
  async function handleDownloadSystem() {
    if (!tokens) return;
    setSystemBusy(true);
    try {
      const { buildDesignSystemPack, triggerDownload } = await import("@/lib/design-system-zip");
      const zip = await buildDesignSystemPack(tokens, { clientLogoUrl: client?.logoUrl ?? null });
      const base = (tokens.clientName ?? client?.name ?? slug)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      triggerDownload(zip, `${base}-design-system.zip`);
    } catch {
      toast.error("Couldn't download the design system", "Try again in a moment.");
    } finally {
      setSystemBusy(false);
    }
  }

  const wikiHref =
    wikiShare?.enabled && wikiShare.token ? `/wiki/${slug}/${wikiShare.token}` : null;
  const wikiUrl =
    wikiHref && typeof window !== "undefined" ? `${window.location.origin}${wikiHref}` : null;

  const tokens = ds?.tokens ?? null;
  const shareOn = ds?.share.enabled ?? false;
  const shareUrl =
    ds?.share.url && typeof window !== "undefined"
      ? `${window.location.origin}${ds.share.url}`
      : ds?.share.url ?? null;

  const copy = async (value: string, set: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(value);
      set(true);
      window.setTimeout(() => set(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="px-4 pt-6 md:px-8">
      <WikiPageActions>
        {/* Back link — hidden when embedded inside the wiki */}
        {!embedded && (
          <Link
            href={`/app/portal/${slug}`}
            className="text-[13px] text-[var(--text-3)] transition hover:text-[var(--brand-700)]"
          >
            ← {client?.name ?? "Client"}
          </Link>
        )}

        {ds?.exists && (
          <div className={`flex items-center gap-2${embedded ? " ml-auto" : ""}`}>
            {/* Tokens / Guidelines view toggle — only when the client opts into guidelines. */}
            {guidelinesEnabled && (
              <div className="inline-flex overflow-hidden rounded-[8px] border border-[var(--border-2)]">
                <button
                  type="button"
                  onClick={() => setView("tokens")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition",
                    activeView === "tokens"
                      ? "bg-[var(--surface-brand)] text-[var(--brand-800)]"
                      : "bg-white text-[var(--text-3)] hover:bg-[var(--surface-1)]",
                  )}
                >
                  <CubeTransparentIcon className="h-4 w-4" /> Tokens
                </button>
                <button
                  type="button"
                  onClick={() => setView("guidelines")}
                  className={cn(
                    "flex items-center gap-1.5 border-l border-[var(--border-2)] px-3 py-1.5 text-xs font-medium transition",
                    activeView === "guidelines"
                      ? "bg-[var(--surface-brand)] text-[var(--brand-800)]"
                      : "bg-white text-[var(--text-3)] hover:bg-[var(--surface-1)]",
                  )}
                >
                  <BookOpenIcon className="h-4 w-4" /> Guidelines
                </button>
              </div>
            )}

            {/* Download the branded deck as a PDF — client-side, no sharing needed. */}
            {guidelinesEnabled && activeView === "guidelines" && (
              <button
                type="button"
                onClick={() => void handleDownloadPdf()}
                disabled={pdfBusy}
                className={chipBtn}
              >
                <ArrowDownTrayIcon className="h-4 w-4" />
                {pdfBusy ? "Preparing…" : "Download PDF"}
              </button>
            )}

            {/* Share — hidden when embedded in the wiki (sharing lives in wiki Settings). */}
            {!embedded && (
            <Menu as="div" className="relative">
              <MenuButton className={chipBtn}>
                {shareOn || wikiUrl ? (
                  <>
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--brand-600)]" /> Shared
                  </>
                ) : (
                  "Share"
                )}
                <ChevronDownIcon className="h-3.5 w-3.5 text-[var(--text-4)]" />
              </MenuButton>
              <MenuItems
                anchor="bottom end"
                className="z-50 mt-2 w-[min(20.5rem,92vw)] overflow-hidden rounded-[14px] border border-[rgba(0,0,0,0.08)] bg-white shadow-[0_16px_40px_-8px_rgba(0,0,0,0.22)] focus:outline-none"
              >
                {/* Eyebrow */}
                <div className="border-b border-[rgba(0,0,0,0.06)] px-4 py-2.5">
                  <p
                    className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]"
                    style={{ fontFamily: MONO }}
                  >
                    Share
                  </p>
                </div>

                {/* ── Entire wiki (primary) — only when embedded in the wiki ── */}
                {wikiShare && (
                  <>
                    <div className="px-4 py-3.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <GlobeAltIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-3)]" />
                          <div className="min-w-0">
                            <p className="text-[13px] font-semibold text-[var(--text-1)]">
                              Share entire wiki
                            </p>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-4)]">
                              One link to every page — Timeline, docs, changelog &amp; client sections.
                            </p>
                          </div>
                        </div>
                        <Toggle
                          on={wikiShare.enabled}
                          disabled={wikiShare.busy}
                          onClick={() => wikiShare.onToggle(!wikiShare.enabled)}
                        />
                      </div>
                      {wikiUrl && wikiHref && (
                        <LinkRow
                          url={wikiUrl}
                          openHref={wikiHref}
                          copied={copiedWiki}
                          onCopy={() => copy(wikiUrl, setCopiedWiki)}
                        />
                      )}
                    </div>
                    <div className="h-px bg-[rgba(0,0,0,0.06)]" />
                  </>
                )}

                {/* ── This page (design system) ── */}
                <div className="px-4 py-3.5">
                  {wikiShare?.enabled && wikiShare.token ? (
                    // Covered by the full-wiki link — no separate toggle.
                    <div className="flex items-start gap-2.5">
                      <CubeTransparentIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-4)]" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-[var(--text-3)]">Share this page</p>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-4)]">
                          Included in the full-wiki link above. Turn that off to share the design
                          system on its own.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <CubeTransparentIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-3)]" />
                          <div className="min-w-0">
                            <p className="text-[13px] font-semibold text-[var(--text-1)]">
                              Share this page
                            </p>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-4)]">
                              Public link to the design system only.
                            </p>
                          </div>
                        </div>
                        <Toggle
                          on={shareOn}
                          disabled={share.isPending}
                          onClick={() => share.mutate(!shareOn)}
                        />
                      </div>
                      {shareOn && shareUrl && (
                        <LinkRow
                          url={shareUrl}
                          openHref={ds.share.url ?? "#"}
                          copied={copiedLink}
                          onCopy={() => copy(shareUrl, setCopiedLink)}
                        />
                      )}
                    </>
                  )}
                </div>
              </MenuItems>
            </Menu>
            )}

            {/* Download the whole design system — organised folder (tokens, fonts, logos). */}
            <button
              type="button"
              onClick={() => void handleDownloadSystem()}
              disabled={systemBusy}
              className={chipBtn}
              title="Download the full design system — tokens, fonts & logos in one folder"
            >
              <ArrowDownTrayIcon className="h-4 w-4" />
              {systemBusy ? "Packaging…" : "Download"}
            </button>

            {/* DESIGN.md — the rule set to hand an LLM or drop at a repo's root. */}
            <button
              type="button"
              onClick={() => {
                if (!tokens) return;
                void import("@/lib/design-system-zip").then((m) => m.downloadDesignMd(tokens));
              }}
              className={chipBtn}
              title="Download DESIGN.md: the brand's golden rules for people and AI assistants"
            >
              <DocumentTextIcon className="h-4 w-4" />
              DESIGN.md
            </button>

            {/* Maintenance — Copy CSS / Update / Logos */}
            <Menu as="div" className="relative">
              <MenuButton className={`${chipBtn} px-2`} aria-label="Manage design system">
                <EllipsisHorizontalIcon className="h-4 w-4" />
              </MenuButton>
              <MenuItems anchor="bottom end" className={`${menuPanel} w-48`}>
                <MenuItem>
                  <button
                    type="button"
                    onClick={() => tokens && copy(tokens.cssVariables || "", setCopiedCss)}
                    className={menuItem}
                  >
                    {copiedCss ? "Copied ✓" : "Copy CSS variables"}
                  </button>
                </MenuItem>
                <MenuItem>
                  <button
                    type="button"
                    onClick={() => {
                      if (!tokens) return;
                      void import("@/lib/design-system/design-md").then((m) => copy(m.buildDesignMd(tokens), setCopiedDesignMd));
                    }}
                    className={menuItem}
                  >
                    {copiedDesignMd ? "Copied ✓" : "Copy DESIGN.md"}
                  </button>
                </MenuItem>
                <MenuItem>
                  <button type="button" onClick={() => setImportOpen(true)} className={menuItem}>
                    Update tokens…
                  </button>
                </MenuItem>
                <MenuItem>
                  <button type="button" onClick={() => setLogoOpen(true)} className={menuItem}>
                    Manage logos…
                  </button>
                </MenuItem>
                <MenuItem>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !guidelinesEnabled;
                      guidelines.mutate(next);
                      setView(next ? "guidelines" : "tokens");
                    }}
                    disabled={guidelines.isPending}
                    className={menuItem}
                  >
                    {guidelinesEnabled ? "Remove brand guidelines" : "Add brand guidelines"}
                  </button>
                </MenuItem>
                <MenuItem>
                  <button
                    type="button"
                    onClick={() => foundryBranding.mutate(!showFoundryBranding)}
                    disabled={foundryBranding.isPending}
                    className={menuItem}
                  >
                    {showFoundryBranding ? "Hide Foundry branding" : "Show Foundry branding"}
                  </button>
                </MenuItem>
              </MenuItems>
            </Menu>
          </div>
        )}
      </WikiPageActions>

      {isPending ? (
        <p className="py-20 text-center text-sm text-[var(--text-4)]">Loading…</p>
      ) : !ds?.exists || !tokens ? (
        <section className="widget-card">
          <div className="widget-header">
            <span className="widget-header__label">
              <span className="widget-header__label--number">01</span>
              {" // DESIGN SYSTEM"}
            </span>
          </div>
          <div className="flex flex-col items-center justify-center gap-4 p-12 text-center">
            <p className="max-w-md text-[14px] leading-relaxed text-[var(--text-3)]">
              No design system yet. Generate this client&apos;s tokens with the Cowork{" "}
              <span className="font-medium text-[var(--text-2)]">design-system</span> skill, then
              import the JSON here.
            </p>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="rounded-[6px] bg-[var(--brand-600)] px-4 py-2 text-[13px] font-medium text-white transition hover:bg-[var(--brand-700)]"
            >
              Import JSON
            </button>
          </div>
        </section>
      ) : activeView === "guidelines" ? (
        <div ref={deckRef}>
          <GuidelinesDeck
            tokens={tokens}
            clientLogoUrl={client?.logoUrl ?? null}
            showFoundryBranding={showFoundryBranding}
          />
        </div>
      ) : (
        <DesignSystemViewer
          tokens={tokens}
          clientLogoUrl={client?.logoUrl ?? null}
          showFoundryBranding={showFoundryBranding}
          downloadable={false}
          onManageLogos={() => setLogoOpen(true)}
        />
      )}

      {importOpen && <ImportModal slug={slug} onClose={() => setImportOpen(false)} />}
      {logoOpen && ds?.tokens && (
        <LogoManagerModal
          slug={slug}
          tokens={ds.tokens}
          status={ds.status}
          onClose={() => setLogoOpen(false)}
        />
      )}
    </div>
  );
}
