"use client";

/**
 * Settings → Documents → General: the workspace-wide things every new document starts from.
 *
 * Every field here saves itself — after a short pause in typing, or when you leave the field —
 * and the pip in each section's header says when it has. The fields keep their own draft while
 * you type: they used to show the server's value and save on every keystroke, so a reply landing
 * mid-word put the box back a character and fast typing dropped letters.
 *
 * "Developer rates" and "Drive backup" used to sit here too. Their APIs are Super-Admin-only and
 * this page is open to anyone with `settings.general`, so for an Admin they failed silently. They
 * now live under Audit & privacy → Privacy & data.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { PlusIcon, TrashIcon } from "@heroicons/react/24/outline";
import { useUpdateWorkspaceBranding, useWorkspaceBrandingSettings } from "@/hooks/use-workspace-branding";
import { BrandingCard } from "@/components/settings/branding-card";
import { useWorkspaceIdentity } from "@/components/brand/workspace-identity-context";
import {
  useUpdateWorkspaceDefaults,
  useWorkspaceDefaults,
  type ObjectiveSnippet,
} from "@/hooks/use-workspace-defaults";
import { Button } from "@/components/ui/button";
import { ImagePicker } from "@/components/ui/image-picker";
import { LogoQuickSwap } from "@/components/ui/logo-quick-swap";
import { useToast } from "@/components/ui/toast";
import { SavedIndicator } from "@/components/settings/saved-indicator";
import { SettingsCard } from "@/components/settings/settings-card";

/** The bundled marks `LogoQuickSwap` offers. Anything else in the field is a custom logo. */
const BUNDLED_LOGOS = ["/foundry-logo.svg", "/gitwork-logo-home-page.png"];

const AUTOSAVE_DELAY_MS = 800;

/**
 * A text field that keeps its own draft and saves after a pause or on blur. It adopts the server's
 * value only while the person isn't mid-edit, so a save coming back never overwrites what they've
 * typed since.
 */
function useAutosavedText(serverValue: string | undefined, save: (value: string) => void) {
  const [value, setValue] = useState(serverValue ?? "");
  const latest = useRef(serverValue ?? "");
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });

  useEffect(() => {
    if (dirty.current) return;
    latest.current = serverValue ?? "";
    setValue(serverValue ?? "");
  }, [serverValue]);

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!dirty.current) return;
    dirty.current = false;
    saveRef.current(latest.current);
  }, []);

  const onChange = useCallback(
    (next: string) => {
      latest.current = next;
      dirty.current = true;
      setValue(next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, AUTOSAVE_DELAY_MS);
    },
    [flush],
  );

  // Leaving the page mid-pause still saves what was typed.
  useEffect(() => flush, [flush]);

  return { value, onChange, onBlur: flush };
}

