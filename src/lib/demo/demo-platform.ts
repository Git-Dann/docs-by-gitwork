/**
 * Demo data for the Platform console (/demo/platform). Reads and writes go through the
 * SAME pure rules the server uses (parsePlatformWorkspaceQuery, applyPlatformQuery,
 * planWorkspaceUpdate), so a bad query or a refused save behaves exactly as in the app.
 * A demo where every write succeeds and changes nothing verifies the CSS and nothing else.
 *
 * There are enough businesses (45) to show paging, search and the filters working.
 */

import type {
  PlatformAuditItem,
  PlatformBillingUpdate,
  PlatformPlan,
  PlatformSuspensionUpdate,
  PlatformWorkspace,
  PlatformWorkspaceBilling,
  PlatformWorkspaceUpdate,
} from "@/lib/platform-types";
import { BillingInputError, DEFAULT_TRIAL_DAYS, billingAccess, planPlanInput } from "@/lib/billing-rules";
import { WORKSPACE_MODULE_IDS } from "@/lib/workspace-modules";
import { DEFAULT_BUSINESS_MODULES } from "@/lib/workspace-modules";
import {
  PlatformConflictError,
  PlatformInputError,
  applyPlatformQuery,
  parsePlatformAuditQuery,
  parsePlatformWorkspaceQuery,
  planWorkspaceUpdate,
  planNewBusiness,
  planWorkspaceBillingUpdate,
  type NewBusinessInput,
} from "@/lib/platform-rules";
import { SuspensionInputError, planSuspension } from "@/lib/workspace-gate";

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

const NAMES = [
  "Northwind Studio", "Fairway Nine Ltd", "Harbour & Hale", "Brightwater Digital", "Oakmere Consulting",
  "Pennine Joinery", "Copperleaf Design", "Lantern Health", "Saltmarsh Media", "Kestrel Logistics",
  "Bramble & Birch", "Quayside Legal", "Ironbridge Engineering", "Meadowlark Events", "Thistle Analytics",
  "Riverbank Dental", "Cobalt Robotics", "Wren Architecture", "Highgate Lettings", "Mosswood Coffee",
  "Northgate Accountants", "Silverline Fitness", "Ashdown Builders", "Bluebell Nurseries", "Granite Security",
  "Larkspur Marketing", "Pebble & Pine", "Foxglove Interiors", "Summit Outdoor", "Tidewater Charters",
  "Heron Software", "Elmstead Vets", "Juniper Payroll", "Marlow Print Co", "Orchard Learning",
  "Rookery Games", "Sable Recruitment", "Tamar Solar", "Umber Studio", "Vale Property Group",
  "Willow Care", "Yarrow Botanics", "Zephyr Travel", "Anvil Fabrication",
];

const plans: PlatformPlan[] = [
  {
    id: "plan-team",
    name: "Team",
    priceModel: "PER_SEAT",
    stripePriceId: "price_demoTeam01",
    seatLimit: null,
    modules: [...DEFAULT_BUSINESS_MODULES],
    trialDays: DEFAULT_TRIAL_DAYS,
    isDefault: true,
    priceMonthly: 1500,
    currency: "gbp",
    public: true,
    description: "For teams that bill by the person.",
    features: ["Docs, Portal and Staff", "Unlimited clients"],
    displayPrice: null,
    requiresCard: true,
    sortOrder: 0,
    highlight: true,
    archivedAt: null,
    updatedAt: daysAgo(10),
    workspaces: 0,
  },
  {
    id: "plan-studio",
    name: "Studio",
    priceModel: "FLAT",
    stripePriceId: "price_demoStudio1",
    seatLimit: 10,
    modules: [...DEFAULT_BUSINESS_MODULES],
    trialDays: DEFAULT_TRIAL_DAYS,
    isDefault: false,
    priceMonthly: 9900,
    currency: "gbp",
    public: true,
    description: "One price for up to ten people.",
    features: ["Docs, Portal and Staff", "Up to 10 people"],
    displayPrice: null,
    requiresCard: true,
    sortOrder: 1,
    highlight: false,
    archivedAt: null,
    updatedAt: daysAgo(10),
    workspaces: 0,
  },
];

