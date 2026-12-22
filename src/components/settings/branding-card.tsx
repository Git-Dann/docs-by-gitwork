"use client";

/**
 * Settings → General → Branding (CLAUDE.md §271).
 *
 * Who the business is, everywhere Foundry shows it: the app's name and logos, its accent colour,
 * the legal details on documents and emails, and whether client pages say "Powered by Foundry".
 * Admin and above; the API refuses anyone else.
 *
 * Gitwork's identity is fixed in src/lib/gitwork.ts, so for Gitwork this card only carries the
 * document logo it always had, and says where the rest lives.
 *
 * Text saves on blur (or Enter), not per keystroke: a half-typed colour or email would be refused
 * by the API, and the error would flash while someone is still typing.
 */

import { useEffect, useState } from "react";
import { ImagePicker } from "@/components/ui/image-picker";
import { LogoQuickSwap } from "@/components/ui/logo-quick-swap";
import { SavedIndicator } from "@/components/settings/saved-indicator";
import { SettingsCard } from "@/components/settings/settings-card";
import { useUpdateWorkspaceBranding, useWorkspaceBrandingSettings } from "@/hooks/use-workspace-branding";
import { usePermissions } from "@/hooks/use-permissions";
import { AA, DARK_CANVAS, LIGHT_CANVAS, accentNeedsClamp, brandScale, contrast } from "@/lib/brand-scale";
import { HEX_COLOUR, type WorkspaceBranding, type WorkspaceLegalBranding } from "@/lib/workspace-branding";
import { cn } from "@/lib/format";
import { DOC_FONTS, DOC_LOGO_POSITIONS, LETTERHEAD_MAX_LINES, type DocLogoPosition } from "@/lib/doc-theme";
import { docColourWarnings } from "@/lib/doc-theme-warnings";
import { PRESS_COVER_CHOICES } from "@/types/proposal";
import { DocumentThemePreview } from "@/components/settings/document-theme-preview";

type Patch = Partial<WorkspaceBranding>;