export function GeneralTab() {
  const toast = useToast();
  const defaultsQuery = useWorkspaceDefaults();
  const updateDefaults = useUpdateWorkspaceDefaults();
  // Settings edits what is STORED, not the resolved render branding (§271).
  const brandingQuery = useWorkspaceBrandingSettings();
  const identity = useWorkspaceIdentity();
  const updateBranding = useUpdateWorkspaceBranding();

  const defaults = defaultsQuery.data;
  const branding = brandingQuery.data?.stored;

  const onSaveError = useCallback(
    (error: unknown) =>
      toast.error("Couldn't save", error instanceof Error ? error.message : "Please try again."),
    [toast],
  );

  const patchDefaults = useCallback(
    (input: Partial<{ preparedBy: string; team: string; contactDetails: string; objectiveSnippets: ObjectiveSnippet[] }>) =>
      updateDefaults.mutate(input, { onError: onSaveError }),
    [updateDefaults, onSaveError],
  );
  const patchBranding = useCallback(
    (input: Parameters<typeof updateBranding.mutate>[0]) => updateBranding.mutate(input, { onError: onSaveError }),
    [updateBranding, onSaveError],
  );

  const preparedBy = useAutosavedText(defaults?.preparedBy, (value) => patchDefaults({ preparedBy: value }));
  const team = useAutosavedText(defaults?.team, (value) => patchDefaults({ team: value }));
  const contactDetails = useAutosavedText(defaults?.contactDetails, (value) => patchDefaults({ contactDetails: value }));
  const internal = useAutosavedText(branding?.defaultConfidentialityInternal, (value) =>
    patchBranding({ defaultConfidentialityInternal: value }),
  );
  const external = useAutosavedText(branding?.defaultConfidentialityExternal, (value) =>
    patchBranding({ defaultConfidentialityExternal: value }),
  );

  const logo = branding?.brandLogoUrl ?? "";
  const logoIsCustom = logo.trim() !== "" && !BUNDLED_LOGOS.includes(logo.trim());
  const [customLogoOpen, setCustomLogoOpen] = useState(false);
  const showCustomLogo = customLogoOpen || logoIsCustom;

  return (
    <div className="proposal-form-theme space-y-6">
      {identity.isGitwork ? null : <BrandingCard />}

      {identity.isGitwork ? (
      <SettingsCard
        title="Logo"
        description="On covers and reports when a document has no logo of its own."
        right={<SavedIndicator mutation={updateBranding} />}
      >
        <div className="max-w-[240px]">
          <LogoQuickSwap value={logo} onChange={(value) => patchBranding({ brandLogoUrl: value })} />
        </div>
        {showCustomLogo ? (
          <div className="mt-3 max-w-md space-y-1.5">
            <span className="app-field-label">Custom logo</span>
            <ImagePicker
              value={logo}
              onChange={(value) => patchBranding({ brandLogoUrl: value })}
              previewClassName="h-36 w-full"
            />
          </div>
        ) : (
          <Button type="button" variant="tertiary" size="sm" className="mt-1" onClick={() => setCustomLogoOpen(true)}>
            Use a custom logo
          </Button>
        )}
      </SettingsCard>
      ) : null}

      <SettingsCard
        title="Sender details"
        description="Filled in on every new document."
        right={<SavedIndicator mutation={updateDefaults} />}
      >
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <TextField label="Prepared by" placeholder={identity.companyName} field={preparedBy} />
          <TextField label="Team" placeholder="Product & Delivery" field={team} />
          <TextField
            label="Contact details"
            placeholder={identity.isGitwork ? "hello@gitwork.co.uk" : identity.legal.email || "hello@example.com"}
            field={contactDetails}
          />
        </div>
      </SettingsCard>

      <SettingsCard
        title="Confidentiality"
        description="Printed on the cover. Each document picks Internal or External."
        right={<SavedIndicator mutation={updateBranding} />}
      >
        <div className="grid gap-4 xl:grid-cols-2">
          <TextAreaField label="Internal" field={internal} />
          <TextAreaField label="External" field={external} />
        </div>
      </SettingsCard>

      <SnippetsSection
        serverSnippets={defaults?.objectiveSnippets}
        onSave={(objectiveSnippets) => patchDefaults({ objectiveSnippets })}
        mutation={updateDefaults}
      />
    </div>
  );
}

type AutosavedField = ReturnType<typeof useAutosavedText>;

function TextField({ label, placeholder, field }: { label: string; placeholder?: string; field: AutosavedField }) {
  return (
    <label className="block space-y-1.5">
      <span className="app-field-label">{label}</span>
      <input
        type="text"
        value={field.value}
        onChange={(event) => field.onChange(event.target.value)}
        onBlur={field.onBlur}
        placeholder={placeholder}
        className="app-input text-base sm:text-sm"
      />
    </label>
  );
}

function TextAreaField({ label, field }: { label: string; field: AutosavedField }) {
  return (
    <label className="block space-y-1.5">
      <span className="app-field-label">{label}</span>
      <textarea
        value={field.value}
        onChange={(event) => field.onChange(event.target.value)}
        onBlur={field.onBlur}
        rows={4}
        className="app-textarea text-base sm:text-sm"
      />
    </label>
  );
}

interface SnippetRow {
  /** Client-side only, so a row keeps its identity (and focus) while its title changes. */
  id: string;
  title: string;
  description: string;
}

let snippetSeq = 0;
const nextSnippetId = () => `snippet-${++snippetSeq}`;

