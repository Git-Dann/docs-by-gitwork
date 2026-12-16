"use client";

// One role's access (§383), opened from its row on Settings → Roles. Super Admin only, like the page.
//
// In two columns since §389, like Edit client: a rail of products down the side, each "n of m",
// and the chosen product's permissions beside it at one height. A search reaches across every
// product and fades the ones it found nothing in.
//
// The same list one member's Access dialog shows, for a whole role: product groups, each "n of m",
// sub-permissions indented under their module and blocked until it's on. HR records and expenses
// are given to one person at a time, never by a business's own role, so those rows say so instead
// of offering a box. Saving here saves this role only; everyone holding it updates within minutes.

import { useMemo, useState } from "react";
import { MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { SectionRail } from "@/components/ui/section-rail";
import { PermissionLabel } from "@/components/settings/permission-label";
import { isSubRow, needsParent, parentLabel } from "@/components/settings/team/permission-groups";
import { cn } from "@/lib/format";
import { ALL_PERMISSION_IDS, PERMISSION_CATALOG, PER_PERSON_PERMISSION_IDS, type PermissionDef, type ProductPermissions } from "@/types/auth";

function matches(perm: PermissionDef, product: string, q: string): boolean {
  if (!q) return true;
  const hay = `${product} ${perm.label} ${perm.description}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

export function RoleAccessDialog({
  label,
  builtIn,
  start,
  defaults,
  onClose,
  onSave,
}: {
  /** The role's name, as the business calls it. */
  label: string;
  /** A built-in role can hold per-person permissions by role; a business's own role can't. */
  builtIn: boolean;
  /** What the role can do now. */
  start: readonly string[];
  /** Foundry's defaults for a built-in role, offered as a starting point. */
  defaults?: readonly string[];
  onClose: () => void;
  /** Saves the role's list. Throws with a message to show when it can't. */
  onSave: (permissions: string[]) => Promise<void>;
}) {
  const [perms, setPerms] = useState<string[]>(() => [...start]);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  // The product the pane shows. A search shows every product it found something in instead.
  const [product, setProduct] = useState<string>(() => PERMISSION_CATALOG[0]?.product ?? "");
  const q = query.trim().toLowerCase();
  const granted = useMemo(() => new Set(perms), [perms]);
  const dirty = !sameList(perms, start);
  const onCount = perms.filter((id) => ALL_PERMISSION_IDS.includes(id)).length;
  const atDefaults = !!defaults && sameList(perms, defaults);

  const groups = PERMISSION_CATALOG.map((g) => ({ group: g, rows: g.permissions.filter((p) => matches(p, g.product, q)) })).filter(
    (g) => g.rows.length > 0,
  );
  const found = new Set(groups.map((g) => g.group.product));
  const current = PERMISSION_CATALOG.find((g) => g.product === product) ?? PERMISSION_CATALOG[0];
  const shown = q ? groups : current ? [{ group: current, rows: [...current.permissions] }] : [];

  const toggle = (id: string) => setPerms((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  // What a role may be given in a product: everything but per-person rows on a business's own role.
  const givable = (g: ProductPermissions) => g.permissions.filter((p) => builtIn || !PER_PERSON_PERMISSION_IDS.includes(p.id)).map((p) => p.id);
  const setAll = (g: ProductPermissions, on: boolean) => {
    const ids = new Set(g.permissions.map((p) => p.id));
    setPerms((prev) => (on ? [...new Set([...prev, ...givable(g)])] : prev.filter((id) => !ids.has(id))));
  };

  const requestClose = () => {
    if (saving) return;
    if (dirty) setConfirmingDiscard(true);
    else onClose();
  };

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await onSave(perms);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save");
      setSaving(false);
    }
  }

  const countOf = (g: ProductPermissions) => g.permissions.filter((p) => granted.has(p.id)).length;

  return (
    <Modal
      open
      onClose={requestClose}
      labelledById="role-access-title"
      panelClassName="flex w-full max-w-4xl flex-col max-h-[calc(100dvh-5rem)] sm:max-h-[calc(100dvh-2rem)]"
    >
      <div data-role-access className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--border-2)] px-5 py-4 sm:px-6">
        <div className="min-w-0">
          <h2 id="role-access-title" className="truncate text-lg font-semibold tracking-[-0.02em] text-[var(--text-1)]">
            What {label} can do
          </h2>
          <p className="text-[12px] text-[var(--text-4)]">
            {onCount} of {ALL_PERMISSION_IDS.length} switched on. Change one person from their Access on Members.
          </p>
        </div>
        <Button type="button" variant="tertiary" size="icon-sm" onClick={requestClose} aria-label="Close">
          <XMarkIcon className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <SectionRail
          label="Products"
          active={q ? "" : (current?.product ?? "")}
          onSelect={(id) => {
            setProduct(id);
            setQuery("");
          }}
          items={PERMISSION_CATALOG.map((g) => {
            const n = countOf(g);
            return {
              id: g.product,
              label: g.product,
              badge: `${n} of ${g.permissions.length}`,
              muted: !!q && !found.has(g.product),
            };
          })}
        />

        {/* One product at a time, at one height, so moving between them doesn't resize the dialog. */}
        <div className="flex min-h-0 flex-1 flex-col sm:h-[540px]">
          <div className="shrink-0 px-5 pt-4 sm:px-7 sm:pt-5">
            <label className="relative block">
              <span className="sr-only">Find a permission</span>
              <MagnifyingGlassIcon
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find a permission: rates, Slack, delete…"
                className="app-input pl-9 text-base sm:text-sm"
              />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-3 sm:px-7">
            {shown.length === 0 ? (
              <p className="py-4 text-sm text-[var(--text-3)]">Nothing matches &ldquo;{query.trim()}&rdquo;.</p>
            ) : (
              shown.map(({ group, rows }) => {
                const n = countOf(group);
                const canGive = givable(group);
                const allOn = canGive.length > 0 && canGive.every((id) => granted.has(id));
                return (
                  <section key={group.product} className="mb-4 last:mb-0">
                    <div className="flex items-center justify-between gap-3 border-b border-[var(--border-3)] pb-2">
                      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-1)]">
                        {group.product}
                        <span className="ml-2 text-[12px] font-normal tabular-nums text-[var(--text-4)]">
                          {n} of {group.permissions.length}
                        </span>
                      </h3>
                      {q ? null : (
                        <Button type="button" variant="tertiary" size="xs" onClick={() => setAll(group, !allOn)} disabled={saving || canGive.length === 0}>
                          {allOn ? "Turn all off" : "Turn all on"}
                        </Button>
                      )}
                    </div>
                    <div className="divide-y divide-[var(--border-3)]">
                      {rows.map((perm) => {
                        const sub = isSubRow(perm, group);
                        if (!builtIn && PER_PERSON_PERMISSION_IDS.includes(perm.id)) {
                          return (
                            <div key={perm.id} className={cn("flex items-start gap-2.5 py-2.5 pr-1", sub && "pl-6")}>
                              <span aria-hidden className="mt-0.5 w-4 shrink-0 text-center text-[var(--text-4)]">
                                –
                              </span>
                              <PermissionLabel
                                perm={perm}
                                note={<span className="text-[11px] text-[var(--text-4)]">Given per person, on Members</span>}
                              />
                            </div>
                          );
                        }
                        const checked = granted.has(perm.id);
                        const blocked = needsParent(perm.id, granted, checked);
                        const needs = blocked ? parentLabel(perm.id) : null;
                        return (
                          <label
                            key={perm.id}
                            title={needs ? `Turn on ${needs} first` : undefined}
                            className={cn(
                              "flex items-start gap-2.5 py-2.5 pr-1",
                              sub && "pl-6",
                              blocked ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                            )}
                          >
                            <input
                              type="checkbox"
                              className="app-checkbox mt-0.5 shrink-0"
                              checked={checked}
                              onChange={() => toggle(perm.id)}
                              disabled={saving || blocked}
                              aria-label={perm.label}
                            />
                            <PermissionLabel perm={perm} />
                          </label>
                        );
                      })}
                    </div>
                  </section>
                );
              })
            )}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3.5 sm:px-6">
        {confirmingDiscard ? (
          <>
            <p className="mr-auto text-sm text-[var(--text-2)]">Discard your changes?</p>
            <Button type="button" variant="secondary" onClick={() => setConfirmingDiscard(false)}>
              Keep editing
            </Button>
            <Button type="button" variant="danger" onClick={onClose}>
              Discard
            </Button>
          </>
        ) : (
          <>
            {error ? (
              <p role="alert" className="mr-auto min-w-0 text-sm text-[var(--danger-500)]">
                {error}
              </p>
            ) : defaults ? (
              <Button
                type="button"
                variant="tertiary"
                className="mr-auto"
                onClick={() => setPerms([...defaults])}
                disabled={saving || atDefaults}
                title="Foundry's starting point for this role. Nothing changes until you save."
              >
                Use Foundry&rsquo;s defaults
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" variant="primary" onClick={() => void save()} loading={saving} disabled={!dirty}>
              Save
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}
