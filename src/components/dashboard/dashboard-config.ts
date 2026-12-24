// Permission helper shared across the HQ dashboard.

import { isAtLeast } from "@/types/auth";

export type DashAccount = { role: string; permissions: string[] };

const isAdmin = (a: DashAccount) => isAtLeast(a.role, "ADMIN");

/** Admins/Super Admins bypass; everyone else needs the permission. */
export const can = (a: DashAccount, perm: string) => isAdmin(a) || a.permissions.includes(perm);