/** What gets stored: only rows with a title. A blank "Add snippet" row stays local until named. */
function toStored(rows: SnippetRow[]): ObjectiveSnippet[] {
  return rows
    .filter((row) => row.title.trim().length > 0)
    .map((row) => ({ title: row.title, description: row.description }));
}

function SnippetsSection({
  serverSnippets,
  onSave,
  mutation,
}: {
  serverSnippets: ObjectiveSnippet[] | undefined;
  onSave: (snippets: ObjectiveSnippet[]) => void;
  mutation: Parameters<typeof SavedIndicator>[0]["mutation"];
}) {
  // Rows are hydrated once from the server, then owned here: re-reading them after every save is
  // what used to re-key the rows and throw focus out of the field being typed in.
  const [rows, setRows] = useState<SnippetRow[] | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const lastSaved = useRef<string>("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<SnippetRow[] | null>(null);
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  });

  useEffect(() => {
    if (rows !== null || !serverSnippets) return;
    lastSaved.current = JSON.stringify(serverSnippets);
    setRows(serverSnippets.map((snippet) => ({ id: nextSnippetId(), ...snippet })));
  }, [rows, serverSnippets]);

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const next = pending.current;
    pending.current = null;
    if (!next) return;
    const stored = toStored(next);
    const serialised = JSON.stringify(stored);
    if (serialised === lastSaved.current) return;
    lastSaved.current = serialised;
    onSaveRef.current(stored);
  }, []);

  useEffect(() => flush, [flush]);

  function change(next: SnippetRow[], { now = false }: { now?: boolean } = {}) {
    setRows(next);
    pending.current = next;
    if (timer.current) clearTimeout(timer.current);
    if (now) flush();
    else timer.current = setTimeout(flush, AUTOSAVE_DELAY_MS);
  }

  function update(id: string, patch: Partial<Pick<SnippetRow, "title" | "description">>) {
    if (!rows) return;
    change(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  function add() {
    const row = { id: nextSnippetId(), title: "", description: "" };
    setFocusId(row.id);
    // Nothing to save yet: a row is stored once it has a title.
    setRows([...(rows ?? []), row]);
  }

  return (
    <SettingsCard
      title="Objective snippets"
      description="Ready-made objectives to pick from in a proposal."
      right={
        <>
          <SavedIndicator mutation={mutation} />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leadingIcon={<PlusIcon className="h-4 w-4" />}
            onClick={add}
            disabled={rows === null}
          >
            Add snippet
          </Button>
        </>
      }
    >
      {rows === null ? (
        <p className="text-sm text-[var(--text-4)]">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-[var(--text-3)]">No snippets yet.</p>
      ) : (
        <div className="space-y-2">
          <div className="hidden items-center gap-2 sm:flex" aria-hidden="true">
            <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,240px)_minmax(0,1fr)] gap-2">
              <span className="app-field-label">Title</span>
              <span className="app-field-label">Description</span>
            </div>
            <span className="w-9 shrink-0" />
          </div>
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.id} className="flex items-start gap-2">
                <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
                  <input
                    type="text"
                    value={row.title}
                    onChange={(event) => update(row.id, { title: event.target.value })}
                    onBlur={flush}
                    autoFocus={row.id === focusId}
                    placeholder="Reduce proposal cycle time"
                    aria-label="Title"
                    maxLength={200}
                    className="app-input text-base sm:text-sm"
                  />
                  <input
                    type="text"
                    value={row.description}
                    onChange={(event) => update(row.id, { description: event.target.value })}
                    onBlur={flush}
                    placeholder="Cut drafting and review time by at least 40%."
                    aria-label="Description"
                    maxLength={2000}
                    className="app-input text-base sm:text-sm"
                  />
                </div>
                <Button
                  type="button"
                  variant="tertiary"
                  size="icon-sm"
                  aria-label={row.title.trim() ? `Delete “${row.title.trim()}”` : "Delete snippet"}
                  onClick={() => change(rows.filter((entry) => entry.id !== row.id), { now: true })}
                >
                  <TrashIcon className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SettingsCard>
  );
}
