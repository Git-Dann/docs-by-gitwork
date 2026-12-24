/**
 * What belongs to one business, worked out from the Prisma schema itself (§369).
 *
 * Exporting a business and deleting one both need the same list: every table that holds that
 * business's rows, and how to find them. Writing that list by hand would go stale the day someone
 * adds a model, and a stale list means an export that silently leaves data out, or a deletion that
 * leaves it behind. So the list is derived from the schema (Prisma's DMMF) every time:
 *
 *   - `Workspace` itself;
 *   - every model with a `workspaceId` column ("direct");
 *   - every model that hangs off one of those through a relation it holds ("parent"), however
 *     deep: a task's comment is reached through its task;
 *   - the few models that point at a parent through a loose id Prisma knows nothing about
 *     (`LOOSE_PARENTS`, each with its reason).
 *
 * Anything else must be listed in `NOT_BUSINESS_DATA` with the reason it belongs to no single
 * business. `workspace-scope.test.ts` fails on a model that is in neither, so a new model is
 * either included automatically or someone has said why not.
 *
 * Secrets never leave in an export: a column whose name ends in token, secret, password, hash,
 * cipher, encrypted, credentials and the like is dropped, as is every column in `SECRET_FIELDS`.
 * The same test fails on a new column whose name looks secret and is in neither list.
 *
 * Pure: no database. `workspace-data.ts` runs the queries.
 */

import { Prisma } from "@prisma/client";

type DmmfModel = (typeof Prisma.dmmf.datamodel.models)[number];
type DmmfField = DmmfModel["fields"][number];

/** Models that point at a workspace-scoped parent through a loose id (no Prisma relation). */
export const LOOSE_PARENTS: Record<string, { field: string; parent: string; why: string }> = {
  DispatchMessage: { field: "conversationId", parent: "DispatchConversation", why: "a chat's messages, by the chat's id" },
  ClientPushReceipt: { field: "wikiId", parent: "ClientWiki", why: "a log that must outlive its wiki row, so no FK" },
  WikiSheetFile: { field: "wikiId", parent: "ClientWiki", why: "a retired Sheets attachment, by the wiki's id" },
  OsAgentApproval: { field: "sessionId", parent: "OsAgentSession", why: "a Foundry OS approval, by its agent session's id" },
  CustomerIdentity: { field: "clientId", parent: "SupportClient", why: "a retired Care identity, by its Care client's id" },
};

/** Models that hold no single business's data, with why. Never exported, never deleted with a business. */
export const NOT_BUSINESS_DATA: Record<string, string> = {
  User: "a person's account, which can belong to several businesses. Members are exported as people.jsonl, and a deletion keeps the account",
  WebPushSubscription: "a person's browser push subscription, not a business's",
  DeviceToken: "a person's phone push token",
  NotificationPreference: "a person's own notification settings, across businesses",
  PasswordResetToken: "a person's sign-in secret",
  OAuthClient: "MCP OAuth clients are registered with Foundry as a whole",
  OAuthAuthCode: "a person's MCP sign-in code, a secret",
  OAuthToken: "a person's MCP sign-in token, a secret",
  TechStack: "a shared catalogue of technologies",
  PulseLiteScan: "the public free scanner's results: Gitwork's, with no business",
  PulseLead: "the public free scanner's leads: Gitwork's, with no business",
  PulseScoreDistribution: "Pulse's shared benchmark across every scan",
  RateLimitHit: "request counters for rate limits",
  GithubResponseCache: "a shared cache of public GitHub responses",
  Plan: "Foundry's own price list",
  StripeEvent: "Stripe's webhook log, for Foundry as a whole",
  BillingCoupon: "a Stripe coupon Foundry offers, usable by any business (§421)",
  LicenceCode: "a licence code Foundry sells, before (and across) the businesses that redeem it (§422)",
  SignupVerification: "the public sign-up, before any business exists",
};