function demoBilling(status: PlatformWorkspaceBilling["status"], planId: string | null, trialEndsAt: string | null): PlatformWorkspaceBilling {
  return {
    status,
    planId,
    planName: planId === "plan-team" ? "Team" : planId === "plan-studio" ? "Studio" : null,
    trialEndsAt,
    pastDueSince: null,
    stripeCustomerId: status === "ACTIVE" ? "cus_demo" : null,
    stripeSubscriptionId: status === "ACTIVE" ? "sub_demo" : null,
    billingSeats: null,
    licensedUntil: null,
    access: billingAccess({ status, trialEndsAt, pastDueSince: null }).access,
  };
}

const slugify = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const workspaces: PlatformWorkspace[] = [
  {
    id: "ws-gitwork",
    name: "Foundry by Gitwork",
    slug: "gitwork",
    createdAt: daysAgo(400),
    updatedAt: daysAgo(30),
    isHome: true,
    activeMembers: 28,
    modulesRestricted: false,
    enabledModules: [],
    platformAiKeysAllowed: true,
    allowedEmailDomains: [],
    billing: demoBilling("COMPLIMENTARY", null, null),
  },
  // Deterministic, so the demo looks the same on every load and screenshots compare.
  ...NAMES.map((name, i): PlatformWorkspace => {
    const restricted = i % 5 !== 3;
    return {
      id: `ws-${slugify(name)}`,
      name,
      slug: slugify(name),
      createdAt: daysAgo(2 + i * 6),
      updatedAt: daysAgo(1 + i * 3),
      isHome: false,
      activeMembers: 1 + ((i * 7) % 23),
      modulesRestricted: restricted,
      enabledModules: restricted
        ? i % 4 === 1
          ? ["clients", "proposals", "codeclear", "backstage"]
          : [...DEFAULT_BUSINESS_MODULES]
        : [],
      platformAiKeysAllowed: i % 6 === 2,
      allowedEmailDomains: [],
      // Most businesses that predate billing are complimentary; a few are on trials or paying.
      billing:
        i % 7 === 0
          ? demoBilling("TRIALING", "plan-team", daysAgo(-(3 + i)))
          : i % 7 === 4
            ? demoBilling("ACTIVE", "plan-team", null)
            : demoBilling("COMPLIMENTARY", null, null),
    };
  }),
];

type DemoAudit = PlatformAuditItem & { workspaceId: string };

const audit: DemoAudit[] = [
  {
    id: "pa-2",
    workspaceId: "ws-fairway-nine-ltd",
    action: "platform.workspace.settings_changed",
    workspaceName: "Fairway Nine Ltd",
    actorName: "Dan Lindsay",
    createdAt: daysAgo(2),
    before: { modulesRestricted: true, enabledModules: ["clients", "proposals", "codeclear", "backstage", "handbook"], platformAiKeysAllowed: false },
    after: { modulesRestricted: true, enabledModules: ["clients", "proposals", "codeclear", "backstage"], platformAiKeysAllowed: false },
  },
  {
    id: "pa-1",
    workspaceId: "ws-northwind-studio",
    action: "platform.workspace.settings_changed",
    workspaceName: "Northwind Studio",
    actorName: "Harry Brown",
    createdAt: daysAgo(9),
    before: { modulesRestricted: true, enabledModules: [...DEFAULT_BUSINESS_MODULES], platformAiKeysAllowed: true },
    after: { modulesRestricted: true, enabledModules: [...DEFAULT_BUSINESS_MODULES], platformAiKeysAllowed: false },
  },
];

const refuse = (err: unknown) => {
  // The interceptor answers 200 for anything returned, so surface a refusal the way
  // the hook reads it: an error field plus the status the server would send.
  if (err instanceof PlatformConflictError) return { error: err.message, __status: 409 };
  if (err instanceof PlatformInputError || err instanceof BillingInputError || err instanceof SuspensionInputError) {
    return { error: err.message, __status: 400 };
  }
  throw err;
};