/** Only for businesses other than Gitwork: Gitwork keeps the plain Logo card in GeneralTab. */
export function BrandingCard() {
  const query = useWorkspaceBrandingSettings();
  const update = useUpdateWorkspaceBranding();
  const { isAdminOrAbove } = usePermissions();
  const stored = query.data?.stored;
  const identity = query.data?.identity;
  const save = (patch: Patch) => update.mutate(patch);

  const documentLogo = (
    <div className="space-y-2">
      <Label>Document logo</Label>
      <LogoQuickSwap value={stored?.brandLogoUrl ?? ""} onChange={(value) => save({ brandLogoUrl: value })} />
      <ImagePicker
        value={stored?.brandLogoUrl ?? ""}
        onChange={(value) => save({ brandLogoUrl: value })}
        previewClassName="h-36 w-full"
      />
    </div>
  );

  if (!identity || identity.isGitwork) {
    return (
      <SettingsCard title="Logo" right={<SavedIndicator mutation={update} />}>
        <p className="text-sm leading-6 text-[var(--text-3)]">
          The workspace logo used wherever a document doesn&apos;t specify its own — also appears
          on scan reports and (future) email signatures. Templates in Docs carry their own cover
          art, so this is the fallback.
        </p>
        {identity?.isGitwork ? (
          <p className="mt-3 text-xs leading-5 text-[var(--text-4)]">
            Gitwork&apos;s name, legal details and colours are fixed in <code>src/lib/gitwork.ts</code>, so
            they are not edited here.
          </p>
        ) : null}
        <div className="mt-6 grid gap-5 sm:grid-cols-2 xl:max-w-md">{documentLogo}</div>
      </SettingsCard>
    );
  }

  const readOnly = !isAdminOrAbove;
  const legal: WorkspaceLegalBranding = stored?.legal ?? {};
  const saveLegal = (key: keyof WorkspaceLegalBranding) => (value: string) => save({ legal: { [key]: value } });

  return (
    <SettingsCard
      title="Branding"
      description="Your name, logos, colour and legal details, used across the app, documents, reports and emails."
      right={<SavedIndicator mutation={update} />}
    >
      <p className="text-sm leading-6 text-[var(--text-3)]">
        How {identity.companyName} appears across Foundry: the app, client pages, documents and
        emails. Anything left blank is left out, never filled with someone else&apos;s details.
      </p>
      {readOnly ? (
        <p className="mt-3 text-xs leading-5 text-[var(--text-4)]">Only an Admin can change branding.</p>
      ) : null}
      {update.isError ? (
        <p role="alert" className="mt-3 text-sm text-[var(--danger-700)]">
          {update.error instanceof Error ? update.error.message : "That didn't save."}
        </p>
      ) : null}

      <fieldset disabled={readOnly} className="mt-6 space-y-8">
        <Group label="Names">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Business name"
              value={stored?.companyName ?? ""}
              placeholder={identity.companyName}
              maxLength={80}
              onCommit={(companyName) => save({ companyName })}
            />
            <TextField
              label="Product name"
              hint="What the app calls itself in tabs and the sidebar."
              value={stored?.productName ?? ""}
              placeholder="Foundry"
              maxLength={40}
              onCommit={(productName) => save({ productName })}
            />
          </div>
        </Group>

        <Group label="Logos">
          <div className="grid gap-5 sm:grid-cols-2">
            {documentLogo}
            <ImageField
              label="App logo, light"
              hint="The sidebar on a light background. Falls back to the document logo."
              value={stored?.logoLightUrl ?? ""}
              onChange={(logoLightUrl) => save({ logoLightUrl })}
            />
            <ImageField
              label="App logo, dark"
              hint="The sidebar in dark mode. Falls back to the light logo."
              value={stored?.logoDarkUrl ?? ""}
              onChange={(logoDarkUrl) => save({ logoDarkUrl })}
              dark
            />
            <ImageField
              label="Mark"
              hint="A square version for small places, such as the top of an email."
              value={stored?.markUrl ?? ""}
              onChange={(markUrl) => save({ markUrl })}
            />
            <ImageField
              label="Favicon"
              hint="The browser tab icon. A square PNG or SVG works best."
              value={stored?.faviconUrl ?? ""}
              onChange={(faviconUrl) => save({ faviconUrl })}
            />
          </div>
        </Group>

        <Group label="Accent colour">
          <AccentField value={stored?.accentHex ?? ""} onCommit={(accentHex) => save({ accentHex })} />
        </Group>

        <Group label="Legal details">
          <p className="-mt-2 mb-4 text-xs leading-5 text-[var(--text-4)]">
            Shown on documents, emails and client pages.
          </p>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <TextField label="Registered name" value={legal.legalName ?? ""} maxLength={120} onCommit={saveLegal("legalName")} />
            <TextField label="Company number" value={legal.companyNumber ?? ""} maxLength={40} onCommit={saveLegal("companyNumber")} />
            <TextField label="VAT number" value={legal.vatNumber ?? ""} maxLength={40} onCommit={saveLegal("vatNumber")} />
            <TextField label="Email" type="email" value={legal.email ?? ""} maxLength={200} placeholder="hello@example.com" onCommit={saveLegal("email")} />
            <TextField label="Website" value={legal.website ?? ""} maxLength={200} placeholder="example.com" onCommit={saveLegal("website")} />
            <TextField label="Phone" type="tel" value={legal.phone ?? ""} maxLength={40} onCommit={saveLegal("phone")} />
          </div>
          <div className="mt-4">
            <TextAreaField label="Registered address" value={legal.address ?? ""} maxLength={300} rows={2} onCommit={saveLegal("address")} />
          </div>
        </Group>

        <Group label="Documents">
          <DocumentThemeFields stored={stored} save={save} companyName={identity.companyName} accentHex={identity.accentHex} />
        </Group>

        <Group label="Emails and client pages">
          <TextAreaField
            label="Email footer"
            hint="A line or two at the foot of every email, under your legal details."
            value={stored?.emailFooter ?? ""}
            maxLength={500}
            rows={3}
            onCommit={(emailFooter) => save({ emailFooter })}
          />
          <div className="mt-4 flex items-center justify-between gap-4 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] px-4 py-3">
            <div>
              <p className="text-sm font-medium text-[var(--text-1)]">Show &ldquo;Powered by Foundry&rdquo;</p>
              <p className="text-xs text-[var(--text-4)]">A small line at the foot of shared documents, timelines and wikis.</p>
            </div>
            <Switch
              checked={stored?.poweredByFoundry !== false}
              label="Show Powered by Foundry"
              onChange={(poweredByFoundry) => save({ poweredByFoundry })}
            />
          </div>
        </Group>
      </fieldset>
    </SettingsCard>
  );
}

/**
 * The three things a new business sets first, for the welcome page (§274): its name, a logo and
 * its colour. The same hooks and fields as the full card, so both save the same way.
 */
