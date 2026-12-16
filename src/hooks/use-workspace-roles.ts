/**
 * The business's roles, as the UI names them (§379). One query, shared by every team list,
 * role picker and label, so a rename on the Roles page shows everywhere at once.
 *
 * Until it loads (or for a guest, who may not read it), labels fall back to Foundry's own
 * names, so nothing ever renders blank.
 */

"use client";

import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { getWorkspaceRoles, type WorkspaceRoleRow } from "@/lib/api";
import { ROLE_IDS, canManageRole, roleLabel as defaultRoleLabel } from "@/types/auth";

export const WORKSPACE_ROLES_KEY = ["workspace-roles"] as const;

export function useWorkspaceRoles(opts: { enabled?: boolean } = {}) {
  const query = useQuery({
    queryKey: WORKSPACE_ROLES_KEY,
    queryFn: getWorkspaceRoles,
    staleTime: 60_000,
    enabled: opts.enabled ?? true,
  });
  const roles: WorkspaceRoleRow[] = useMemo(() => query.data?.roles ?? [], [query.data]);

  /** What a member's role is called: their custom role's name, else the built-in's. */
  const labelFor = useCallback(
    (role: string, customRole?: string | null): string => {
      if (customRole) {
        const own = roles.find((r) => r.key === customRole);
        if (own) return own.label;
      }
      return roles.find((r) => r.key === role)?.label ?? defaultRoleLabel(role);
    },
    [roles],
  );

  /**
   * The roles `actorRole` may hand out, strongest first: built-ins and live custom roles whose
   * level is below the actor's (a Super Admin may hand out any). Before the list loads, the
   * built-ins alone, so a picker is never empty.
   */
  const assignableBy = useCallback(
    (actorRole: string): { key: string; label: string; level: string; builtIn: boolean }[] => {
      const list = roles.length
        ? roles.filter((r) => !r.archived)
        : ROLE_IDS.map((id) => ({
            key: id,
            label: defaultRoleLabel(id),
            level: id,
            builtIn: true,
          }));
      return list
        .filter((r) => canManageRole(actorRole, r.level))
        .map((r) => ({ key: r.key, label: r.label, level: r.level, builtIn: r.builtIn }));
    },
    [roles],
  );

  /** Each role's HQ dashboard (§381), for Admins; empty for everyone else. */
  const dashboards = useMemo(() => query.data?.dashboards ?? {}, [query.data]);

  return { ...query, roles, labelFor, assignableBy, dashboards };
}
