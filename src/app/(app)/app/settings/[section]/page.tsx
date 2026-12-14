import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { findSessionMembership } from "@/server/auth/home-membership";
import { AppShell } from "@/components/app-shell";
import { AccountSettingsPanel } from "@/components/account-settings-panel";
import dynamic from "next/dynamic";
import { SettingsShell, type SettingsSectionId } from "@/components/settings/settings-shell";
import { NotificationsSection } from "@/components/settings/notifications-section";
import { AuditLogSection } from "@/components/settings/audit-log-section";
import { PrivacySection } from "@/components/settings/privacy-section";
import { LabsPanel } from "@/components/settings/labs-panel";
import { PeopleAccess } from "@/components/settings/people-shell";
import { isAtLeast, isSuperAdmin } from "@/types/auth";
import { showsBilling } from "@/lib/billing-rules";
import { BillingPanel } from "@/components/settings/billing-panel";

// Code-split the heavy (~2.3k-line) settings-panel module: each tab ships as its own
// chunk, loaded only when that section is opened — so the default Account landing no
// longer downloads the JS for every other tab.
const GeneralTab = dynamic(() => import("@/components/settings-panel").then((m) => ({ default: m.GeneralTab })));
const TemplatesTab = dynamic(() => import("@/components/settings-panel").then((m) => ({ default: m.TemplatesTab })));
const RateCardTab = dynamic(() => import("@/components/settings-panel").then((m) => ({ default: m.RateCardTab })));
const IntegrationsTab = dynamic(() => import("@/components/settings-panel").then((m) => ({ default: m.IntegrationsTab })));
const AgentsPanel = dynamic(() => import("@/components/settings/agents-panel").then((m) => ({ default: m.AgentsPanel })));
const ChecksPanel = dynamic(() => import("@/components/settings/checks-panel").then((m) => ({ default: m.ChecksPanel })));
const CuratorPanel = dynamic(() => import("@/components/settings/curator/curator-panel").then((m) => ({ default: m.CuratorPanel })));
const AppearancePanel = dynamic(() => import("@/components/settings/appearance-panel").then((m) => ({ default: m.AppearancePanel })));
const ForemanPanel = dynamic(() => import("@/components/settings/foreman/foreman-panel").then((m) => ({ default: m.ForemanPanel })));
const DispatchSettingsPanel = dynamic(() => import("@/components/settings/dispatch-settings-panel").then((m) => ({ default: m.DispatchSettingsPanel })));
const KnowledgeBasePanel = dynamic(() => import("@/components/settings/knowledge-base-panel").then((m) => ({ default: m.KnowledgeBasePanel })));
const BankDetailsPanel = dynamic(() => import("@/components/settings/bank-details-panel").then((m) => ({ default: m.BankDetailsPanel })));
const TuningPanel = dynamic(() => import("@/components/settings/tuning-panel").then((m) => ({ default: m.TuningPanel })));
const KnowledgeLibrary = dynamic(() => import("@/components/settings/knowledge-library").then((m) => ({ default: m.KnowledgeLibrary })));
const DeveloperTab = dynamic(() =>
  import("@/components/settings-panel").then((m) => ({ default: m.DeveloperTab })),
);
const LaunchpadTemplatesTab = dynamic(() =>
  import("@/components/settings/launchpad/templates-tab").then((m) => ({
    default: m.LaunchpadTemplatesTab,
  })),
);
const OnboardingFormsTab = dynamic(() =>
  import("@/components/settings/onboarding/forms-tab").then((m) => ({ default: m.OnboardingFormsTab })),
);
const DependenciesPanel = dynamic(() =>
  import("@/components/settings/dependencies-panel").then((m) => ({ default: m.DependenciesPanel })),
);
const McpAdminPanel = dynamic(() =>
  import("@/components/settings/mcp-admin-panel").then((m) => ({ default: m.McpAdminPanel })),
);

const VALID_SECTIONS: SettingsSectionId[] = [
  "account",
  "notifications",
  "connected-apps",
  "general",
  "branding",
  "templates",
  "bank", // bank details and payment terms for invoices (§340), Super Admin
  "onboarding",
  "launchpad",
  "content",
  "rate-card",
  "people",
  "team",
  "roles",
  "integrations",
  "agents",
  "checks",
  "curator",
  "foreman",
  "dispatch",
  "knowledge", // Dispatch's data pool: sources, state, switches (§244)
  "library", // files uploaded for Dispatch to read (§245)
  "tuning", // rated answers, reviewed and fixed at the source (§304)
  "appearance",
  "mcp",
  "agents-checks", // legacy — redirects to "agents"
  "labs", // internal/experimental entry points (Super Admin) — see labs-panel.tsx
  "analytics", // link-out rail entry — redirects to the full-page /app/analytics
  "audit",
  "developer",
  "dependencies", // what Foundry runs on and what's out of date (§252), Admin+
  "privacy",
  "billing", // a billed business's owners only (§272); 404 for everyone else
  "workspace", // legacy
];