export function CompactBrandingFields() {
  const query = useWorkspaceBrandingSettings();
  const update = useUpdateWorkspaceBranding();
  const stored = query.data?.stored;
  const identity = query.data?.identity;
  const save = (patch: Patch) => update.mutate(patch);
  if (!identity) return <p className="text-sm text-[var(--text-3)]">Loading…</p>;

  return (
    <div className="space-y-6">
      {update.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-700)]">
          {update.error instanceof Error ? update.error.message : "That didn't save."}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1 sm:max-w-sm">
          <TextField
            label="Business name"
            value={stored?.companyName ?? ""}
            placeholder={identity.companyName}
            maxLength={80}
            onCommit={(companyName) => save({ companyName })}
          />
        </div>
        <SavedIndicator mutation={update} />
      </div>
      <div className="space-y-2 sm:max-w-sm">
        <Label>Logo</Label>
        <ImagePicker
          value={stored?.brandLogoUrl ?? ""}
          onChange={(brandLogoUrl) => save({ brandLogoUrl })}
          previewClassName="h-28 w-full"
        />
        <span className="block text-xs leading-5 text-[var(--text-4)]">
          Used on documents and in the sidebar. A separate dark logo, a mark and a favicon can be added in Settings.
        </span>
      </div>
      <div>
        <p className="mb-2 text-sm font-medium text-[var(--text-2)]">Colour</p>
        <AccentField value={stored?.accentHex ?? ""} onCommit={(accentHex) => save({ accentHex })} />
      </div>
    </div>
  );
}

const LOGO_POSITION_LABELS: Record<DocLogoPosition, string> = { left: "Left", centre: "Centre", right: "Right" };

/**
 * The document theme (§423): faces, colours, cover and letterhead for every new document, with a
 * live cover and page. Blank fields keep the house look, so a business that sets nothing here
 * gets documents in its accent colour and nothing else changed.
 */
