/**
 * A business's own roles (§379).
 *
 * Foundry has five built-in roles (src/types/auth.ts: SUPER_ADMIN, ADMIN, STAFF, DEVELOPER,
 * GUEST). Their ids are stored on every membership, checked by rank in ~80 places and never
 * change. What a business can change, without a code change, is:
 *
 *   • the NAME and description of any built-in role (`labels`): Gitwork calls STAFF "HR" and
 *     DEVELOPER "Team", but the stored id stays STAFF / DEVELOPER;
 *   • roles of its OWN (`custom`): a name, a description, its own permission list, and a
 *     `level`, the built-in role it sits on. The level carries the rank and the safety rules
 *     (who may assign it, whether it counts as external), so a custom role can never be more
 *     powerful than its level, and `WorkspaceMember.role` stores the level while
 *     `WorkspaceMember.customRole` stores the key.
 *
 * Stored on `Workspace.roleSettings`; edited by Super Admins only (src/server/roles.ts).
 * Framework-free: the client (labels, pickers) and the server (permission resolution) both
 * read it, so the two can never disagree about what a role is called or what it grants.
 */

import {
  ALL_PERMISSION_IDS,
  PER_PERSON_PERMISSION_IDS,
  ROLES,
  ROLE_IDS,
  isValidPermissionId,
  type RoleId,
} from "@/types/auth";

/** The built-in roles a custom role may sit on. Never SUPER_ADMIN: that is implicit-all. */
export const ROLE_LEVELS = ["ADMIN", "STAFF", "DEVELOPER", "GUEST"] as const;
export type RoleLevel = (typeof ROLE_LEVELS)[number];

export const ROLE_LABEL_MAX = 40;
export const ROLE_DESCRIPTION_MAX = 240;
/** Enough for any real business; a cap so the Roles page and the pickers stay usable. */
export const CUSTOM_ROLE_LIMIT = 30;
/** Every custom key starts with this, so one can never be mistaken for a built-in id. */
export const CUSTOM_ROLE_PREFIX = "custom-";

export interface BuiltInRoleLabel {
  label?: string;
  description?: string;
}

export interface CustomRoleDef {
  key: string;
  label: string;
  description: string;
  level: RoleLevel;
  permissions: string[];
  createdAt: string;
  archivedAt?: string | null;
}

export interface RoleSettings {
  labels: Partial<Record<RoleId, BuiltInRoleLabel>>;
  custom: CustomRoleDef[];
}

export const EMPTY_ROLE_SETTINGS: RoleSettings = { labels: {}, custom: [] };

/** One role as the UI shows it: a built-in (with its business's name) or a custom one. */
export interface WorkspaceRole {
  /** What a picker sends: a built-in id, or a custom role's key. */
  key: string;
  label: string;
  description: string;
  /** The built-in role that carries this one's rank. A built-in role is its own level. */
  level: RoleId;
  builtIn: boolean;
  archived: boolean;
  /** The name Foundry ships with, for a built-in role a business has renamed. */
  defaultLabel?: string;
  /** A custom role's own permissions. Built-in roles read the matrix instead. */
  permissions?: string[];
}

const str = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

export function isRoleLevel(v: unknown): v is RoleLevel {
  return typeof v === "string" && (ROLE_LEVELS as readonly string[]).includes(v);
}

export function isBuiltInRoleId(v: unknown): v is RoleId {
  return typeof v === "string" && (ROLE_IDS as readonly string[]).includes(v);
}

/**
 * A custom role's permissions, cleaned: known ids only, in catalogue order, and never the
 * per-person ones (HR records, expenses). Those are granted to a named person, never by
 * role, which is the same rule the ADMIN default follows.
 */
export function cleanRolePermissions(ids: readonly unknown[]): string[] {
  const set = new Set(
    ids.filter((x): x is string => typeof x === "string" && isValidPermissionId(x) && !PER_PERSON_PERMISSION_IDS.includes(x)),
  );
  return ALL_PERMISSION_IDS.filter((id) => set.has(id));
}

/** Coerce a stored value into well-formed settings. Anything malformed is dropped, not guessed. */
export function normalizeRoleSettings(raw: unknown): RoleSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const labels: RoleSettings["labels"] = {};
  const rawLabels = (o.labels && typeof o.labels === "object" ? o.labels : {}) as Record<string, unknown>;
  for (const id of ROLE_IDS) {
    const entry = rawLabels[id];
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const label = str(e.label, ROLE_LABEL_MAX);
    const description = str(e.description, ROLE_DESCRIPTION_MAX);
    if (label || description) labels[id] = { ...(label ? { label } : {}), ...(description ? { description } : {}) };
  }
  const custom: CustomRoleDef[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(o.custom) ? o.custom : []) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const key = typeof e.key === "string" ? e.key : "";
    const label = str(e.label, ROLE_LABEL_MAX);
    if (!key.startsWith(CUSTOM_ROLE_PREFIX) || seen.has(key) || !label || !isRoleLevel(e.level)) continue;
    seen.add(key);
    custom.push({
      key,
      label,
      description: str(e.description, ROLE_DESCRIPTION_MAX),
      level: e.level,
      permissions: cleanRolePermissions(Array.isArray(e.permissions) ? e.permissions : []),
      createdAt: typeof e.createdAt === "string" ? e.createdAt : new Date(0).toISOString(),
      archivedAt: typeof e.archivedAt === "string" ? e.archivedAt : null,
    });
  }
  return { labels, custom };
}

