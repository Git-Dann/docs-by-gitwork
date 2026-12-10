/**
 * MCP tools for four client-wiki sections that hand things over in both directions:
 *
 * - **Launchpad** (§43): what we need FROM the client — requirements with a status, the questions
 *   they answer, and requirements added for this client only.
 * - **Code Handover** (§112/§114/§153): versioned source we hand TO the client — modules, the
 *   Master line and variants, Live and Master markers, the lock, and earlier copies to put back.
 * - **Golf Data** (Wedge only): the console's summary, read-only.
 * - **Design System**: the client's DesignTokens, as Portal → Design System shows and saves them.
 *
 * Every read and write goes through the server functions the app's routes call, keyed on the
 * client `resolveClient` found in the caller's own scope, so an id from another client is simply
 * not found. Who may do what mirrors those routes:
 *
 * - Reads: anyone who can open the client (the routes' `assertClientReader`).
 * - Launchpad and Design System writes: 'Manage clients', as the routes require.
 * - Code Handover writes: anyone on the team who can open the client, as the routes allow. The
 *   lock is the server's own (`CodeLockedError`), so a locked module refuses here exactly as it
 *   does in the wiki, and unlocking needs the same typed "Unlock Code".
 * - No write is open to an external (guest) account.
 *
 * Left out on purpose: Launchpad file bytes and uploads (file names only), legal-doc bodies, the
 * Golf Data run-job, credentials, integrations and user-data routes, and the design system's
 * public share token.
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ForbiddenError, assertCan, canManageClients, type EffectiveUser } from "@/server/auth/effective-user";
import { isExternalRole } from "@/types/auth";
import type { ToolCallResult, ToolDef } from "@/server/mcp/tool-kit";
import {
  addLaunchpadCustomItem,
  getLaunchpadByWikiId,
  removeLaunchpadCustomItem,
  saveLaunchpadAnswers,
  updateLaunchpadItem,
} from "@/server/launchpad";
import {
  launchpadAnswersSchema,
  launchpadCustomItemCreateSchema,
  launchpadItemPatchSchema,
  designSystemSaveSchema,
} from "@/server/validators";
import { visibleFields } from "@/lib/launchpad/structure";
import { collectsFlatAnswer, validateLaunchpadAnswer } from "@/lib/launchpad/field-types";
import { isCustomItem } from "@/lib/launchpad/custom-items";
import type { LaunchpadDTO, LaunchpadFieldDef } from "@/types/launchpad";
import {
  createCodeModule,
  createCodeVariant,
  createCodeVersion,
  listCodeEvents,
  loadWikiCodeHandover,
  lockCodeModule,
  restoreCodeVersion,
  unlockCodeModule,
  updateCodeModule,
  updateCodeVersion,
  type CodeActor,
  type WikiCodeModuleRecord,
  type WikiCodeVersionRecord,
} from "@/server/wiki-code";
import { MAX_CODE_FILE_CHARS, MAX_CODE_VERSION_CHARS, MAX_FILES_PER_VERSION } from "@/lib/code-upload";
import { UNLOCK_PHRASE } from "@/lib/wiki-code-rules";
import { getGolfDataConsole } from "@/server/golf-data-console";
import { hasGolfData } from "@/server/workspaces/home";
import { getClientDesignSystem, saveClientDesignSystem } from "@/server/design-system";
import type { DesignSystemDTO, DesignTokens } from "@/types/design-tokens";

type ResolvedClient = { id: string; slug: string; name: string };

export interface DeliveryKitToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<ResolvedClient>;
  textResult: (payload: unknown, summary?: string) => ToolCallResult;
}

const CLIENT_PROP = { type: "string", description: "Client slug, name, or cuid (see list_clients)." } as const;

/** Every write here: the Gitwork team only, never a guest account. */
function assertTeamWriter(user: EffectiveUser, label: string): void {
  if (isExternalRole(user.role)) throw new ForbiddenError(`Only the Gitwork team can ${label}.`);
}