function DocumentThemeFields({
  stored,
  save,
  companyName,
  accentHex,
}: {
  stored: WorkspaceBranding | undefined;
  save: (patch: Patch) => void;
  companyName: string;
  accentHex: string | null;
}) {
  // "" clears a choice; the API takes it, the stored type does not, hence the cast.
  const clearable = (patch: Record<string, string>) => save(patch as Patch);
  const letterhead = stored?.letterhead ?? {};
  const toLines = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, LETTERHEAD_MAX_LINES);
  const warnings = docColourWarnings(stored?.docPrimaryHex, stored?.docSecondaryHex);

  return (
    <div className="space-y-6">
      <p className="-mt-2 text-xs leading-5 text-[var(--text-4)]">
        How new documents look: covers, headings, the letterhead and the signing emails. Leave a field blank for the house look.
      </p>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <SelectField
          label="Heading font"
          value={stored?.docHeadingFont ?? ""}
          options={DOC_FONTS.map((f) => ({ value: f.id, label: `${f.label} (${f.kind.toLowerCase()})` }))}
          blankLabel="House (Fraunces)"
          onChange={(docHeadingFont) => clearable({ docHeadingFont })}
        />
        <SelectField
          label="Body font"
          value={stored?.docBodyFont ?? ""}
          options={DOC_FONTS.filter((f) => f.body).map((f) => ({ value: f.id, label: `${f.label} (${f.kind.toLowerCase()})` }))}
          blankLabel="House (Inter)"
          onChange={(docBodyFont) => clearable({ docBodyFont })}
        />
        <SelectField
          label="Cover style"
          hint="The cover a new Press document gets."
          value={stored?.coverStyle ?? ""}
          options={PRESS_COVER_CHOICES.map((c) => ({ value: c.value, label: c.label }))}
          blankLabel="Each template's own"
          onChange={(coverStyle) => clearable({ coverStyle })}
        />
        <HexField
          label="Primary colour"
          hint="Headings, accents and the signing button. Blank uses your accent colour."
          value={stored?.docPrimaryHex ?? ""}
          onCommit={(docPrimaryHex) => clearable({ docPrimaryHex })}
        />
        <HexField
          label="Secondary colour"
          hint="The panel behind the title on a dark cover."
          value={stored?.docSecondaryHex ?? ""}
          onCommit={(docSecondaryHex) => clearable({ docSecondaryHex })}
        />
        <SelectField
          label="Logo position"
          hint="Where the logo sits on the cover and letterhead."
          value={letterhead.logoPosition ?? ""}
          options={DOC_LOGO_POSITIONS.map((p) => ({ value: p, label: LOGO_POSITION_LABELS[p] }))}
          blankLabel="Left"
          onChange={(logoPosition) => save({ letterhead: { logoPosition: (logoPosition || "left") as DocLogoPosition } })}
        />
      </div>
      {warnings.length ? (
        <div role="status" className="space-y-1 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] px-4 py-3">
          {warnings.map((w) => (
            <p key={w} className="text-xs leading-5 text-[var(--text-2)]">
              {w}
            </p>
          ))}
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextAreaField
          label="Letterhead address"
          hint={`A line each, up to ${LETTERHEAD_MAX_LINES}. On the cover's letterhead strip.`}
          value={(letterhead.addressLines ?? []).join("\n")}
          maxLength={500}
          rows={3}
          onCommit={(text) => save({ letterhead: { addressLines: toLines(text) } })}
        />
        <TextAreaField
          label="Page footer"
          hint={`A line each, up to ${LETTERHEAD_MAX_LINES}. Small print at the foot of every page.`}
          value={(letterhead.footerLines ?? []).join("\n")}
          maxLength={500}
          rows={3}
          onCommit={(text) => save({ letterhead: { footerLines: toLines(text) } })}
        />
      </div>
      <div className="sm:max-w-sm">
        <ImageField
          label="Cover picture"
          hint="On a document's cover when it has no picture of its own."
          value={stored?.coverImageUrl ?? ""}
          onChange={(coverImageUrl) => save({ coverImageUrl })}
        />
      </div>
      <DocumentThemePreview stored={stored} companyName={companyName} accentHex={accentHex} />
    </div>
  );
}

function SelectField({
  label,
  hint,
  value,
  options,
  blankLabel,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  blankLabel: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <Label>{label}</Label>
      <select className="app-select w-full" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{blankLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint ? <span className="block text-xs leading-5 text-[var(--text-4)]">{hint}</span> : null}
    </label>
  );
}

/** A hex colour that saves on blur once it is valid, or blank. */
function HexField({ label, hint, value, onCommit }: { label: string; hint: string; value: string; onCommit: (value: string) => void }) {
  const { draft, setDraft, commit } = useDraft(value, onCommit);
  const candidate = draft.trim();
  const valid = candidate === "" || HEX_COLOUR.test(candidate);
  return (
    <label className="block min-w-0 space-y-1.5">
      <Label>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`Pick the ${label.toLowerCase()}`}
          value={HEX_COLOUR.test(candidate) ? candidate : "#1D4ED8"}
          onChange={(event) => setDraft(event.target.value.toUpperCase())}
          onBlur={commit}
          className="h-9 w-11 shrink-0 cursor-pointer rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] p-1"
        />
        <input
          className="app-input text-base sm:text-sm"
          value={draft}
          placeholder="#1D4ED8"
          maxLength={7}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (valid) commit();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </div>
      {!valid ? (
        <span role="alert" className="block text-xs text-[var(--danger-700)]">
          Use a six-digit hex colour, like #1D4ED8.
        </span>
      ) : (
        <span className="block text-xs leading-5 text-[var(--text-4)]">{hint}</span>
      )}
    </label>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <span className="block text-sm font-medium text-[var(--text-2)]">{children}</span>;
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-4 font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--text-4)]">{label}</p>
      {children}
    </div>
  );
}

/** A text input that keeps its own draft and saves on blur or Enter, only when it changed. */
function useDraft(value: string, onCommit: (value: string) => void) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (next !== value) onCommit(next);
  };
  return { draft, setDraft, commit };
}

function TextField({
  label,
  hint,
  value,
  placeholder,
  type = "text",
  maxLength,
  onCommit,
}: {
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  type?: string;
  maxLength?: number;
  onCommit: (value: string) => void;
}) {
  const { draft, setDraft, commit } = useDraft(value, onCommit);
  return (
    <label className="block min-w-0 space-y-1.5">
      <Label>{label}</Label>
      <input
        className="app-input text-base sm:text-sm"
        type={type}
        value={draft}
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      {hint ? <span className="block text-xs leading-5 text-[var(--text-4)]">{hint}</span> : null}
    </label>
  );
}