/** The live custom role for a key, or null (unknown or archived). */
export function activeCustomRole(settings: RoleSettings, key: string | null | undefined): CustomRoleDef | null {
  if (!key) return null;
  return settings.custom.find((c) => c.key === key && !c.archivedAt) ?? null;
}

/**
 * The base a member's permissions are resolved from when they hold a custom role, for
 * `resolveEffectivePermissions`'s fourth argument:
 *   • undefined: no custom role, so the built-in role's matrix row applies;
 *   • the custom role's permissions, when it exists;
 *   • [] when the key names a role that has gone. Fail CLOSED: a dangling key grants
 *     nothing, rather than falling back to the level's (possibly broader) matrix row.
 */
export function customRoleBase(settings: RoleSettings, customRole: string | null | undefined): string[] | undefined {
  if (!customRole) return undefined;
  return activeCustomRole(settings, customRole)?.permissions ?? [];
}

/** What a built-in role is called in this business. */
export function builtInRoleLabel(settings: RoleSettings, id: string): string {
  const own = isBuiltInRoleId(id) ? settings.labels[id]?.label : undefined;
  return own || ROLES.find((r) => r.id === id)?.label || id;
}

/** What a member's role is called: their custom role's name, else their built-in role's. */
export function memberRoleLabel(settings: RoleSettings, role: string, customRole?: string | null): string {
  if (customRole) {
    const def = settings.custom.find((c) => c.key === customRole);
    if (def) return def.label;
  }
  return builtInRoleLabel(settings, role);
}

/** The key a picker shows as selected for a member. */
export function memberRoleKey(role: string, customRole?: string | null): string {
  return customRole || role;
}

/**
 * Every role in this business, built-ins first (strongest to weakest), then custom roles
 * grouped under their level. Archived custom roles only when asked for.
 */
export function listWorkspaceRoles(settings: RoleSettings, opts: { includeArchived?: boolean } = {}): WorkspaceRole[] {
  const out: WorkspaceRole[] = [];
  for (const r of ROLES) {
    const own = settings.labels[r.id];
    out.push({
      key: r.id,
      label: own?.label || r.label,
      description: own?.description || r.description,
      level: r.id,
      builtIn: true,
      archived: false,
      ...(own?.label && own.label !== r.label ? { defaultLabel: r.label } : {}),
    });
    for (const c of settings.custom) {
      if (c.level !== r.id || (c.archivedAt && !opts.includeArchived)) continue;
      out.push({
        key: c.key,
        label: c.label,
        description: c.description,
        level: c.level,
        builtIn: false,
        archived: !!c.archivedAt,
        permissions: c.permissions,
      });
    }
  }
  return out;
}

/**
 * Turn what a picker sent into what a membership stores. A built-in id stores itself with
 * no custom role; a live custom key stores its level plus the key. Anything else is null,
 * which the caller turns into a 400.
 */
export function resolveRoleAssignment(
  settings: RoleSettings,
  key: string,
): { role: RoleId; customRole: string | null } | null {
  if (isBuiltInRoleId(key)) return { role: key, customRole: null };
  const def = activeCustomRole(settings, key);
  return def ? { role: def.level, customRole: def.key } : null;
}

/** A new custom key from a label, unique among the ones the business already has. */
export function makeCustomRoleKey(label: string, existing: readonly string[]): string {
  const slug =
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 30) || "role";
  let key = `${CUSTOM_ROLE_PREFIX}${slug}`;
  for (let n = 2; existing.includes(key); n++) key = `${CUSTOM_ROLE_PREFIX}${slug}-${n}`;
  return key;
}

/**
 * Is this name free? Two live roles may not share a name, case-insensitively, or nobody
 * could tell them apart in a picker. `exceptKey` is the role being renamed.
 */
export function isRoleLabelFree(settings: RoleSettings, label: string, exceptKey?: string): boolean {
  const want = label.trim().toLowerCase();
  return !listWorkspaceRoles(settings).some((r) => r.key !== exceptKey && r.label.trim().toLowerCase() === want);
}
