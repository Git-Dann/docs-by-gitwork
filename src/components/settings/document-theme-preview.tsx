"use client";

/**
 * Settings → Branding → Documents: a live look at a cover and a page in the business's document
 * theme (§423). The cover is the real `DocumentCover`, scaled down, so what is shown is what a
 * shared document opens on; the page is a sketch of the letterhead, a heading and body copy.
 */

import { DocumentCover } from "@/components/document-cover";
import { brandScale } from "@/lib/brand-scale";
import { docFont, docThemeFontCss, HOUSE_BODY_FONT, HOUSE_HEADING_FONT, type DocLogoPosition } from "@/lib/doc-theme";
import { cn } from "@/lib/format";
import type { WorkspaceBranding } from "@/lib/workspace-branding";

export function DocumentThemePreview({
  stored,
  companyName,
  accentHex,
}: {
  stored: WorkspaceBranding | undefined;
  companyName: string;
  accentHex: string | null;
}) {
  const heading = docFont(stored?.docHeadingFont) ?? docFont(HOUSE_HEADING_FONT)!;
  const body = docFont(stored?.docBodyFont) ?? docFont(HOUSE_BODY_FONT)!;
  const primary = stored?.docPrimaryHex || accentHex || null;
  const scale = primary ? brandScale(primary) : null;
  const ink = scale?.light["--brand-700"] ?? "var(--brand-700)";
  const letterhead = stored?.letterhead ?? {};
  const position: DocLogoPosition = letterhead.logoPosition ?? "left";
  const logo = (stored?.brandLogoUrl ?? "").trim();
  const address = letterhead.addressLines ?? [];
  const footer = letterhead.footerLines ?? [];

  // The same scoped rules a shared document page gets, so the preview cannot drift from it.
  const fontCss = docThemeFontCss({
    headingFont: heading,
    bodyFont: body,
    primaryHex: primary,
    secondaryHex: stored?.docSecondaryHex ?? null,
    coverStyle: stored?.coverStyle ?? null,
    coverImageUrl: stored?.coverImageUrl ?? null,
    letterhead: { logoPosition: position, addressLines: address, footerLines: footer },
  });
  const brandVars = scale
    ? (Object.fromEntries(Object.entries(scale.light)) as React.CSSProperties)
    : undefined;

  return (
    <div className="grid gap-4 sm:grid-cols-2" data-business-theme="" style={brandVars}>
      {fontCss ? <style>{fontCss}</style> : null}
      <figure className="min-w-0 space-y-2">
        <div className="relative h-[280px] overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-white">
          <div className="pointer-events-none absolute left-0 top-0 w-[200%] origin-top-left scale-50" aria-hidden>
            <DocumentCover
              eyebrow="PROPOSAL"
              title="Website rebuild"
              subtitle={`Prepared by ${companyName}`}
              dated="1 March"
              logoUrl={logo || undefined}
              heroImage={(stored?.coverImageUrl ?? "").trim() || undefined}
              coverStyle="light"
              variant="screen"
              docTheme="foundry"
              companyFooter={address.length || footer.length ? { left: address, right: footer } : undefined}
            />
          </div>
        </div>
        <figcaption className="text-xs text-[var(--text-4)]">Cover</figcaption>
      </figure>

      <figure className="min-w-0 space-y-2">
        <div className="flex h-[280px] flex-col overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-white p-5 text-[var(--text-1)]">
          <div
            className={cn(
              "flex items-start gap-3 border-b border-[var(--border-2)] pb-3",
              position === "centre" && "flex-col items-center text-center",
              position === "right" && "flex-row-reverse text-right",
            )}
          >
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} alt="" className="h-6 w-auto max-w-[120px] object-contain" />
            ) : (
              <span className="text-sm font-semibold">{companyName}</span>
            )}
            {address.length ? (
              <p className={cn("text-[10px] leading-4 text-[var(--text-4)]", position === "left" && "ml-auto text-right")}>
                {address.map((line) => (
                  <span key={line} className="block">
                    {line}
                  </span>
                ))}
              </p>
            ) : null}
          </div>
          <h4 className="mt-4 text-lg leading-tight" style={{ color: ink, fontFamily: heading.css }}>
            Scope of work
          </h4>
          <p className="mt-2 text-xs leading-5 text-[var(--text-2)]" style={{ fontFamily: body.css }}>
            What we will build, when, and what it costs. Each phase ends with something you can see
            and sign off before the next one starts.
          </p>
          <p className="mt-auto border-t border-[var(--border-2)] pt-2 text-[9px] leading-4 text-[var(--text-4)]">
            {footer.length ? footer.join(" · ") : companyName}
          </p>
        </div>
        <figcaption className="text-xs text-[var(--text-4)]">A page</figcaption>
      </figure>
    </div>
  );
}