// Sections only Super Admins may open (the role matrix editor). MCP is no longer
// here — the page itself is permission-gated (mcp.connect) and self-gates its
// workspace-toggle section to Super Admins internally.
const SUPER_ADMIN_SECTIONS = new Set<SettingsSectionId>(["bank", "roles", "curator", "labs", "dispatch", "knowledge", "library", "tuning"]);

// Admin-or-above sections that are NOT per-role toggles (member management + legacy).
// "people" (Members + the Roles tab) is admin-or-above; the Roles tab self-gates to Super Admin.
// "connected-apps" is now permission-driven via mcp.connect (see SETTINGS_SECTION_PERMISSION)
// so Staff/Developers granted it can self-connect Claude.
const ADMIN_ONLY_SECTIONS = new Set<SettingsSectionId>([
  "people",
  "team",
  "rate-card",
  "workspace",
  "onboarding",
  "launchpad",
  "foreman",
  "appearance",
  "dependencies",
]);

// Old standalone routes now live in different sections — redirect for back-compat.
const PEOPLE_REDIRECTS: Partial<Record<SettingsSectionId, string>> = {
  team: "/app/settings/people",
  roles: "/app/settings/people?tab=roles",
  // Old combined "agents-checks" page split into two separate sections in the rail.
  // Land legacy bookmarks on the AI agents page; users wanting checks just click across.
  "agents-checks": "/app/settings/agents",
  // Branding + Content folded into Document defaults (the merged "general" section).
  // Any bookmark to the old URLs lands on the merged page — same content, one URL.
  branding: "/app/settings/general",
  content: "/app/settings/general",
  // Connected apps folded into MCP — one page for self-connect + (for Super Admins)
  // the workspace toggle. Same content, one URL.
  "connected-apps": "/app/settings/mcp",
  // Analytics is a full-page surface, not a settings panel — the rail links straight to it,
  // and any direct hit on the settings URL redirects out.
  analytics: "/app/analytics",
};

// Settings sub-sections gated by an individual matrix permission. A Super Admin can
// grant/remove each per role; ADMIN holds them all by default (see DEFAULT_ROLE_PERMISSIONS).
const SETTINGS_SECTION_PERMISSION: Partial<Record<SettingsSectionId, string>> = {
  general: "settings.general",
  templates: "settings.templates",
  integrations: "settings.integrations",
  agents: "settings.agents",
  checks: "settings.agents",
  audit: "settings.audit",
  developer: "settings.developer",
  privacy: "settings.privacy",
  // Anyone holding mcp.connect (Admins by default; Staff/Developers via the
  // matrix) can open the page to self-connect Claude. The workspace-toggle
  // section inside is additionally gated to Super Admins (page-level, not here).
  mcp: "mcp.connect",
};