/** Launchpad and Design System writes also need 'Manage clients', as their routes do. */
function assertClientManager(user: EffectiveUser, label: string): void {
  assertTeamWriter(user, label);
  assertCan(user, canManageClients, label);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ─── Launchpad ────────────────────────────────────────────────────────────────

/** The client's Launchpad and the wiki it hangs off. Never creates a wiki as a side effect. */
async function loadLaunchpad(client: ResolvedClient): Promise<{ wikiId: string | null; launchpad: LaunchpadDTO | null }> {
  const wiki = await prisma.clientWiki.findUnique({ where: { clientId: client.id }, select: { id: true } });
  if (!wiki) return { wikiId: null, launchpad: null };
  return { wikiId: wiki.id, launchpad: await getLaunchpadByWikiId(wiki.id) };
}

/** A Launchpad that's assigned, for a write. Says plainly when it isn't there or is switched off. */
async function launchpadForWrite(
  client: ResolvedClient,
  { needsEnabled }: { needsEnabled: boolean },
): Promise<{ wikiId: string; launchpad: LaunchpadDTO }> {
  const { wikiId, launchpad } = await loadLaunchpad(client);
  if (!wikiId || !launchpad?.assigned) {
    throw new Error(`${client.name} has no Launchpad yet. Switch it on with enable_wiki_section (section "launchpad").`);
  }
  if (needsEnabled && !launchpad.enabled) {
    throw new Error(`${client.name}'s Launchpad is switched off, so it can't take changes. Switch it on with enable_wiki_section.`);
  }
  return { wikiId, launchpad };
}

/** One field of the kit by id or exact label (case-insensitive). Ambiguity is an error. */
function findField(
  launchpad: LaunchpadDTO,
  ref: string,
  accept: (f: LaunchpadFieldDef) => boolean,
  what: string,
  clientName: string,
): LaunchpadFieldDef {
  const fields = launchpad.structure.modules.flatMap((m) => m.fields).filter(accept);
  const needle = ref.trim();
  const byId = fields.find((f) => f.id === needle);
  if (byId) return byId;
  const named = fields.filter((f) => f.label.trim().toLowerCase() === needle.toLowerCase());
  if (named.length === 1) return named[0];
  if (named.length > 1) throw new Error(`${named.length} ${what}s on ${clientName}'s Launchpad are called "${ref}". Pass the id from get_launchpad.`);
  throw new Error(`No ${what} "${ref}" on ${clientName}'s Launchpad. See get_launchpad for what it holds.`);
}

/** The kit as a reader needs it: per module, what's asked, what's in, and what's outstanding. */
function launchpadView(lp: LaunchpadDTO) {
  const visible = new Set(visibleFields(lp.structure, lp.enabledModules, lp.answers).map((f) => f.id));
  const items = new Map(lp.items.map((i) => [i.itemId, i]));
  const docs = new Map(lp.docs.map((d) => [d.docKey, d]));
  return {
    enabled: lp.enabled,
    assigned: lp.assigned,
    template: lp.templateName,
    updatedAt: lp.updatedAt,
    completeness: lp.completeness,
    modules: lp.structure.modules.map((m) => {
      const on = Boolean(m.alwaysOn) || lp.enabledModules.includes(m.id);
      if (!on) return { id: m.id, title: m.title, enabled: false };
      const fields = m.fields.filter((f) => visible.has(f.id));
      return {
        id: m.id,
        title: m.title,
        enabled: true,
        alwaysOn: Boolean(m.alwaysOn),
        items: fields
          .filter((f) => f.type === "checklist_item")
          .map((f) => {
            const s = items.get(f.id);
            return {
              id: f.id,
              label: f.label,
              helper: f.helper ?? null,
              status: s?.status ?? "NEEDED",
              ownedByClient: s?.ownedByClient ?? f.ownedByClient ?? null,
              link: s?.link ?? null,
              note: s?.note ?? null,
              updatedBy: s?.updatedBy ?? null,
              updatedAt: s?.updatedAt ?? null,
              custom: isCustomItem(f),
              // File names only: the bytes stay in the app.
              files: (s?.files ?? []).map((file) => ({ filename: file.filename, size: file.size, uploadedBy: file.uploadedByKind })),
            };
          }),
        questions: fields
          .filter((f) => collectsFlatAnswer(f.type))
          .map((f) => ({
            id: f.id,
            label: f.label,
            type: f.type,
            required: Boolean(f.required),
            ...(f.options?.length ? { options: f.options.map((o) => o.id) } : {}),
            answer: lp.answers[f.id] ?? null,
          })),
        docs: fields
          .filter((f) => f.type === "legal_doc" && f.docKey && docs.has(f.docKey))
          .map((f) => {
            const d = docs.get(f.docKey!)!;
            return { docKey: d.docKey, title: d.title, status: d.status, edited: d.edited, approvedAt: d.approvedAt };
          }),
      };
    }),
  };
}

function launchpadLine(clientName: string, lp: LaunchpadDTO): string {
  const c = lp.completeness;
  const off = lp.enabled ? "" : " The section is switched off, so the client can't see it.";
  if (c.total === 0) return `${clientName}'s Launchpad asks for nothing yet.${off}`;
  const left = c.outstanding.length
    ? ` Still needed: ${c.outstanding.slice(0, 8).join(", ")}${c.outstanding.length > 8 ? `, and ${c.outstanding.length - 8} more` : ""}.`
    : " Nothing outstanding.";
  return `${clientName}'s Launchpad is ${c.percent}% done (${c.provided} provided, ${c.na} not needed, ${c.needed} still needed).${left}${off}`;
}

const getLaunchpadSchema = z.object({ client: z.string().min(1) });

const updateItemSchema = z.object({
  client: z.string().min(1),
  item: z.string().min(1),
  status: z.enum(["NEEDED", "PROVIDED", "NA"]).optional(),
  link: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  ownedByClient: z.boolean().nullable().optional(),
});

const answerSchema = z.object({
  client: z.string().min(1),
  answers: z.record(z.string().min(1), z.unknown()),
});

const addItemSchema = z.object({
  client: z.string().min(1),
  module: z.string().min(1),
  label: z.string(),
  helper: z.string().nullable().optional(),
  hint: z.string().nullable().optional(),
  ownedByClient: z.boolean().nullable().optional(),
});

const deleteItemSchema = z.object({ client: z.string().min(1), item: z.string().min(1) });

// ─── Code Handover ────────────────────────────────────────────────────────────

/** Characters of file content one get_code_module call returns, per file and in all. */
export const CODE_FILE_PREVIEW_CHARS = 20_000;
export const CODE_TOTAL_PREVIEW_CHARS = 60_000;

function actorFor(user: EffectiveUser): CodeActor {
  return { userId: user.id, name: user.name?.trim() || user.email, isClient: isExternalRole(user.role) };
}

/** One of this client's modules, by id or exact name (case-insensitive). */
function findModule(modules: WikiCodeModuleRecord[], ref: string, clientName: string): WikiCodeModuleRecord {
  const needle = ref.trim();
  const byId = modules.find((m) => m.id === needle);
  if (byId) return byId;
  const named = modules.filter((m) => m.name.trim().toLowerCase() === needle.toLowerCase());
  if (named.length === 1) return named[0];
  if (named.length > 1) throw new Error(`${named.length} code modules on ${clientName} are called "${ref}". Pass the module's id from list_code_modules.`);
  throw new Error(
    `No code module "${ref}" on ${clientName}. ` +
      (modules.length ? `Its modules: ${modules.map((m) => m.name).join(", ")}.` : "It has no Code Handover modules yet."),
  );
}

async function loadModules(client: ResolvedClient) {
  return (await loadWikiCodeHandover(client.id)).modules;
}

/** A variant on this module, by id or name. */
function findVariant(mod: WikiCodeModuleRecord, ref: string): { id: string; name: string } {
  const needle = ref.trim();
  const v = mod.variants.find((x) => x.id === needle) ?? mod.variants.filter((x) => x.name.trim().toLowerCase() === needle.toLowerCase())[0];
  if (!v) {
    throw new Error(
      `No variant "${ref}" on ${mod.name}. ` + (mod.variants.length ? `Its variants: ${mod.variants.map((x) => x.name).join(", ")}.` : "It has no variants."),
    );
  }
  return v;
}

/**
 * A version of one of this client's modules: by id across every module, or by label within
 * `module` (on `variant`'s line, else the Master line). An id from another client is not found.
 */
function findVersion(
  modules: WikiCodeModuleRecord[],
  clientName: string,
  ref: string,
  moduleRef?: string,
  variantRef?: string,
): { mod: WikiCodeModuleRecord; version: WikiCodeVersionRecord } {
  const needle = ref.trim();
  for (const mod of modules) {
    const v = mod.versions.find((x) => x.id === needle);
    if (v) return { mod, version: v };
  }
  if (!moduleRef) throw new Error(`No version "${ref}" on ${clientName}. Pass the version's id, or its label with \`module\`.`);
  const mod = findModule(modules, moduleRef, clientName);
  const variantId = variantRef ? findVariant(mod, variantRef).id : null;
  const matches = mod.versions.filter((x) => x.variantId === variantId && x.label.trim().toLowerCase() === needle.toLowerCase());
  if (matches.length === 1) return { mod, version: matches[0] };
  if (matches.length > 1) throw new Error(`${matches.length} versions on ${mod.name} are labelled "${ref}". Pass the version's id.`);
  throw new Error(`No version "${ref}" on ${mod.name}'s ${variantRef ? `${variantRef} line` : "Master line"}. See get_code_module.`);
}

function lineName(mod: WikiCodeModuleRecord, variantId: string | null): string {
  if (!variantId) return "Master line";
  return mod.variants.find((v) => v.id === variantId)?.name ?? "Variant";
}

function versionSummary(mod: WikiCodeModuleRecord, v: WikiCodeVersionRecord) {
  return {
    id: v.id,
    label: v.label,
    notes: v.notes,
    line: lineName(mod, v.variantId),
    variantId: v.variantId,
    live: v.isCurrent,
    master: v.isMaster,
    createdAt: v.createdAt,
    createdBy: v.createdByName,
    createdByClient: v.createdByClient,
    updatedBy: v.updatedByName,
    files: v.files.map((f) => ({ filename: f.filename, language: f.language, chars: f.content.length })),
  };
}

function moduleSummary(mod: WikiCodeModuleRecord) {
  const master = mod.versions.find((v) => v.isMaster);
  return {
    id: mod.id,
    name: mod.name,
    description: mod.description,
    locked: mod.lockedAt ? { at: mod.lockedAt, by: mod.lockedByName } : null,
    master: master ? master.label : null,
    live: [null, ...mod.variants.map((v) => v.id)].map((variantId) => ({
      line: lineName(mod, variantId),
      version: mod.versions.find((v) => v.variantId === variantId && v.isCurrent)?.label ?? null,
    })),
    variants: mod.variants.map((v) => ({ id: v.id, name: v.name, copiedFrom: v.baseLabel })),
    versionCount: mod.versions.length,
  };
}

/** A version's files with their contents, capped per file and in all. */
function filesWithContent(v: WikiCodeVersionRecord) {
  let budget = CODE_TOTAL_PREVIEW_CHARS;
  return v.files.map((f) => {
    const take = Math.max(0, Math.min(f.content.length, CODE_FILE_PREVIEW_CHARS, budget));
    budget -= take;
    return {
      filename: f.filename,
      language: f.language,
      chars: f.content.length,
      content: f.content.slice(0, take),
      truncated: take < f.content.length,
    };
  });
}

const fileSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  language: z.string().trim().max(40).optional().nullable(),
  content: z.string().max(MAX_CODE_FILE_CHARS),
});
const filesSchema = z
  .array(fileSchema)
  .min(1)
  .max(MAX_FILES_PER_VERSION)
  .refine((fs) => fs.reduce((n, f) => n + f.content.length, 0) <= MAX_CODE_VERSION_CHARS, {
    message: `All of a version's files together can hold up to ${MAX_CODE_VERSION_CHARS.toLocaleString("en-GB")} characters`,
  });