/** Business data left out of an export on purpose (it is still deleted with the business). */
export const EXPORT_SKIPPED_MODELS: Record<string, string> = {
  AiResponseCache: "a cache of AI answers, rebuilt on demand",
  KnowledgeChunk: "the search index (§364), rebuilt from the data that is exported",
  LibraryPassage: "the library's search index, rebuilt from the library files that are exported",
  EditorPresence: "who had a document open a moment ago",
  OAuthConnectState: "a half-finished sign-in round trip, minutes old at most",
  BackgroundJob: "Foundry's own job queue",
  PlatformNote: "platform admins' own notes about the business (§420), never shown to it",
};

/** A column whose name says it is a credential. Matched on the whole name's ending. */
export const SECRET_NAME = /(token|secret|password|apikey|hash|cipher|encrypted|credentials?|secretref)$/i;

/** Secret columns the name rule doesn't catch, with why. */
export const SECRET_FIELDS: Record<string, string> = {
  "Workspace.billingDetails": "bank details for invoices, encrypted (§340)",
  "ClientWiki.pageShares": "per-page public share tokens",
  "ClientWiki.pageShareTokens": "per-page public share tokens",
  "ClientWiki.metricsConfig": "holds the analytics API token, encrypted",
  "WikiMonitor.requestHeaders": "request headers for a monitor (often auth), encrypted",
  "WikiMonitor.requestBody": "a monitor's request body, encrypted",
  "AccountConnection.scraperConfig": "a Care connector's analytics API token (§15)",
  "ChannelToken.tokenData": "a retired channel's credentials",
  "StaffSensitive.payload": "HR-sensitive details, encrypted with the server's key",
  "ProofDocument.tokenUrl": "a link that carries its access token",
};

/**
 * Columns whose name LOOKS secret but isn't, with why. The test reads this so a new column whose
 * name mentions a token, a secret or a password is a decision, not an accident.
 */
export const NOT_SECRET_FIELDS: Record<string, string> = {
  "ClientDesignSystem.tokens": "design tokens: colours and type",
  "AiUsageLog.inputTokens": "a count",
  "AiUsageLog.outputTokens": "a count",
  "AiUsageLog.cachedInputTokens": "a count",
  "AiUsageLog.cacheWriteTokens": "a count",
  "AiUsageLog.totalTokens": "a count",
  "DevSignalAssessment.tokenExpiresAt": "a date",
  "PulseJourney.secretNames": "what each saved secret is called; the values are in secretsEncrypted",
  "Workspace.platformAiKeysAllowed": "a setting",
  "Workspace.turnstileSiteKey": "Turnstile's public site key",
};

/** Names a column is reviewed against: anything matching must be secret or in NOT_SECRET_FIELDS. */
export const LOOKS_SECRET = /token|secret|password|cipher|encrypt|credential|apikey/i;

export type ModelScope =
  | { kind: "workspace" }
  | { kind: "direct" }
  /** Through relations it holds. One required relation, or any of the optional ones. */
  | { kind: "parent"; relations: { field: string; parent: string }[]; mode: "required" | "any" }
  | { kind: "loose"; field: string; parent: string };

export interface ModelPlan {
  model: string;
  /** The Prisma client property: `taskComment` for TaskComment. */
  delegate: string;
  scope: ModelScope;
  /** Scalar columns an export writes (secrets and file columns left out). */
  exportFields: string[];
  /** Bytes columns, written as files of their own. */
  fileFields: string[];
  /** Columns left out of an export because they are secret. */
  secretFields: string[];
  /** Why an export leaves this whole model out, if it does. */
  exportSkipped: string | null;
}

export const delegateOf = (model: string) => model.charAt(0).toLowerCase() + model.slice(1);

const holdsRelation = (f: DmmfField) => f.kind === "object" && (f.relationFromFields?.length ?? 0) > 0;

export function isSecretField(model: string, field: string): boolean {
  const key = `${model}.${field}`;
  if (NOT_SECRET_FIELDS[key]) return false;
  return SECRET_NAME.test(field) || Boolean(SECRET_FIELDS[key]);
}