const SECTION_META: Record<SettingsSectionId, { title: string; subtitle: string }> = {
  account: {
    title: "Profile",
    subtitle: "Your photo, name and sign-in.",
  },
  notifications: {
    title: "Notifications",
    subtitle: "What you're told about, and where.",
  },
  // Legacy URL — present in the meta so the type stays exhaustive; the page-level
  // redirect (PEOPLE_REDIRECTS) catches this slug before this meta is ever read.
  "connected-apps": {
    title: "Connected apps",
    subtitle: "Merged into MCP — connect Claude from Settings → MCP.",
  },
  mcp: {
    title: "Claude (MCP)",
    subtitle: "Connect Claude to Foundry.",
  },
  general: {
    title: "Document defaults",
    subtitle: "What every new document starts with: logo, sender details, confidentiality and snippets.",
  },
  branding: {
    title: "Branding",
    subtitle: "Workspace logo — fallback for documents without their own.",
  },
  templates: {
    title: "Templates",
    subtitle: "The starting point for each kind of document. The ticked one is the default.",
  },
  onboarding: {
    title: "Onboarding",
    subtitle: "The forms clients fill in when you send them an onboarding link.",
  },
  launchpad: {
    title: "Launchpad",
    subtitle: "What we need from each client to start and ship, as a checklist they work through.",
  },
  content: {
    title: "Boilerplate copy",
    subtitle: "Confidentiality statements and reusable objective snippets for proposals.",
  },
  "rate-card": {
    title: "Rate card",
    subtitle: "Team members and day rates used in proposal costing.",
  },
  people: {
    title: "People & access",
    subtitle: "Members, invites, and what each role can open.",
  },
  team: {
    title: "Team",
    subtitle: "Invite members and manage workspace access.",
  },
  roles: {
    title: "Roles & permissions",
    subtitle: "Define what each role can see and do across every product.",
  },
  integrations: {
    title: "Integrations",
    subtitle: "The AI provider, Google, Slack and outbound email.",
  },
  agents: {
    title: "AI agents",
    subtitle: "Switch each AI agent on or off, and give it its own prompt or model.",
  },
  checks: {
    title: "Pulse checks",
    subtitle: "Choose which Pulse checks run, and how their issues are named and graded.",
  },
  curator: {
    title: "Curator",
    subtitle: "Weekly tidy of the starters library and noisy checks.",
  },
  knowledge: {
    title: "Knowledge base",
    subtitle: "What Dispatch can read, whether it's working, and what to connect.",
  },
  library: {
    title: "Library",
    subtitle: "Files Dispatch can read and quote, and who it reads them for.",
  },
  bank: {
    title: "Bank details",
    subtitle: "How clients pay you: printed on every invoice, quote and reminder the business suite writes.",
  },
  tuning: {
    title: "Tuning",
    subtitle: "Rated answers, your words and rules, approved answers and tests. Nothing goes live until you publish.",
  },
  dispatch: {
    title: "Dispatch",
    subtitle: "Switch the assistant on for the team, and keep an eye on AI spend.",
  },
  foreman: {
    title: "Foreman",
    subtitle: "Morning check of projects and developers for anything late or at risk.",
  },
  appearance: {
    title: "Appearance",
    subtitle: "Your light or dark mode, and a seasonal theme for the whole workspace.",
  },
  // Legacy URL — present in the meta so the type stays exhaustive; the page-level
  // redirect (PEOPLE_REDIRECTS) catches this slug before this meta is ever read.
  "agents-checks": {
    title: "Agents & checks",
    subtitle: "Split into AI agents and Pulse checks in the left rail.",
  },
  // Present so the exhaustive Record compiles; the page-level redirect (PEOPLE_REDIRECTS)
  // sends this slug to the full-page /app/analytics before this meta is ever read.
  labs: {
    title: "Labs",
    subtitle: "Internal tools and experiments that aren't products.",
  },
  analytics: {
    title: "Analytics",
    subtitle: "Delivery, output and AI usage across the workspace.",
  },
  audit: {
    title: "Audit log",
    subtitle: "Who changed what, and when.",
  },
  developer: {
    title: "API",
    subtitle: "API keys and where the API lives.",
  },
  dependencies: {
    title: "Dependencies",
    subtitle: "What Foundry runs on, and what's out of date.",
  },
  billing: {
    title: "Billing",
    subtitle: "Your plan, your free trial, and the card that pays for Foundry.",
  },
  privacy: {
    title: "Privacy & data",
    subtitle: "Who sees money, backups, and how long we keep data.",
  },
  workspace: {
    title: "Workspace",
    subtitle: "Workspace-level settings (legacy view — pick a specific section).",
  },
};