const FILES_PROP = {
  type: "array",
  description: `The files, as text (up to ${MAX_FILES_PER_VERSION}).`,
  items: {
    type: "object",
    properties: {
      filename: { type: "string" },
      language: { type: "string", description: "e.g. 'cpp', 'arduino', 'python'." },
      content: { type: "string" },
    },
    required: ["filename", "content"],
    additionalProperties: false,
  },
} as const;

const listModulesSchema = z.object({ client: z.string().min(1) });
const getModuleSchema = z.object({ client: z.string().min(1), module: z.string().min(1), version: z.string().min(1).optional() });
const upsertModuleSchema = z.object({
  client: z.string().min(1),
  module: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional().nullable(),
});
const addVersionSchema = z.object({
  client: z.string().min(1),
  module: z.string().min(1),
  label: z.string().trim().min(1).max(60),
  notes: z.string().trim().max(5000).optional().nullable(),
  files: filesSchema,
  makeLive: z.boolean().optional(),
  variant: z.string().min(1).optional(),
});
const updateVersionSchema = z.object({
  client: z.string().min(1),
  version: z.string().min(1),
  module: z.string().min(1).optional(),
  variant: z.string().min(1).optional(),
  label: z.string().trim().min(1).max(60).optional(),
  notes: z.string().trim().max(5000).optional().nullable(),
  files: filesSchema.optional(),
  makeLive: z.boolean().optional(),
  makeMaster: z.boolean().optional(),
});
const createVariantSchema = z.object({
  client: z.string().min(1),
  module: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  notes: z.string().trim().max(2000).optional().nullable(),
  baseVersion: z.string().min(1),
});
const lockSchema = z.object({
  client: z.string().min(1),
  module: z.string().min(1),
  locked: z.boolean(),
  confirm: z.string().max(40).optional(),
});
const listVersionsSchema = z.object({ client: z.string().min(1), module: z.string().min(1).optional() });
const restoreSchema = z.object({
  client: z.string().min(1),
  version: z.string().min(1),
  eventId: z.string().trim().min(1).max(40),
  module: z.string().min(1).optional(),
});

