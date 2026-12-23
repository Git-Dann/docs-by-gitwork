"use client";

// Client-side permission checks for UI gating (hiding fields/sections). Backed by
// useAccount, which reads the DB-resolved permission set from /api/account — so UI
// gating stays consistent with the server-side field gates (no stale-JWT skew).
//
// IMPORTANT: this is cosmetic. The server is always authoritative — gated data is
// blanked in the API response regardless of what the client renders.

import { useAccount } from "@/hooks/use-account";
import { useHydrated } from "@/hooks/use-hydrated";
import { isAtLeast, isSuperAdmin, isExternalRole } from "@/types/auth";
import { workspaceHasModule } from "@/lib/workspace-modules";

export function usePermissions() {
  const account = useAccount();
  // While hydrating, answer as the server did: no account yet. The server never has one (the
  // query runs in the browser), but a component hydrating inside a <Suspense> boundary can find
  // it already cached by the shell, and would then render elements the server never sent (#418, §441).
  const hydrated = useHydrated();
  const data = hydrated ? account.data : undefined;
  const isPending = account.isPending || !hydrated;
  const role = data?.role ?? "";
  const permissions = data?.permissions ?? [];
  const showDevRates = data?.showDevRates ?? false;
  const can = (id: string) => isSuperAdmin(role) || permissions.includes(id);
  const workspaceModules = data?.workspaceModules ?? null;

  return {
    role,
    /** The person's effective permission ids, for a rule shared with the server (e.g. `teamSeesInvoices`). */
    permissions,
    isPending,
    can,
    /**
     * Does this user's BUSINESS have the module (src/lib/workspace-modules.ts)? Separate
     * from `can`, which is about the person: a Super Admin of a business without Pulse
     * passes `can("pulse")` and fails this. Hide entry points on this; the middleware is
     * what actually refuses.
     */
    hasModule: (id: string) => workspaceHasModule(id, workspaceModules),
    // Role tier checks — used by gates that don't fit a single permission
    // (e.g. moving devs between Bench / Off Bench, which is admin+ only).
    isAdminOrAbove: isAtLeast(role, "ADMIN"),
    /** Outside Gitwork — see isExternalRole. Hides surfaces that act AS the agency. */
    isExternal: isExternalRole(role),
    isSuperAdmin: isSuperAdmin(role),
    // Field gates — rate/financial fields also respect the workspace showDevRates toggle
    // (Settings → Privacy & data → Who sees money) so admins can hide them for demos.
    canViewRates: can("code.viewRates") && showDevRates,
    canViewCosts: can("docs.viewCosts"),
    canViewRateCard: can("rateCard.view") && showDevRates,
    canViewClientFinancials: can("clients.viewFinancials") && showDevRates,
    // Off → Docs is scoped to the lightweight types (no proposals/contracts). Default off for devs.
    canViewAdminDocTypes: can("docs.viewAdminTypes"),
    // Action gates (view vs manage + high-risk)
    canRunFixAgent: can("pulse.fixAgent"),
    /** Triage Pulse findings (send to board, accept risk, dismiss). Mirrors server canManagePulse. */
    canManagePulse: can("pulse.manage"),
    canManageCode: can("code.manage"),
    // HR (docs/hr-platform.md): per-person grants, never role defaults.
    canManageHr: can("hr.manage"),
    canViewHrSensitive: can("hr.viewSensitive"),
    // DevSignal vetting pipeline — admin-only feature perm (default-off).
    canManageDevSignal: can("devsignal"),
    // Editing scoring weights + calibration is Super Admin only.
    canCalibrateDevSignal: isSuperAdmin(role),
    canManageDocs: can("docs.manage"),
    canShareDocs: can("docs.share"),
    canManageClients: can("clients.manage"),
    canShareClientTimeline: can("clients.shareTimeline"),
    canViewPulse: can("pulse"),
    // Provenance: holding the module is a read-only register. Striking or withdrawing a Countermark
    // is a separate high-risk action, because the issuer's name goes on a certificate a
    // client, insurer or acquirer relies on.
    canViewProvenance: can("provenance"),
    canIssueCountermark: can("provenance.issue"),
    /** Open Care, read, reply and triage. See `canUseSupport` in effective-user.ts. */
    canUseSupport: can("support"),
    canViewMonitors: can("monitors"),
    canManageSupport: can("support.manage"),
    // Study is an optional tool under Pulse, gated by the admin-only `study` feature perm
    // (default-off). View and manage collapse to one gate — Admins/Super Admins only.
    canManageStudy: can("study"),
    // Add, edit and delete starters: Super Admin, or the grantable `starters.manage` (§289).
    canManageStarters: isSuperAdmin(role) || (!isExternalRole(role) && permissions.includes("starters.manage")),
    // Everyone inside the business opens Starters, copies and downloads (§289); editing is
    // `canManageStarters` above. Mirrors canUseStarters / canEditStarters on the server.
    canUseStarters: !isExternalRole(role) && Boolean(role),
    // Analytics ("GA4 for Foundry") is Super-Admin-ONLY — cross-workspace delivery, output and
    // AI-usage insight. Role-gated, not a grantable feature perm (like Curator / Starters).
    canViewAnalytics: isSuperAdmin(role),
    // Handbook (internal developer knowledgebase): everyone reads it, but only Admin + Super Admin
    // create/edit/delete. Developers and staff NEVER write to it (role-gated, not grantable).
    canManageHandbook: isAtLeast(role, "ADMIN"),
    // May TRIGGER fresh AI generation (spends tokens): Docs authoring, Care drafts + report
    // narratives, meeting/Slack summaries, Pulse scans + discovery. Admin/Super Admin by default;
    // grantable per person via `ai.generate`. Non-holders read cached AI output only. Use this to
    // hide/disable AI trigger buttons so non-holders don't hit a 403 wall. NB: fetching Scribe
    // meeting notes is exempt — it stays available to everyone regardless of this flag.
    canGenerateAi: isAtLeast(role, "ADMIN") || permissions.includes("ai.generate"),
  };
}