export default async function SettingsSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  if (!VALID_SECTIONS.includes(section as SettingsSectionId)) notFound();

  const sectionId = section as SettingsSectionId;

  // Old standalone Team / Roles routes now live under People & Access.
  const redirectTo = PEOPLE_REDIRECTS[sectionId];
  if (redirectTo) redirect(redirectTo);

  const meta = SECTION_META[sectionId];

  const session = await auth();
  // Resolve role + effective permissions LIVE from the DB (the cache that reconcile +
  // recompute keep current) rather than the JWT — so matrix edits to a Settings section
  // take effect without forcing a re-login. The catalog reconcile that grants newly-added
  // settings permissions runs in first-boot setup, at server start.
  const sessionUser = session?.user;
  // The workspace this session is signed in to (src/server/auth/home-membership.ts).
  const member = await findSessionMembership(sessionUser);
  const role = member?.role ?? sessionUser?.role ?? "";
  const permissions = Array.isArray(member?.permissions)
    ? (member!.permissions as string[])
    : (sessionUser?.permissions ?? []);
  const isAdmin = isAtLeast(role, "ADMIN");
  const isSuper = isSuperAdmin(role);
  const canSetting = (id: string) => isSuper || permissions.includes(id);

  // Billing is only ever a billed business's owners' page. Gitwork and every complimentary
  // workspace get a 404, as if it didn't exist (§272).
  if (sectionId === "billing" && !(isSuper && showsBilling(member?.workspace.billingStatus))) notFound();

  if (SUPER_ADMIN_SECTIONS.has(sectionId) && !isSuper) {
    return (
      <AppShell title={meta.title} subtitle="Super Admin access required.">
        <SettingsShell activeSection={sectionId}>
          <div className="app-card p-6">
            <h2 className="text-lg font-semibold text-[var(--text-1)]">Super Admins only</h2>
            <p className="mt-2 text-sm text-[var(--text-3)]">
              Editing the role matrix is restricted to Super Admins. Ask a Super Admin if you need
              a role or permission changed.
            </p>
          </div>
        </SettingsShell>
      </AppShell>
    );
  }

  const sectionPermission = SETTINGS_SECTION_PERMISSION[sectionId];
  if (sectionPermission && !canSetting(sectionPermission)) {
    return (
      <AppShell title={meta.title} subtitle="Access required.">
        <SettingsShell activeSection={sectionId}>
          <div className="app-card p-6">
            <h2 className="text-lg font-semibold text-[var(--text-1)]">No access to this setting</h2>
            <p className="mt-2 text-sm text-[var(--text-3)]">
              Your role doesn&apos;t include this Settings area. A Super Admin can grant it under
              Settings → People &amp; access → Roles &amp; permissions.
            </p>
          </div>
        </SettingsShell>
      </AppShell>
    );
  }

  if (ADMIN_ONLY_SECTIONS.has(sectionId) && !isAdmin) {
    return (
      <AppShell title={meta.title} subtitle="Admin access required.">
        <SettingsShell activeSection={sectionId}>
          <div className="app-card p-6">
            <h2 className="text-lg font-semibold text-[var(--text-1)]">Admins only</h2>
            <p className="mt-2 text-sm text-[var(--text-3)]">
              This section is restricted to workspace admins. If you need access, ask a workspace
              admin to update your role under Settings → People &amp; access.
            </p>
          </div>
        </SettingsShell>
      </AppShell>
    );
  }


  return (
    <AppShell title={meta.title} subtitle={meta.subtitle}>
      <SettingsShell activeSection={sectionId}>
        {sectionId === "account" ? <AccountSettingsPanel /> : null}
        {sectionId === "notifications" ? <NotificationsSection /> : null}
        {sectionId === "mcp" ? <McpAdminPanel /> : null}
        {sectionId === "general" ? <GeneralTab /> : null}
        {/* branding + content slugs redirect to /general before render (PEOPLE_REDIRECTS) */}
        {sectionId === "templates" ? <TemplatesTab /> : null}
        {sectionId === "bank" ? <BankDetailsPanel /> : null}
        {sectionId === "onboarding" ? <OnboardingFormsTab /> : null}
        {sectionId === "launchpad" ? <LaunchpadTemplatesTab /> : null}
        {sectionId === "rate-card" ? <RateCardTab /> : null}
        {sectionId === "people" ? <PeopleAccess /> : null}
        {sectionId === "integrations" ? <IntegrationsTab /> : null}
        {sectionId === "agents" ? <AgentsPanel /> : null}
        {sectionId === "checks" ? <ChecksPanel /> : null}
        {sectionId === "curator" ? <CuratorPanel /> : null}
        {sectionId === "foreman" ? <ForemanPanel /> : null}
        {sectionId === "dispatch" ? <DispatchSettingsPanel /> : null}
        {sectionId === "knowledge" ? <KnowledgeBasePanel /> : null}
        {sectionId === "library" ? <KnowledgeLibrary /> : null}
        {sectionId === "tuning" ? <TuningPanel /> : null}
        {sectionId === "appearance" ? <AppearancePanel /> : null}
        {sectionId === "labs" ? <LabsPanel /> : null}
        {sectionId === "audit" ? <AuditLogSection /> : null}
        {sectionId === "developer" ? <DeveloperTab /> : null}
        {sectionId === "dependencies" ? <DependenciesPanel /> : null}
        {sectionId === "privacy" ? <PrivacySection /> : null}
        {sectionId === "billing" ? <BillingPanel /> : null}
        {sectionId === "workspace" ? <LegacyWorkspaceRedirect /> : null}
      </SettingsShell>
    </AppShell>
  );
}

// The old "workspace" mega-section is now broken up into individual entries in the left rail.
// We keep the route alive so external bookmarks don't 404, but immediately point users to one of
// the new sections. Keep the listed names in sync with the rail in `settings-shell.tsx`.
function LegacyWorkspaceRedirect() {
  return (
    <div className="app-card p-6">
      <h2 className="text-lg font-semibold text-[var(--text-1)]">Pick a section</h2>
      <p className="mt-2 text-sm text-[var(--text-3)]">
        Workspace settings have been split into individual sections in the left rail — Document
        defaults, Templates, Onboarding, People &amp; access, Integrations, AI agents, and Pulse
        checks.
      </p>
    </div>
  );
}