export function resolveDemoPlatform(
  pathname: string,
  init?: { method?: string; body?: unknown },
  search?: URLSearchParams,
): unknown {
  const params = search ?? new URLSearchParams();
  const method = init?.method ?? "GET";

  if (pathname === "/api/platform/workspaces" && method === "GET") {
    try {
      return applyPlatformQuery(workspaces, parsePlatformWorkspaceQuery(params));
    } catch (err) {
      return refuse(err);
    }
  }

  if (pathname === "/api/platform/workspaces" && method === "POST") {
    let plan: ReturnType<typeof planNewBusiness>;
    try {
      plan = planNewBusiness((typeof init?.body === "string" ? JSON.parse(init.body) : {}) as NewBusinessInput);
    } catch (err) {
      return refuse(err);
    }
    let slug = plan.slug;
    for (let n = 2; workspaces.some((w) => w.slug === slug); n += 1) slug = `${plan.slug}-${n}`;
    const now = new Date().toISOString();
    const ws: PlatformWorkspace = {
      id: `ws-${slug}`,
      name: plan.name,
      slug,
      createdAt: now,
      updatedAt: now,
      isHome: false,
      activeMembers: 0,
      modulesRestricted: true,
      enabledModules: [...DEFAULT_BUSINESS_MODULES],
      platformAiKeysAllowed: false,
      allowedEmailDomains: [],
      billing: demoBilling("COMPLIMENTARY", null, null),
    };
    workspaces.splice(1, 0, ws);
    audit.unshift({
      id: `pa-${audit.length + 1}`,
      workspaceId: ws.id,
      action: "platform.workspace.created",
      workspaceName: ws.name,
      actorName: "Demo user",
      createdAt: now,
      before: null,
      after: { name: ws.name, slug, ownerEmail: plan.ownerEmail },
    });
    return {
      workspace: { ...ws },
      inviteUrl: `https://foundry.gitwork.co.uk/invite/demo-${slug}`,
      emailed: false,
      emailError: "The demo doesn't send email.",
    };
  }

  if (pathname === "/api/platform/audit" && method === "GET") {
    let q: ReturnType<typeof parsePlatformAuditQuery>;
    try {
      q = parsePlatformAuditQuery(params);
    } catch (err) {
      return refuse(err);
    }
    const matched = q.workspaceId ? audit.filter((a) => a.workspaceId === q.workspaceId) : audit;
    const pages = Math.max(1, Math.ceil(matched.length / q.pageSize));
    const page = Math.min(q.page, pages - 1);
    return {
      entries: matched.slice(page * q.pageSize, (page + 1) * q.pageSize).map(({ workspaceId: _w, ...e }) => e),
      total: matched.length,
      page,
      pageSize: q.pageSize,
    };
  }

  // Plans (§272): the same rules as the server's planPlanInput.
  if (pathname === "/api/platform/plans" && method === "GET") {
    return {
      plans: plans.map((p) => ({ ...p, workspaces: workspaces.filter((w) => w.billing?.planId === p.id).length })),
      billingConfigured: true,
    };
  }
  if (pathname === "/api/platform/plans" && method === "POST") {
    try {
      const checked = planPlanInput(JSON.parse(String(init?.body ?? "{}")), WORKSPACE_MODULE_IDS);
      if (checked.isDefault) plans.forEach((p) => (p.isDefault = false));
      const plan: PlatformPlan = { id: `plan-${plans.length + 1}`, ...checked, archivedAt: null, updatedAt: new Date().toISOString(), workspaces: 0 };
      plans.push(plan);
      return { plan };
    } catch (err) {
      return refuse(err);
    }
  }
  const planMatch = pathname.match(/^\/api\/platform\/plans\/([^/]+)$/);
  if (planMatch && method === "PATCH") {
    const plan = plans.find((p) => p.id === decodeURIComponent(planMatch[1]));
    if (!plan) return { error: "Plan not found", __status: 404 };
    try {
      const body = JSON.parse(String(init?.body ?? "{}")) as Partial<PlatformPlan> & { archived?: boolean };
      const checked = planPlanInput({ ...plan, ...body }, WORKSPACE_MODULE_IDS);
      if (checked.isDefault) plans.forEach((p) => (p.isDefault = false));
      const archivedAt = body.archived === undefined ? plan.archivedAt : body.archived ? new Date().toISOString() : null;
      Object.assign(plan, checked, { archivedAt, isDefault: checked.isDefault && !archivedAt, updatedAt: new Date().toISOString() });
      return { plan: { ...plan } };
    } catch (err) {
      return refuse(err);
    }
  }
  const billingMatch = pathname.match(/^\/api\/platform\/workspaces\/([^/]+)\/billing$/);
  if (billingMatch && method === "PATCH") {
    const target = workspaces.find((w) => w.id === decodeURIComponent(billingMatch[1]));
    if (!target?.billing) return { error: "Business not found", __status: 404 };
    try {
      const input = JSON.parse(String(init?.body ?? "{}")) as PlatformBillingUpdate;
      const { next, changed } = planWorkspaceBillingUpdate(
        { slug: target.slug, updatedAt: target.updatedAt, billingStatus: target.billing.status, planId: target.billing.planId, trialEndsAt: target.billing.trialEndsAt },
        input,
        { now: new Date(), defaultTrialDays: DEFAULT_TRIAL_DAYS, planExists: (id) => plans.some((p) => p.id === id && !p.archivedAt) },
      );
      if (changed) {
        target.billing = {
          ...demoBilling(next.billingStatus as PlatformWorkspaceBilling["status"], next.planId, next.trialEndsAt),
          planName: plans.find((p) => p.id === next.planId)?.name ?? null,
        };
        target.updatedAt = new Date().toISOString();
      }
      return { workspace: { ...target } };
    } catch (err) {
      return refuse(err);
    }
  }

  // Suspension (§368): the server's own rule, so Gitwork is refused here too.
  const suspensionMatch = pathname.match(/^\/api\/platform\/workspaces\/([^/]+)\/suspension$/);
  if (suspensionMatch && method === "PUT") {
    const target = workspaces.find((w) => w.id === decodeURIComponent(suspensionMatch[1]));
    if (!target) return { error: "Business not found", __status: 404 };
    try {
      const input = JSON.parse(String(init?.body ?? "{}")) as PlatformSuspensionUpdate;
      const plan = planSuspension({ slug: target.slug, isDemo: target.isDemo, suspendedAt: target.suspendedAt ?? null }, input);
      if (plan.changed) {
        const now = new Date().toISOString();
        target.suspendedAt = input.suspend ? now : null;
        target.suspendedReason = plan.suspendedReason;
        audit.unshift({
          id: `pa-${audit.length + 1}`,
          workspaceId: target.id,
          action: input.suspend ? "platform.workspace.suspended" : "platform.workspace.unsuspended",
          workspaceName: target.name,
          actorName: "Demo user",
          createdAt: now,
          before: null,
          after: { suspendedAt: target.suspendedAt, suspendedReason: plan.suspendedReason },
        });
      }
      return { workspace: { ...target } };
    } catch (err) {
      return refuse(err);
    }
  }

  const match = pathname.match(/^\/api\/platform\/workspaces\/([^/]+)$/);
  if (!match) return undefined;
  const ws = workspaces.find((w) => w.id === decodeURIComponent(match[1]));
  if (!ws) return { error: "Business not found", __status: 404 };
  if (method === "GET") return { workspace: { ...ws } };
  if (method !== "PATCH") return undefined;

  const input = (typeof init?.body === "string" ? JSON.parse(init.body) : {}) as PlatformWorkspaceUpdate;
  let plan: ReturnType<typeof planWorkspaceUpdate>;
  try {
    plan = planWorkspaceUpdate(ws, input);
  } catch (err) {
    return refuse(err);
  }
  const { before, next, changed } = plan;
  if (!changed) return { workspace: { ...ws } };
  Object.assign(ws, next, { updatedAt: new Date().toISOString() });
  audit.unshift({
    id: `pa-${audit.length + 1}`,
    workspaceId: ws.id,
    action: "platform.workspace.settings_changed",
    workspaceName: ws.name,
    actorName: "You (demo)",
    createdAt: new Date().toISOString(),
    before,
    after: next,
  });
  return { workspace: { ...ws } };
}