/** Kinds whose event kept the version as it was, so it can be put back. */
const RESTORABLE_KINDS = new Set(["version_edited", "restored"]);

// ─── Golf Data + Design System ────────────────────────────────────────────────

const golfSchema = z.object({ client: z.string().min(1), refresh: z.boolean().optional() });
const getDesignSchema = z.object({ client: z.string().min(1) });
const setDesignSchema = z.object({
  client: z.string().min(1),
  tokens: z.union([z.string(), z.record(z.string(), z.unknown())]),
  status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).optional(),
});

/** The design system without its public share token (a credential for /brand/[token]). */
function designView(ds: DesignSystemDTO) {
  return {
    exists: ds.exists,
    enabled: ds.enabled,
    status: ds.status,
    updatedAt: ds.updatedAt,
    updatedBy: ds.updatedBy,
    showFoundryBranding: ds.showFoundryBranding,
    guidelinesEnabled: ds.guidelinesEnabled,
    sharedPublicly: ds.share.enabled,
    tokens: ds.tokens,
  };
}

function designLine(clientName: string, ds: DesignSystemDTO): string {
  if (!ds.exists || !ds.tokens) return `${clientName} has no design system yet. Save one with set_design_system.`;
  const t: DesignTokens = ds.tokens;
  const primary = t.colours?.primary?.map((c) => c.hex).filter(Boolean).slice(0, 3) ?? [];
  return (
    `${clientName}'s design system (${ds.status.toLowerCase()}${ds.enabled ? "" : ", hidden from the wiki"}): ` +
    `${t.typography?.displayFont ?? "?"} / ${t.typography?.bodyFont ?? "?"}` +
    `${primary.length ? `, primary ${primary.join(", ")}` : ""}.`
  );
}

// ─── The tools ────────────────────────────────────────────────────────────────

