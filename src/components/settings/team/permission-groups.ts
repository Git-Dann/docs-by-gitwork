/**
 * How the permission catalog is laid out on screen: which rows sit under a product's
 * module row, and which presets are worth offering as a starting point.
 *
 * Shared by the role matrix (Settings → People & access → Roles) and one member's Access
 * dialog, so the two screens can't drift apart. Presentation only: nothing here changes
 * what is saved or what the server enforces.
 */

import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  PERMISSION_PRESETS,
  type PermissionDef,
} from "@/types/auth";

/**
 * A permission that does nothing without another one: the parent is what opens the page
 * the child acts on. Listed by hand rather than inferred from the catalog, because several
 * rows under a product have their own way in and must NOT be greyed out with it:
 *  - provenance, study and devsignal (Hiring) each gate their own route (module-gate.ts);
 *  - seeAllClients also scopes the task board and HQ, not only Portal;
 *  - clients.viewFinancials is what opens Money, which people hold without Portal (§141);
 *  - hr.*, backstage.*, tasks.publish and rateCard.view drive digests, notifications and
 *    HQ tiles of their own.
 */
export const PERMISSION_PARENT: Readonly<Record<string, string>> = {
  "pulse.manage": "pulse",
  "pulse.fixAgent": "pulse",
  "provenance.issue": "provenance",
  "code.manage": "codeclear",
  "code.viewRates": "codeclear",
  "docs.manage": "proposals",
  "docs.viewAdminTypes": "proposals",
  "docs.viewCosts": "proposals",
  "docs.share": "proposals",
  "clients.manage": "clients",
  "clients.shareTimeline": "clients",
  "support.manage": "support",
};

const LABEL_BY_ID = new Map<string, string>(
  PERMISSION_CATALOG.flatMap((g) => g.permissions).map((p) => [p.id, p.label]),
);

/** The label of the permission `id` needs first, or null when it stands on its own. */
export function parentLabel(id: string): string | null {
  const parent = PERMISSION_PARENT[id];
  return parent ? (LABEL_BY_ID.get(parent) ?? null) : null;
}

/** True when a row is shown indented under its product's module row. */
export function isSubRow(perm: PermissionDef, group: { permissions: readonly PermissionDef[] }): boolean {
  return perm.category !== "module" && group.permissions.some((p) => p.category === "module");
}

/**
 * Whether a checkbox can be ticked. An already-ticked box stays usable, so a grant made
 * before the parent was turned off can still be taken away.
 */
export function needsParent(id: string, granted: ReadonlySet<string> | readonly string[], checked: boolean): boolean {
  if (checked) return false;
  const parent = PERMISSION_PARENT[id];
  if (!parent) return false;
  const has = Array.isArray(granted) ? granted.includes(parent) : (granted as ReadonlySet<string>).has(parent);
  return !has;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
}

/**
 * Presets that are more than a role's own defaults. "Admin", "Staff (full)" and
 * "Developer" are exactly the role, so choosing the role already does what they do.
 */
export const START_FROM_PRESETS = PERMISSION_PRESETS.filter((p) => {
  const roleDefaults = (DEFAULT_ROLE_PERMISSIONS as Record<string, readonly string[]>)[p.role];
  return !roleDefaults || !sameSet(p.permissions, roleDefaults);
});