function TextAreaField({
  label,
  hint,
  value,
  maxLength,
  rows,
  onCommit,
}: {
  label: string;
  hint?: string;
  value: string;
  maxLength?: number;
  rows: number;
  onCommit: (value: string) => void;
}) {
  const { draft, setDraft, commit } = useDraft(value, onCommit);
  return (
    <label className="block min-w-0 space-y-1.5">
      <Label>{label}</Label>
      <textarea
        className="app-textarea"
        rows={rows}
        value={draft}
        maxLength={maxLength}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
      />
      {hint ? <span className="block text-xs leading-5 text-[var(--text-4)]">{hint}</span> : null}
    </label>
  );
}

function ImageField({
  label,
  hint,
  value,
  onChange,
  dark = false,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  dark?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <Label>{label}</Label>
      <ImagePicker
        value={value}
        onChange={onChange}
        previewClassName={cn("h-24 w-full", dark && "bg-[#0B0B0C]")}
      />
      <span className="block text-xs leading-5 text-[var(--text-4)]">{hint}</span>
    </div>
  );
}

/**
 * The accent colour, with a preview of what Foundry will actually use. The scale is clamped so
 * buttons and links pass WCAG AA in both themes; when that changes the colour, it says so.
 */
function AccentField({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const { draft, setDraft, commit } = useDraft(value, (next) => onCommit(next));
  const candidate = draft.trim();
  const valid = candidate === "" || HEX_COLOUR.test(candidate);
  const scale = valid && candidate ? brandScale(candidate) : null;
  const lightAction = scale?.light["--brand-700"] ?? null;
  const darkAction = scale?.dark["--brand-500"] ?? null;
  const clamped = valid && candidate ? accentNeedsClamp(candidate) : false;

  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)] sm:items-start">
      <label className="block min-w-0 space-y-1.5">
        <Label>Hex colour</Label>
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="Pick a colour"
            value={HEX_COLOUR.test(candidate) ? candidate : "#1D4ED8"}
            onChange={(event) => setDraft(event.target.value.toUpperCase())}
            onBlur={commit}
            className="h-9 w-11 shrink-0 cursor-pointer rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-1)] p-1"
          />
          <input
            className="app-input text-base sm:text-sm"
            value={draft}
            placeholder="#1D4ED8"
            maxLength={7}
            spellCheck={false}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              if (valid) commit();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </div>
        {!valid ? (
          <span role="alert" className="block text-xs text-[var(--danger-700)]">
            Use a six-digit hex colour, like #1D4ED8.
          </span>
        ) : (
          <span className="block text-xs leading-5 text-[var(--text-4)]">Leave blank for Foundry&apos;s blue.</span>
        )}
      </label>

      {lightAction && darkAction ? (
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap gap-3">
            <Swatch canvas={LIGHT_CANVAS} fill={lightAction} text="#FFFFFF" label="Light" />
            <Swatch canvas={DARK_CANVAS} fill={darkAction} text={DARK_CANVAS} label="Dark" />
          </div>
          <p className={cn("text-xs leading-5", clamped ? "font-medium text-[var(--text-2)]" : "text-[var(--text-4)]")}>
            {clamped
              ? `White text on ${candidate.toUpperCase()} is hard to read, so buttons and links use ${lightAction} in light mode (contrast ${contrast(lightAction, "#FFFFFF").toFixed(1)}:1, AA needs ${AA}).`
              : `Buttons and links pass WCAG AA in both themes (light ${contrast(lightAction, "#FFFFFF").toFixed(1)}:1).`}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Swatch({ canvas, fill, text, label }: { canvas: string; fill: string; text: string; label: string }) {
  return (
    <div className="flex items-center gap-3 rounded-[10px] border border-[var(--border-2)] px-3 py-2" style={{ background: canvas }}>
      <span className="rounded-[6px] px-3 py-1.5 text-sm font-medium" style={{ background: fill, color: text }}>
        Button
      </span>
      <span className="text-sm font-medium" style={{ color: fill }}>
        Link
      </span>
      <span className="font-mono text-[10px] uppercase tracking-[0.12em]" style={{ color: label === "Dark" ? "#A1A1AA" : "#52525B" }}>
        {label}
      </span>
    </div>
  );
}

function Switch({ checked, label, onChange }: { checked: boolean; label: string; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-700)] disabled:opacity-50",
        checked ? "bg-[var(--brand-700)]" : "bg-[var(--border-1)]",
      )}
    >
      <span
        className={cn(
          "pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
          checked ? "translate-x-5" : "translate-x-0",
        )}
      />
    </button>
  );
}