export function buildDeliveryKitTools({ resolveClient, textResult }: DeliveryKitToolDeps): ToolDef[] {
  return [
    {
      name: "get_launchpad",
      description:
        "Read a client's Launchpad: what we need FROM them to start and ship. Returns each module " +
        "(on or off), its requirements with status (NEEDED, PROVIDED, NA), link, note, owner and file " +
        "names, the questions with their answers, the legal docs' status, and what's still outstanding.",
      inputSchema: {
        type: "object",
        properties: { client: CLIENT_PROP },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = getLaunchpadSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const { launchpad } = await loadLaunchpad(client);
        if (!launchpad?.assigned) {
          return textResult(
            { enabled: launchpad?.enabled ?? false, assigned: false },
            `${client.name} has no Launchpad yet. Switch it on with enable_wiki_section (section "launchpad").`,
          );
        }
        return textResult(launchpadView(launchpad), launchpadLine(client.name, launchpad));
      },
    },
    {
      name: "update_launchpad_item",
      description:
        "Move one of a client's Launchpad requirements: status (NEEDED, PROVIDED, NA), link (https only; " +
        "\"\" clears it), note, or ownedByClient. Adding a link marks it PROVIDED; clearing the last " +
        "evidence moves it back to NEEDED. Address it by id or exact label (see get_launchpad). The " +
        "client sees it was Gitwork. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          item: { type: "string", description: "The requirement's id or exact label." },
          status: { type: "string", enum: ["NEEDED", "PROVIDED", "NA"] },
          link: { type: ["string", "null"], description: "An https:// link, or \"\"/null to clear it." },
          note: { type: ["string", "null"] },
          ownedByClient: { type: ["boolean", "null"], description: "true: the client owns it. null: the template's default." },
        },
        required: ["client", "item"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "manage the Launchpad");
        const p = updateItemSchema.parse(args);
        const { client: clientRef, item: itemRef, ...rest } = p;
        const patch = launchpadItemPatchSchema.parse(rest);
        const client = await resolveClient(user, clientRef);
        const { wikiId, launchpad } = await launchpadForWrite(client, { needsEnabled: true });
        const field = findField(launchpad, itemRef, (f) => f.type === "checklist_item", "requirement", client.name);
        const actor = user.name?.trim() || user.email || "Gitwork";
        const updated = await updateLaunchpadItem(wikiId, field.id, patch, actor);
        if (!updated) throw new Error(`That requirement isn't part of ${client.name}'s Launchpad.`);
        const state = updated.items.find((i) => i.itemId === field.id);
        return textResult(
          { item: { id: field.id, label: field.label, ...state }, completeness: updated.completeness },
          `"${field.label}" on ${client.name}'s Launchpad is now ${state?.status ?? "NEEDED"}. ${updated.completeness.percent}% done.`,
        );
      },
    },
    {
      name: "answer_launchpad_question",
      description:
        "Fill in answers to a client's Launchpad questions (the plain fields, not requirements or legal " +
        "docs). `answers` maps each question's id or exact label to its value. Every answer is checked " +
        "against the question's type first; if any is unknown or invalid, nothing is saved. Requires " +
        "'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          answers: {
            type: "object",
            description: "{ questionIdOrLabel: value }. Values: text, number, boolean, or an array of option ids for multi-select.",
            additionalProperties: true,
          },
        },
        required: ["client", "answers"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "manage the Launchpad");
        const p = answerSchema.parse(args);
        if (Object.keys(p.answers).length === 0) throw new Error("Nothing to save. Pass at least one answer.");
        const client = await resolveClient(user, p.client);
        const { wikiId, launchpad } = await launchpadForWrite(client, { needsEnabled: true });
        const byId: Record<string, unknown> = {};
        const problems: string[] = [];
        const labels: string[] = [];
        for (const [ref, raw] of Object.entries(p.answers)) {
          let field: LaunchpadFieldDef;
          try {
            field = findField(launchpad, ref, (f) => collectsFlatAnswer(f.type), "question", client.name);
          } catch (err) {
            problems.push(err instanceof Error ? err.message : String(err));
            continue;
          }
          const check = validateLaunchpadAnswer(field, raw);
          if (!check.ok) {
            problems.push(check.error ?? `${field.label}: that answer isn't valid.`);
            continue;
          }
          byId[field.id] = raw;
          labels.push(field.label);
        }
        if (problems.length) throw new Error(`Nothing saved. ${problems.join(" ")}`);
        const body = launchpadAnswersSchema.parse({ answers: byId });
        const updated = await saveLaunchpadAnswers(wikiId, body.answers);
        if (!updated) throw new Error(`${client.name}'s Launchpad couldn't take the answers.`);
        return textResult(
          { saved: Object.fromEntries(Object.keys(byId).map((id) => [id, updated.answers[id] ?? null])) },
          `Saved ${plural(labels.length, "answer")} on ${client.name}'s Launchpad: ${labels.join(", ")}.`,
        );
      },
    },
    {
      name: "add_launchpad_item",
      description:
        "Add a requirement to ONE client's Launchpad (never the template), in one of its modules (id " +
        "or title, see get_launchpad). Give it a label, and optionally the one-line helper (why we " +
        "need it / how to get it), a hint, and whether the client owns it. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          module: { type: "string", description: "The module's id or title, e.g. 'Foundations' or 'iOS'." },
          label: { type: "string", description: "What we need, e.g. 'Brand photography'." },
          helper: { type: "string", description: "Why we need it / how to get it, one line." },
          hint: { type: "string" },
          ownedByClient: { type: "boolean", description: "true for an account or asset the client must own." },
        },
        required: ["client", "module", "label"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "manage the Launchpad");
        const p = addItemSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const { wikiId, launchpad } = await launchpadForWrite(client, { needsEnabled: false });
        const ref = p.module.trim().toLowerCase();
        const mod =
          launchpad.structure.modules.find((m) => m.id === p.module.trim()) ??
          launchpad.structure.modules.find((m) => m.title.trim().toLowerCase() === ref);
        if (!mod) {
          throw new Error(
            `No module "${p.module}" on ${client.name}'s Launchpad. Its modules: ${launchpad.structure.modules.map((m) => m.title).join(", ")}.`,
          );
        }
        const { moduleId, ...input } = launchpadCustomItemCreateSchema.parse({
          moduleId: mod.id,
          label: p.label,
          helper: p.helper,
          hint: p.hint,
          ownedByClient: p.ownedByClient,
        });
        const before = new Set(launchpad.structure.modules.flatMap((m) => m.fields.map((f) => f.id)));
        const updated = await addLaunchpadCustomItem(wikiId, moduleId, input);
        if (!updated) throw new Error(`That module isn't part of ${client.name}'s Launchpad.`);
        const added = updated.structure.modules.flatMap((m) => m.fields).find((f) => !before.has(f.id));
        const moduleOn = Boolean(mod.alwaysOn) || updated.enabledModules.includes(mod.id);
        return textResult(
          { id: added?.id ?? null, label: input.label, module: mod.title },
          `Added "${input.label}" to ${mod.title} on ${client.name}'s Launchpad.` +
            (moduleOn ? "" : ` ${mod.title} is switched off for them, so they won't see it until it's on.`),
        );
      },
    },
    {
      name: "delete_launchpad_item",
      description:
        "Remove a requirement that was added for this client (add_launchpad_item). Template " +
        "requirements can't be removed here: mark one NA with update_launchpad_item instead. Its " +
        "status, note and files are kept, so nothing the client sent is lost. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          item: { type: "string", description: "The requirement's id or exact label." },
        },
        required: ["client", "item"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "manage the Launchpad");
        const p = deleteItemSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const { wikiId, launchpad } = await launchpadForWrite(client, { needsEnabled: false });
        const field = findField(launchpad, p.item, (f) => f.type === "checklist_item", "requirement", client.name);
        if (!isCustomItem(field)) {
          throw new Error(`"${field.label}" comes from the template, so it can't be removed for one client. Mark it NA with update_launchpad_item.`);
        }
        const updated = await removeLaunchpadCustomItem(wikiId, field.id);
        if (!updated) throw new Error(`"${field.label}" isn't a requirement added for ${client.name}.`);
        return textResult({ removed: true, id: field.id }, `Removed "${field.label}" from ${client.name}'s Launchpad.`);
      },
    },
    {
      name: "list_code_modules",
      description:
        "List a client's Code Handover modules (one per piece of hardware or app): description, whether " +
        "it's locked and by whom, the Master version, what's Live on each line, and its variants. No " +
        "file contents: use get_code_module for those.",
      inputSchema: {
        type: "object",
        properties: { client: CLIENT_PROP },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = listModulesSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const section = await loadWikiCodeHandover(client.id);
        const modules = section.modules.map(moduleSummary);
        return textResult(
          { enabled: section.enabled, modules },
          modules.length
            ? `${client.name} has ${plural(modules.length, "code module")}: ` +
                modules
                  .map((m) => `${m.name}${m.master ? ` (Master ${m.master})` : ""}${m.locked ? ", locked" : ""}`)
                  .join("; ") +
                "." +
                (section.enabled ? "" : " The section is switched off.")
            : `${client.name} has no Code Handover modules yet.`,
        );
      },
    },
    {
      name: "get_code_module",
      description:
        "Read one Code Handover module: its variants and every version (line, Live, Master, who made it, " +
        `file names and sizes). Pass \`version\` (id or label) to get that version's file contents, capped ` +
        `at ${CODE_FILE_PREVIEW_CHARS.toLocaleString("en-GB")} characters a file and ` +
        `${CODE_TOTAL_PREVIEW_CHARS.toLocaleString("en-GB")} in all; a cut file says truncated.`,
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          module: { type: "string", description: "The module's id or exact name (see list_code_modules)." },
          version: { type: "string", description: "A version's id or label, to include its files' contents." },
        },
        required: ["client", "module"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = getModuleSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const modules = await loadModules(client);
        const mod = findModule(modules, p.module, client.name);
        let withFiles: (Omit<ReturnType<typeof versionSummary>, "files"> & { files: ReturnType<typeof filesWithContent> }) | null = null;
        if (p.version) {
          const { mod: owner, version } = findVersion(modules, client.name, p.version, mod.id);
          if (owner.id !== mod.id) throw new Error(`Version "${p.version}" isn't on ${mod.name}.`);
          withFiles = { ...versionSummary(mod, version), files: filesWithContent(version) };
        }
        const truncated = withFiles?.files.some((f) => f.truncated) ?? false;
        return textResult(
          {
            ...moduleSummary(mod),
            versions: mod.versions.map((v) => versionSummary(mod, v)),
            ...(withFiles ? { version: withFiles } : {}),
          },
          `${mod.name} (${client.name}): ${plural(mod.versions.length, "version")}, ${plural(mod.variants.length, "variant")}` +
            `${mod.lockedAt ? `, locked by ${mod.lockedByName ?? "someone"}` : ""}.` +
            (withFiles ? ` Files of ${withFiles.label} included${truncated ? " (some cut short)" : ""}.` : ""),
        );
      },
    },
    {
      name: "upsert_code_module",
      description:
        "Create a Code Handover module on a client's wiki, or rename it / change its description. Pass " +
        "`module` (id or name) to change one; without it, a module with this exact `name` is updated, " +
        "else a new one is made (which switches the section on). A locked module refuses changes.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          module: { type: "string", description: "The module to change (id or exact name). Omit to create or match by name." },
          name: { type: "string", description: "The module's name, e.g. 'Receiver'." },
          description: { type: ["string", "null"] },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeamWriter(user, "change Code Handover");
        const p = upsertModuleSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const modules = await loadModules(client);
        const existing = p.module
          ? findModule(modules, p.module, client.name)
          : p.name
            ? modules.find((m) => m.name.trim().toLowerCase() === p.name!.trim().toLowerCase())
            : undefined;
        if (!existing) {
          if (!p.name) throw new Error("A new module needs a `name`.");
          const created = await createCodeModule(client.id, { name: p.name, description: p.description }, actorFor(user));
          return textResult(moduleSummary(created), `Added code module "${created.name}" to ${client.name}.`);
        }
        if (p.name === undefined && p.description === undefined) throw new Error("Nothing to change. Pass a name or description.");
        const updated = await updateCodeModule(client.id, existing.id, { name: p.name, description: p.description });
        if (!updated) throw new Error(`No code module "${existing.name}" on ${client.name}.`);
        return textResult(moduleSummary(updated), `Updated code module "${updated.name}" on ${client.name}.`);
      },
    },
    {
      name: "add_code_version",
      description:
        "Add a new version of a Code Handover module, with its files as text, to the Master line or to a " +
        "variant's line. It becomes that line's Live version unless makeLive is false. A locked module " +
        `refuses it. Up to ${MAX_FILES_PER_VERSION} files.`,
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          module: { type: "string", description: "The module's id or exact name." },
          label: { type: "string", description: "e.g. 'v1.2'." },
          notes: { type: "string", description: "What changed." },
          files: FILES_PROP,
          makeLive: { type: "boolean", description: "Default true." },
          variant: { type: "string", description: "A variant's id or name, to add it to that line instead of Master." },
        },
        required: ["client", "module", "label", "files"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeamWriter(user, "change Code Handover");
        const p = addVersionSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const mod = findModule(await loadModules(client), p.module, client.name);
        const variant = p.variant ? findVariant(mod, p.variant) : null;
        const version = await createCodeVersion(
          client.id,
          mod.id,
          { label: p.label, notes: p.notes, files: p.files, makeCurrent: p.makeLive, variantId: variant?.id ?? null },
          actorFor(user),
        );
        if (!version) throw new Error(`No code module "${p.module}" on ${client.name}.`);
        return textResult(
          versionSummary(mod, version),
          `Added ${version.label} to ${mod.name} (${variant ? variant.name : "Master line"}) on ${client.name}` +
            `${version.isCurrent ? ", now Live" : ""}, with ${plural(version.files.length, "file")}.`,
        );
      },
    },
    {
      name: "update_code_version",
      description:
        "Change a Code Handover version: label, notes, or files (which replace all its files; the old " +
        "copy is kept in the history), or mark it Live on its line (makeLive) or Master (makeMaster, " +
        "Master line only). Address it by id, or by label with `module` (and `variant` for a variant's " +
        "line). A locked module refuses it.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          version: { type: "string", description: "The version's id, or its label with `module`." },
          module: { type: "string", description: "The module's id or name, when `version` is a label." },
          variant: { type: "string", description: "The variant's line, when `version` is a label on it." },
          label: { type: "string" },
          notes: { type: ["string", "null"] },
          files: FILES_PROP,
          makeLive: { type: "boolean" },
          makeMaster: { type: "boolean" },
        },
        required: ["client", "version"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeamWriter(user, "change Code Handover");
        const p = updateVersionSchema.parse(args);
        if (p.label === undefined && p.notes === undefined && !p.files && !p.makeLive && !p.makeMaster) {
          throw new Error("Nothing to change. Pass a label, notes, files, makeLive or makeMaster.");
        }
        const client = await resolveClient(user, p.client);
        const { mod, version } = findVersion(await loadModules(client), client.name, p.version, p.module, p.variant);
        const updated = await updateCodeVersion(
          client.id,
          version.id,
          { label: p.label, notes: p.notes, files: p.files, makeCurrent: p.makeLive, makeMaster: p.makeMaster },
          actorFor(user),
        );
        if (!updated) throw new Error(`No version "${p.version}" on ${client.name}.`);
        const marks = [updated.isCurrent && p.makeLive ? "Live" : "", updated.isMaster && p.makeMaster ? "Master" : ""].filter(Boolean);
        return textResult(
          versionSummary(mod, updated),
          `Updated ${updated.label} of ${mod.name} on ${client.name}${marks.length ? `, now ${marks.join(" and ")}` : ""}.`,
        );
      },
    },
    {
      name: "create_code_variant",
      description:
        "Make a variant of a Code Handover module (e.g. one venue's code) as a full copy of a Master-line " +
        "version, which becomes the variant's first Live version. A locked module refuses it.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          module: { type: "string", description: "The module's id or exact name." },
          name: { type: "string", description: "e.g. 'Old Trafford'." },
          notes: { type: "string" },
          baseVersion: { type: "string", description: "The Master-line version to copy: id or label." },
        },
        required: ["client", "module", "name", "baseVersion"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeamWriter(user, "change Code Handover");
        const p = createVariantSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const modules = await loadModules(client);
        const mod = findModule(modules, p.module, client.name);
        const { mod: owner, version } = findVersion(modules, client.name, p.baseVersion, mod.id);
        if (owner.id !== mod.id) throw new Error(`Version "${p.baseVersion}" isn't on ${mod.name}.`);
        const variant = await createCodeVariant(
          client.id,
          mod.id,
          { name: p.name, notes: p.notes, baseVersionId: version.id },
          actorFor(user),
        );
        if (!variant) throw new Error(`No code module "${p.module}" on ${client.name}.`);
        return textResult(variant, `Made variant "${variant.name}" of ${mod.name} on ${client.name}, copied from ${version.label}.`);
      },
    },
    {
      name: "set_code_lock",
      description:
        "Lock a Code Handover module so nothing about it can change, or unlock it. Unlocking needs " +
        `confirm: "${UNLOCK_PHRASE}", exactly as the wiki asks; only unlock when the person has asked ` +
        "for it. Both are recorded in the module's history under your name.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          module: { type: "string", description: "The module's id or exact name." },
          locked: { type: "boolean" },
          confirm: { type: "string", description: `To unlock: "${UNLOCK_PHRASE}".` },
        },
        required: ["client", "module", "locked"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeamWriter(user, "lock or unlock code");
        const p = lockSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const mod = findModule(await loadModules(client), p.module, client.name);
        const actor = actorFor(user);
        const updated = p.locked
          ? await lockCodeModule(client.id, mod.id, actor)
          : await unlockCodeModule(client.id, mod.id, p.confirm ?? "", actor);
        if (!updated) throw new Error(`No code module "${p.module}" on ${client.name}.`);
        return textResult(
          moduleSummary(updated),
          updated.lockedAt ? `${updated.name} on ${client.name} is locked.` : `${updated.name} on ${client.name} is unlocked.`,
        );
      },
    },
    {
      name: "list_code_versions",
      description:
        "A Code Handover module's versions on every line, and its history (uploads, edits, Live and " +
        "Master, locks, variants, deletions; newest first, up to 50). An edit kept the version as it " +
        "was: entries marked canRestore can be put back with restore_code_version. Omit `module` for " +
        "every module's history.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          module: { type: "string", description: "The module's id or exact name. Omit for all." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = listVersionsSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const modules = await loadModules(client);
        const mod = p.module ? findModule(modules, p.module, client.name) : null;
        const versionIds = new Set(modules.flatMap((m) => m.versions.map((v) => v.id)));
        const events = (await listCodeEvents(client.id))
          .filter((e) => !mod || e.moduleId === mod.id)
          .slice(0, 50)
          .map((e) => ({
            eventId: e.id,
            module: e.moduleName,
            kind: e.kind,
            by: e.actorName,
            byClient: e.actorIsClient,
            at: e.createdAt,
            version: e.versionLabel,
            versionId: e.versionId,
            variant: e.variantName,
            detail: e.detail,
            // Earlier copies are listed, never sent: their files can be megabytes.
            canRestore: Boolean(
              RESTORABLE_KINDS.has(e.kind) && e.versionId && versionIds.has(e.versionId) && e.before?.files.length,
            ),
          }));
        const scope = mod ? [mod] : modules;
        return textResult(
          {
            versions: scope.flatMap((m) => m.versions.map((v) => ({ module: m.name, ...versionSummary(m, v) }))),
            history: events,
          },
          `${mod ? mod.name : `${client.name}'s Code Handover`}: ` +
            `${plural(scope.reduce((n, m) => n + m.versions.length, 0), "version")}, ` +
            `${events.length} history ${events.length === 1 ? "entry" : "entries"}` +
            `${events.some((e) => e.canRestore) ? `, ${events.filter((e) => e.canRestore).length} that can be put back` : ""}.`,
        );
      },
    },
    {
      name: "restore_code_version",
      description:
        "Put a Code Handover version back to how it was before an edit: pass the version and the eventId " +
        "of the edit (a canRestore entry from list_code_versions). The current copy is kept in the " +
        "history, so this can itself be undone. A locked module refuses it.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          version: { type: "string", description: "The version's id (or label with `module`)." },
          eventId: { type: "string", description: "The history entry that kept the earlier copy." },
          module: { type: "string", description: "The module's id or name, when `version` is a label." },
        },
        required: ["client", "version", "eventId"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeamWriter(user, "change Code Handover");
        const p = restoreSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const { mod, version } = findVersion(await loadModules(client), client.name, p.version, p.module);
        const restored = await restoreCodeVersion(client.id, version.id, p.eventId, actorFor(user));
        if (!restored) throw new Error(`No version "${p.version}" on ${client.name}.`);
        return textResult(
          versionSummary(mod, restored),
          `Put ${restored.label} of ${mod.name} on ${client.name} back to its earlier copy (${plural(restored.files.length, "file")}).`,
        );
      },
    },
    {
      name: "get_golf_data",
      description:
        "Read the Golf Data console's summary for Wedge: system status, the headline figures (courses, " +
        "venues, equipment, GPS coverage, course requests), the course backend's numbers, data-quality " +
        "issues, providers and datasets. Read-only; Wedge's wiki only. Pass refresh to skip the cache.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          refresh: { type: "boolean", description: "Read fresh figures instead of the cached ones." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = golfSchema.parse(args);
        const client = await resolveClient(user, p.client);
        // Big Wedge's console: a `wedge` client in Gitwork's workspace only (§270).
        if (!(await hasGolfData(user.workspaceId, client.slug))) throw new Error(`Golf Data is only on Wedge's wiki, not ${client.name}'s.`);
        const c = await getGolfDataConsole(client.id, user.workspaceId, { force: p.refresh === true });
        // A whitelist, not the whole console: aggregate figures only, no decoration, and nothing a
        // later field on the console could add (a URL, a key) reaches Claude without a decision.
        const summary = {
          updatedAt: c.updatedAt,
          status: c.systemStatus.label,
          metrics: c.metrics.map((m) => ({ label: m.label, value: m.value, detail: m.sub, tone: m.tone })),
          courses: {
            total: c.courses.total,
            added: c.courses.added,
            pending: c.courses.pending,
            rejected: c.courses.rejected,
            countries: c.courses.countries,
            missingCountry: c.courses.missingCountry,
            coveragePct: c.courses.coveragePct,
          },
          equipment: { total: c.equipment.total, manufacturers: c.equipment.manufacturers, categories: c.equipment.categories },
          backend: c.backend
            ? {
                connected: c.backend.connected,
                courses: c.backend.courses,
                venues: c.backend.venues,
                withGps: c.backend.withGps,
                gpsPoints: c.backend.gpsPoints,
                holes: c.backend.holes,
                countries: c.backend.countries,
                gpsCoveragePct: c.backend.gpsCoveragePct,
                missingGps: c.backend.missingGps,
                missingTees: c.backend.missingTees,
              }
            : null,
          validation: {
            critical: c.validation.critical,
            errors: c.validation.errors,
            warnings: c.validation.warnings,
            info: c.validation.info,
            issues: c.validation.issues.map((i) => ({ issue: i.issue, dataset: i.dataset, count: i.count, severity: i.severity })),
          },
          providers: c.providers.map((pr) => ({ name: pr.name, domain: pr.domain, status: pr.status, successPct: pr.success, issues: pr.issues })),
          datasets: Object.fromEntries(
            Object.entries(c.datasets).map(([domain, rows]) => [domain, rows.map((r) => ({ label: r.label, records: r.records, status: r.status }))]),
          ),
        };
        const issueLine = c.validation.issues.length
          ? ` Issues: ${c.validation.issues.map((i) => `${i.issue} (${i.count})`).join(", ")}.`
          : " No data issues.";
        return textResult(
          summary,
          `Golf Data (${client.name}): ${c.systemStatus.label}. ` +
            c.metrics.map((m) => `${m.label} ${m.value}`).join(" · ") +
            "." +
            (c.backend && !c.backend.connected ? " The course backend is offline." : "") +
            issueLine,
        );
      },
    },
    {
      name: "get_design_system",
      description:
        "Read a client's design system (Portal → Design System): the DesignTokens JSON (colours, " +
        "typography, spacing, radius, buttons, logo rules, CSS variables), its status, and whether " +
        "it's shown on the wiki. The public share link's token is never returned.",
      inputSchema: {
        type: "object",
        properties: { client: CLIENT_PROP },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = getDesignSchema.parse(args);
        const client = await resolveClient(user, p.client);
        const ds = await getClientDesignSystem(user, client.id);
        return textResult(designView(ds), designLine(client.name, ds));
      },
    },
    {
      name: "set_design_system",
      description:
        "Save a client's design system: the whole DesignTokens JSON (clientName, colours.primary / " +
        "secondary / neutrals, typography with displayFont, bodyFont, systemFallback and scale, spacing, " +
        "radius, and the optional parts), checked against the same schema Portal uses. Replaces what's " +
        "there; read it with get_design_system first to change one part. Status defaults to ACTIVE. " +
        "Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: CLIENT_PROP,
          tokens: { type: ["object", "string"], description: "The DesignTokens object, or that object as a JSON string." },
          status: { type: "string", enum: ["DRAFT", "ACTIVE", "ARCHIVED"] },
        },
        required: ["client", "tokens"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertClientManager(user, "manage client design systems");
        const p = setDesignSchema.parse(args);
        let tokens: unknown = p.tokens;
        if (typeof tokens === "string") {
          try {
            tokens = JSON.parse(tokens);
          } catch {
            throw new Error("`tokens` isn't valid JSON.");
          }
        }
        const body = designSystemSaveSchema.parse({ tokens, status: p.status });
        const client = await resolveClient(user, p.client);
        const saved = await saveClientDesignSystem(user, client.id, { tokens: body.tokens as DesignTokens, status: body.status });
        return textResult(designView(saved), `Saved. ${designLine(client.name, saved)}`);
      },
    },
  ];
}