/** Every model's scope, or null for one that belongs to no business. */
export function deriveScopes(models: readonly DmmfModel[]): Map<string, ModelScope> {
  const scopes = new Map<string, ModelScope>();
  for (const m of models) {
    if (m.name === "Workspace") scopes.set(m.name, { kind: "workspace" });
    else if (m.fields.some((f) => f.name === "workspaceId" && f.kind === "scalar")) scopes.set(m.name, { kind: "direct" });
  }
  // Grow outwards until nothing changes: a parent found this round makes its children findable next.
  for (let changed = true; changed; ) {
    changed = false;
    for (const m of models) {
      if (scopes.has(m.name) || NOT_BUSINESS_DATA[m.name]) continue;
      const loose = LOOSE_PARENTS[m.name];
      if (loose) {
        if (scopes.has(loose.parent)) {
          scopes.set(m.name, { kind: "loose", field: loose.field, parent: loose.parent });
          changed = true;
        }
        continue;
      }
      const rels = m.fields.filter((f) => holdsRelation(f) && f.type !== m.name && scopes.has(f.type));
      if (!rels.length) continue;
      const required = rels.find((f) => f.isRequired);
      scopes.set(m.name, {
        kind: "parent",
        relations: (required ? [required] : rels).map((f) => ({ field: f.name, parent: f.type })),
        mode: required ? "required" : "any",
      });
      changed = true;
    }
  }
  return scopes;
}

export function buildPlans(models: readonly DmmfModel[] = Prisma.dmmf.datamodel.models): ModelPlan[] {
  const scopes = deriveScopes(models);
  const plans: ModelPlan[] = [];
  for (const m of models) {
    const scope = scopes.get(m.name);
    if (!scope) continue;
    const scalars = m.fields.filter((f) => f.kind === "scalar" || f.kind === "enum");
    plans.push({
      model: m.name,
      delegate: delegateOf(m.name),
      scope,
      exportFields: scalars.filter((f) => f.type !== "Bytes" && !isSecretField(m.name, f.name)).map((f) => f.name),
      fileFields: scalars.filter((f) => f.type === "Bytes" && !isSecretField(m.name, f.name)).map((f) => f.name),
      secretFields: scalars.filter((f) => isSecretField(m.name, f.name)).map((f) => f.name),
      exportSkipped: EXPORT_SKIPPED_MODELS[m.name] ?? null,
    });
  }
  return plans;
}

/** The models no plan reaches and nothing explains: the test's failure list. */
export function unexplainedModels(models: readonly DmmfModel[] = Prisma.dmmf.datamodel.models): string[] {
  const scopes = deriveScopes(models);
  return models.filter((m) => !scopes.has(m.name) && !NOT_BUSINESS_DATA[m.name]).map((m) => m.name);
}

/**
 * Children before parents, so a delete never trips a foreign key and a "through its parent"
 * filter still finds its rows. `Workspace` is always last.
 */
export function deleteOrder(plans: ModelPlan[], models: readonly DmmfModel[] = Prisma.dmmf.datamodel.models): ModelPlan[] {
  const byName = new Map(plans.map((p) => [p.model, p]));
  const parentsOf = new Map<string, Set<string>>();
  for (const m of models) {
    if (!byName.has(m.name)) continue;
    const parents = new Set<string>();
    for (const f of m.fields) if (holdsRelation(f) && f.type !== m.name && byName.has(f.type)) parents.add(f.type);
    const loose = LOOSE_PARENTS[m.name];
    if (loose && byName.has(loose.parent)) parents.add(loose.parent);
    parentsOf.set(m.name, parents);
  }
  // A model is deleted once every model that points at it has been: reverse topological order.
  const childrenOf = new Map<string, Set<string>>();
  for (const [child, parents] of parentsOf) for (const p of parents) (childrenOf.get(p) ?? childrenOf.set(p, new Set()).get(p)!).add(child);
  const order: string[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (name: string) => {
    const s = state.get(name);
    if (s === "done" || s === "visiting") return; // a cycle (only SetNull ones exist): either order works
    state.set(name, "visiting");
    for (const child of [...(childrenOf.get(name) ?? [])].sort()) visit(child);
    state.set(name, "done");
    order.push(name);
  };
  for (const name of [...byName.keys()].sort()) if (name !== "Workspace") visit(name);
  const sorted = order.filter((n) => n !== "Workspace").map((n) => byName.get(n)!);
  const ws = byName.get("Workspace");
  return ws ? [...sorted, ws] : sorted;
}
