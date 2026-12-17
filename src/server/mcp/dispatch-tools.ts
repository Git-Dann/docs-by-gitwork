/**
 * Dispatch over MCP (§345): ask it, read and tidy your own chats, rate an answer, confirm what it
 * proposed, and, for Super Admins, everything on Dispatch's page (/app/dispatch, §371): the switch and budget, the
 * knowledge base, the library, the reviews queue, and Tune Dispatch (vocabulary, answer rules,
 * approved answers, test questions, publish and restore).
 *
 * Every gate is the web's own, called the same way:
 * - Asking, chats, memories, ratings, proposals and drafts: `assertAssistantAvailable` (the
 *   'Use Dispatch' permission and Portal, and the workspace switch, which Super Admins pass).
 * - Settings, knowledge, library, reviews and tuning: `assertSuperAdmin`, as each route does.
 * - Every write a route audits is audited here under the same action name, so the audit log reads
 *   the same whichever way the change was made.
 * - No secret is read or written: the Figma token and the Anthropic Admin key are only ever
 *   reported as connected or not, and are changed in Settings.
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { MAX_QUESTION_CHARS } from "@/lib/dispatch/limits";
import { COMPANY_CLIENT_ID, COMPANY_LABEL, COMPANY_SLUG, isCompanyChat } from "@/lib/dispatch/company";
import { DRAFT_FIELDS } from "@/lib/dispatch/draft";
import { RATING_COMMENT_MAX, ROOT_CAUSES, SHARE_NOTICE, type RootCause } from "@/lib/dispatch/tuning";
import { testSchema, type TuningConfig } from "@/lib/dispatch/tuning-config";
import { assertSuperAdmin, type EffectiveUser } from "@/server/auth/effective-user";
import { recordAuditEntry } from "@/server/audit-log";
import { assertAssistantAvailable } from "@/server/dispatch/assistant/access-gate";
import { decideAction } from "@/server/dispatch/assistant/actions";
import { getDispatchBrief } from "@/server/dispatch/assistant/brief";
import { draftTaskField } from "@/server/dispatch/assistant/draft";
import { knowledgeStatus } from "@/server/dispatch/assistant/knowledge";
import { runTurn } from "@/server/dispatch/assistant/loop";
import { addMemory, deleteMemory, listMemories } from "@/server/dispatch/assistant/memory";
import { openScope } from "@/server/dispatch/assistant/scope";
import { deleteOwnConversation, getOwnConversation, listOwnConversations } from "@/server/dispatch/assistant/store";
import { chatTimeline } from "@/server/dispatch/assistant/timeline";
import {
  addLinkToLibrary,
  deleteLibraryFiles,
  getLibraryRow,
  libraryPreview,
  listLibrary,
  refreshLink,
  rereadLibraryFile,
  updateLibraryFile,
} from "@/server/dispatch/library";
import { dispatchSettingsView } from "@/server/dispatch/settings-view";
import { getRating, listRatings, rateAnswer, reviewRating } from "@/server/dispatch/tuning";
import {
  createTest,
  deleteTest,
  discardDraft,
  draftTuning,
  listTests,
  publishDraft,
  restoreVersion,
  runTest,
  saveDraft,
  tuningState,
  updateTest,
} from "@/server/dispatch/tuning-config";
import type { ToolDef } from "@/server/mcp/tool-kit";
import type { Prisma } from "@prisma/client";

type Result = Awaited<ReturnType<ToolDef["handler"]>>;

export interface DispatchToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;
  textResult: (payload: unknown, summary?: string) => Result;
}

const audit = (user: EffectiveUser, action: string, target: string, extra: { before?: unknown; after?: unknown } = {}) =>
  recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action, target, ...extra } as Parameters<typeof recordAuditEntry>[0]);

/** A tuning id for a new vocabulary term or approved answer, the shape the editor makes. */
const newId = () => randomUUID().replace(/-/g, "").slice(0, 16);

/** Read the draft, change it, save it (validated by the same schema the editor saves through). */
async function editDraft(workspaceId: string, change: (draft: TuningConfig) => TuningConfig) {
  const draft = await draftTuning(workspaceId);
  await saveDraft(workspaceId, change(structuredClone(draft)));
  const state = await tuningState(workspaceId);
  return { draft: state.draft, unpublishedChanges: state.changes };
}

const PUBLISH_HINT = "It is saved to the draft: publish_dispatch_tuning makes it live.";

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});

const idProp = (what: string) => ({ type: "string", description: what });

export function buildDispatchTools({ resolveClient, textResult }: DispatchToolDeps): ToolDef[] {
  /** A client, or the whole company (§346): openScope refuses the company to anyone below Admin. */
  const clientIdFor = async (user: EffectiveUser, input: string): Promise<string> =>
    /^(company|whole company|_company)$/i.test(input.trim()) ? COMPANY_CLIENT_ID : (await resolveClient(user, input)).id;
  return [
    // ── Everyone Dispatch is switched on for ───────────────────────────────────────────────
    {
      name: "ask_dispatch",
      description:
        "Ask Dispatch a question, as the panel in Foundry does, and get its whole answer back: the text, the " +
        "sources it used, and any change it proposes (a task to create, say), which is only made once you call " +
        "decide_dispatch_action. A new chat needs a client to start from (it can move to another of your clients), " +
        "or, for Admins and Super Admins, client \"company\" for a chat about the whole company rather than one client; " +
        "pass conversationId to follow up in the same chat. Dispatch answers as you, with your permissions.",
      inputSchema: obj(
        {
          question: { type: "string", description: `Up to ${MAX_QUESTION_CHARS} characters.` },
          client: idProp('Client slug, id or name, or "company" (Admins) for the whole company. Needed for a new chat.'),
          conversationId: idProp("A chat to continue, from a previous answer or list_dispatch_conversations."),
          timeZone: { type: "string", description: "IANA timezone, e.g. Europe/London, so times are your own." },
        },
        ["question"],
      ),
      handler: async (user, args) => {
        const p = z
          .object({
            question: z.string().trim().min(1).max(MAX_QUESTION_CHARS),
            client: z.string().min(1).optional(),
            conversationId: z.string().min(1).max(40).optional(),
            timeZone: z.string().max(64).optional(),
          })
          .strict()
          .parse(args);
        await assertAssistantAvailable(user);
        let clientId: string | undefined;
        if (p.conversationId) clientId = (await getOwnConversation(user, p.conversationId)).clientId;
        if (clientId === undefined && !p.client) throw new Error("Name a client to start a new chat (client), or pass a conversationId to follow up.");
        if (clientId === undefined) clientId = await clientIdFor(user, p.client!);
        const scope = await openScope(user, { id: clientId }, "web");

        let conversationId: string | undefined = p.conversationId;
        let text = "";
        const notices: string[] = [];
        const actions: { id: string; kind: string; title: string; lines: string[] }[] = [];
        let sources: unknown[] = [];
        let movedTo: { slug: string; name: string } | null = null;
        const turn = await runTurn({
          scope,
          question: p.question,
          conversationId: p.conversationId,
          timeZone: p.timeZone,
          emit: {
            conversation: (id) => (conversationId = id),
            text: (delta) => (text += delta),
            status: () => undefined,
            action: (card) => actions.push(card),
            sources: (list) => (sources = list),
            notice: (n) => notices.push(n),
            client: (c) => (movedTo = c),
          },
        });
        return textResult(
          {
            conversationId: turn.conversationId ?? conversationId,
            outcome: turn.outcome,
            client: movedTo ?? { slug: scope.client.slug, name: scope.client.name },
            answer: text.trim(),
            sources,
            proposedActions: actions,
            notices,
          },
          turn.outcome === "answered"
            ? `Dispatch answered${actions.length ? ` and proposes ${actions.length} change${actions.length === 1 ? "" : "s"} (decide_dispatch_action)` : ""}.`
            : turn.outcome === "no_key"
              ? "Dispatch has no AI key to answer with. A Super Admin adds an Anthropic, OpenAI or Gemini key in Settings → Integrations."
              : "Dispatch couldn't answer that time.",
        );
      },
    },
    {
      name: "decide_dispatch_action",
      description:
        "Confirm or cancel a change Dispatch proposed in one of your chats (ask_dispatch returns their ids). " +
        "Nothing is changed until you confirm, and each proposal can be decided once.",
      inputSchema: obj({ actionId: idProp("The proposal's id."), decision: { type: "string", enum: ["confirm", "cancel"] } }, ["actionId", "decision"]),
      handler: async (user, args) => {
        const p = z.object({ actionId: z.string().min(1).max(40), decision: z.enum(["confirm", "cancel"]) }).strict().parse(args);
        await assertAssistantAvailable(user);
        const result = await decideAction(user, p.actionId, p.decision);
        return textResult(result, result.message);
      },
    },
    {
      name: "list_dispatch_conversations",
      description: "Your own Dispatch chats, newest first, optionally for one client. Nobody else's are ever listed.",
      inputSchema: obj({ client: idProp("Client slug, id or name.") }),
      handler: async (user, args) => {
        const p = z.object({ client: z.string().min(1).optional() }).strict().parse(args);
        await assertAssistantAvailable(user);
        const clientId = p.client ? await clientIdFor(user, p.client) : undefined;
        const rows = await listOwnConversations(user, clientId);
        return textResult(rows, `${rows.length} chat${rows.length === 1 ? "" : "s"}.`);
      },
    },
    {
      name: "get_dispatch_conversation",
      description:
        "One of your Dispatch chats in full: each question, each answer and each proposed change with its status. " +
        "Questions are numbered from 0 as `turn`, which rate_dispatch_answer takes.",
      inputSchema: obj({ conversationId: idProp("The chat's id.") }, ["conversationId"]),
      handler: async (user, args) => {
        const { conversationId } = z.object({ conversationId: z.string().min(1).max(40) }).strict().parse(args);
        await assertAssistantAvailable(user);
        const conv = await getOwnConversation(user, conversationId);
        const [messages, actions, client] = await Promise.all([
          prisma.dispatchMessage.findMany({ where: { conversationId: conv.id }, orderBy: { createdAt: "asc" }, select: { role: true, content: true, createdAt: true } }),
          prisma.dispatchAction.findMany({
            where: { conversationId: conv.id, userId: user.id },
            orderBy: { createdAt: "asc" },
            select: { id: true, kind: true, payload: true, status: true, result: true, createdAt: true },
          }),
          isCompanyChat(conv.clientId)
            ? Promise.resolve({ slug: COMPANY_SLUG, name: COMPANY_LABEL })
            : prisma.workspaceClient.findFirst({ where: { id: conv.clientId, workspaceId: user.workspaceId }, select: { slug: true, name: true } }),
        ]);
        let turn = -1;
        const timeline = chatTimeline(messages, actions).map((item) => {
          if (item.type === "question") turn += 1;
          return item.type === "action" ? item : { ...item, turn };
        });
        return textResult({ id: conv.id, title: conv.title, client, timeline }, `${conv.title ?? "Chat"}: ${turn + 1} question${turn === 0 ? "" : "s"}.`);
      },
    },
    {
      name: "delete_dispatch_conversation",
      description: "Delete one of your own Dispatch chats. It can't be undone.",
      inputSchema: obj({ conversationId: idProp("The chat's id.") }, ["conversationId"]),
      handler: async (user, args) => {
        const { conversationId } = z.object({ conversationId: z.string().min(1).max(40) }).strict().parse(args);
        await deleteOwnConversation(user, conversationId);
        return textResult({ id: conversationId, deleted: true }, "Deleted the chat.");
      },
    },
    {
      name: "rate_dispatch_answer",
      description:
        "Rate one of Dispatch's answers in your own chat, up or down, with a note. A second rating replaces the " +
        `first. ${SHARE_NOTICE}`,
      inputSchema: obj(
        {
          conversationId: idProp("The chat's id."),
          turn: { type: "integer", minimum: 0, description: "Which question in the chat, from 0 (get_dispatch_conversation shows it)." },
          rating: { type: "string", enum: ["up", "down"] },
          comment: { type: "string", description: "What was right or wrong." },
        },
        ["conversationId", "turn", "rating"],
      ),
      handler: async (user, args) => {
        const p = z
          .object({
            conversationId: z.string().min(1).max(40),
            turn: z.number().int().min(0).max(1000),
            rating: z.enum(["up", "down"]),
            comment: z.string().max(RATING_COMMENT_MAX).optional(),
          })
          .strict()
          .parse(args);
        await assertAssistantAvailable(user);
        const saved = await rateAnswer(user, p);
        return textResult(saved, `Rated answer ${saved.turn} ${saved.rating === "up" ? "up" : "down"}.`);
      },
    },
    {
      name: "list_dispatch_memories",
      description: "What Dispatch remembers about you, from your chats. Only you see these.",
      inputSchema: obj({}),
      handler: async (user) => {
        await assertAssistantAvailable(user);
        const rows = await listMemories(user);
        return textResult(rows, `${rows.length} thing${rows.length === 1 ? "" : "s"} remembered.`);
      },
    },
    {
      name: "remember_for_dispatch",
      description: "Tell Dispatch something to remember about you for later chats (how you like answers, what you work on).",
      inputSchema: obj({ text: { type: "string", description: "One short fact, up to 300 characters." } }, ["text"]),
      handler: async (user, args) => {
        const { text } = z.object({ text: z.string().trim().min(1).max(300) }).strict().parse(args);
        await assertAssistantAvailable(user);
        const out = await addMemory(user, text);
        if (!out.saved) throw new Error(out.reason ?? "That wasn't saved.");
        return textResult(out, "Dispatch will remember that.");
      },
    },
    {
      name: "forget_dispatch_memory",
      description: "Make Dispatch forget one thing it remembers about you (ids from list_dispatch_memories).",
      inputSchema: obj({ id: idProp("The memory's id.") }, ["id"]),
      handler: async (user, args) => {
        const { id } = z.object({ id: z.string().min(1).max(40) }).strict().parse(args);
        await assertAssistantAvailable(user);
        if (!(await deleteMemory(user, id))) throw new Error("That memory doesn't exist.");
        return textResult({ id, deleted: true }, "Forgotten.");
      },
    },
    {
      name: "get_dispatch_brief",
      description:
        "The brief Dispatch opens on for a client (or, for Admins, client \"company\" for the whole company): what's in progress, " +
        "what's late, what shipped this week, and suggested questions.",
      inputSchema: obj({ client: idProp('Client slug, id or name, or "company".'), taskId: idProp("A task to focus the brief on.") }, ["client"]),
      handler: async (user, args) => {
        const p = z.object({ client: z.string().min(1), taskId: z.string().min(1).max(40).optional() }).strict().parse(args);
        await assertAssistantAvailable(user);
        const client = isCompanyChat(await clientIdFor(user, p.client))
          ? { slug: COMPANY_SLUG, name: COMPANY_LABEL }
          : await resolveClient(user, p.client);
        const brief = await getDispatchBrief(user, { clientSlug: client.slug, taskId: p.taskId ?? null });
        return textResult(brief, `Dispatch's brief for ${client.name}.`);
      },
    },
    {
      name: "draft_task_with_dispatch",
      description:
        "Have Dispatch draft a task's description or acceptance criteria from what Foundry knows about it (its " +
        "client, card, parent and related work), as Draft with Dispatch does on a task. Returns the draft; it is " +
        "not saved to the task. Use update_task to keep it.",
      inputSchema: obj(
        {
          taskId: idProp("The task's id."),
          field: { type: "string", enum: [...DRAFT_FIELDS] },
          hint: { type: "string", description: "What to build on or emphasise." },
        },
        ["taskId", "field"],
      ),
      handler: async (user, args) => {
        const p = z
          .object({ taskId: z.string().min(1).max(40), field: z.enum(DRAFT_FIELDS as unknown as ["description", "acceptanceCriteria"]), hint: z.string().max(2000).optional() })
          .strict()
          .parse(args);
        const out = await draftTaskField(user, { field: p.field, taskId: p.taskId, hint: p.hint ?? null });
        return textResult(out, "Dispatch's draft (not saved).");
      },
    },

    // ── Super Admins: Dispatch → Settings ──────────────────────────────────────────────────
    {
      name: "get_dispatch_settings",
      description:
        "Dispatch → Settings: whether the assistant is switched on for everyone, the AI budget and what's spent, " +
        "whether Figma and Anthropic billing are connected (never the keys), and the last week in Slack. Super Admins only.",
      inputSchema: obj({}),
      handler: async (user) => {
        assertSuperAdmin(user);
        return textResult(await dispatchSettingsView(user.workspaceId), "Dispatch settings.");
      },
    },
    {
      name: "update_dispatch_settings",
      description:
        "Change Dispatch → Settings: switch the assistant on or off for everyone (app panel and Slack), the AI " +
        "budget in US dollars, the date a one-off budget counts from (null for each calendar month), whether " +
        "all of Foundry's AI stops for this business once spend reaches the budget (budgetHardStop), and the " +
        "knowledge sources switched off (get_dispatch_knowledge lists them). Keys are connected in Settings, never " +
        "here. Super Admins only; audited.",
      inputSchema: obj({
        assistantEnabled: { type: "boolean" },
        budgetUsd: { type: "number", minimum: 1, maximum: 100000 },
        budgetSince: { type: ["string", "null"], description: "YYYY-MM-DD, or null for each calendar month." },
        budgetHardStop: {
          type: "boolean",
          description:
            "Stop all of Foundry's AI for this business (Dispatch, Pulse, Study, Scribe, Docs, Press and the rest) once spend reaches the budget, until it is raised or the next period starts.",
        },
        disabledSources: { type: "array", items: { type: "string" }, description: "Knowledge source ids to switch off; the full list." },
      }),
      handler: async (user, args) => {
        const p = z
          .object({
            assistantEnabled: z.boolean().optional(),
            budgetUsd: z.number().min(1).max(100_000).optional(),
            budgetSince: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
            budgetHardStop: z.boolean().optional(),
            disabledSources: z.array(z.string().max(40)).max(20).optional(),
          })
          .strict()
          .parse(args);
        assertSuperAdmin(user);
        const ws = await prisma.workspace.findUnique({ where: { id: user.workspaceId }, select: { dispatchConfig: true } });
        const stored = ws?.dispatchConfig && typeof ws.dispatchConfig === "object" ? (ws.dispatchConfig as Record<string, unknown>) : {};
        const next: Record<string, unknown> = { ...stored };
        const after: Record<string, unknown> = {};
        if (p.assistantEnabled !== undefined) next.assistantEnabled = after.assistantEnabled = p.assistantEnabled;
        if (p.budgetUsd !== undefined) next.budgetUsd = after.budgetUsd = p.budgetUsd;
        if (p.budgetSince !== undefined) next.budgetSince = after.budgetSince = p.budgetSince;
        if (p.budgetHardStop !== undefined) next.budgetHardStop = after.budgetHardStop = p.budgetHardStop;
        if (p.disabledSources !== undefined) {
          const { disabledSources } = await import("@/lib/dispatch/sources");
          next.disabledSources = after.disabledSources = disabledSources(p.disabledSources);
        }
        if (!Object.keys(after).length) throw new Error("Nothing to change: pass assistantEnabled, budgetUsd, budgetSince, budgetHardStop or disabledSources.");
        await prisma.workspace.update({ where: { id: user.workspaceId }, data: { dispatchConfig: next as Prisma.InputJsonValue } });
        await audit(user, "settings.dispatch.updated", "dispatch", { after });
        (await import("@/server/ai-budget-gate")).clearAiBudgetCache(user.workspaceId); // §376
        return textResult(await dispatchSettingsView(user.workspaceId), "Saved Dispatch's settings.");
      },
    },
    {
      name: "get_dispatch_knowledge",
      description: "Dispatch's knowledge base: each source (Foundry, Drive, Slack, Gmail, the library…), whether it is connected, switched on and fresh. Super Admins only.",
      inputSchema: obj({}),
      handler: async (user) => {
        assertSuperAdmin(user);
        return textResult(await knowledgeStatus(user.workspaceId), "Dispatch's knowledge base.");
      },
    },

    // ── Super Admins: the library ──────────────────────────────────────────────────────────
    {
      name: "list_dispatch_library",
      description: "The files and links in Dispatch's library: who may read each, the client it is tied to, its weight (pin, normal, lower, exclude), group and status. Super Admins only.",
      inputSchema: obj({}),
      handler: async (user) => {
        assertSuperAdmin(user);
        const lib = await listLibrary(user.workspaceId);
        return textResult(lib, "Dispatch's library.");
      },
    },
    {
      name: "get_dispatch_library_file",
      description: "One library file or link, with the opening of the text Dispatch reads from it. Super Admins only.",
      inputSchema: obj({ id: idProp("The file's id.") }, ["id"]),
      handler: async (user, args) => {
        const { id } = z.object({ id: z.string().min(1).max(40) }).strict().parse(args);
        assertSuperAdmin(user);
        const [file, preview] = await Promise.all([getLibraryRow(user.workspaceId, id), libraryPreview(user.workspaceId, id)]);
        if (!file || !preview) throw new Error("That file isn't in the library.");
        return textResult({ file, preview }, file.title);
      },
    },
    {
      name: "add_dispatch_library_link",
      description:
        "Add a link to Dispatch's library as a source of truth: Dispatch reads the page and re-checks it. Who may " +
        "read it (admins or everyone), the client it is about, and a group. Super Admins only; audited.",
      inputSchema: obj(
        {
          url: { type: "string" },
          title: { type: "string" },
          audience: { type: "string", enum: ["admins", "everyone"], description: "Defaults to admins." },
          client: idProp("Client slug, id or name it is about."),
          group: { type: "string" },
        },
        ["url"],
      ),
      handler: async (user, args) => {
        const p = z
          .object({
            url: z.string().trim().min(4).max(2000),
            title: z.string().trim().max(200).optional(),
            audience: z.enum(["admins", "everyone"]).default("admins"),
            client: z.string().min(1).optional(),
            group: z.string().max(60).optional(),
          })
          .strict()
          .parse(args);
        assertSuperAdmin(user);
        const clientId = p.client ? (await resolveClient(user, p.client)).id : null;
        const out = await addLinkToLibrary({ workspaceId: user.workspaceId, userId: user.id, url: p.url, title: p.title, audience: p.audience, clientId, group: p.group ?? null });
        if (out.kind === "refused") throw new Error(out.reason);
        await audit(user, "dispatch.library_link", out.file.id, {
          after: { title: out.file.title, sourceUrl: out.file.sourceUrl, audience: out.file.audience, clientId: out.file.client?.id ?? null, status: out.file.status, again: out.again },
        });
        return textResult(out.file, out.again ? `${out.file.title} was already in the library; it's been read again.` : `Added ${out.file.title} to the library.`);
      },
    },
    {
      name: "update_dispatch_library_file",
      description:
        "Change a library file or link: its title, who may read it, the client it is tied to (null for none), its " +
        "weight (pin = read first, lower, exclude = never read) or its group. Super Admins only; audited.",
      inputSchema: obj(
        {
          id: idProp("The file's id."),
          title: { type: "string" },
          audience: { type: "string", enum: ["admins", "everyone"] },
          client: { type: ["string", "null"], description: "Client slug, id or name; null for none." },
          priority: { type: "string", enum: ["pin", "normal", "lower", "exclude"] },
          group: { type: ["string", "null"] },
        },
        ["id"],
      ),
      handler: async (user, args) => {
        const p = z
          .object({
            id: z.string().min(1).max(40),
            title: z.string().trim().min(1).max(200).optional(),
            audience: z.enum(["admins", "everyone"]).optional(),
            client: z.string().min(1).nullable().optional(),
            priority: z.enum(["pin", "normal", "lower", "exclude"]).optional(),
            group: z.string().max(60).nullable().optional(),
          })
          .strict()
          .parse(args);
        assertSuperAdmin(user);
        const before = await getLibraryRow(user.workspaceId, p.id);
        if (!before) throw new Error("That file isn't in the library.");
        const clientId = p.client === undefined ? undefined : p.client === null ? null : (await resolveClient(user, p.client)).id;
        const file = await updateLibraryFile(user.workspaceId, p.id, {
          title: p.title,
          audience: p.audience,
          ...(clientId !== undefined ? { clientId } : {}),
          priority: p.priority,
          ...(p.group !== undefined ? { group: p.group } : {}),
        });
        if (!file) throw new Error("That file isn't in the library.");
        await audit(user, "dispatch.library_change", p.id, {
          before: { title: before.title, audience: before.audience, clientId: before.client?.id ?? null, priority: before.priority, group: before.group },
          after: { title: file.title, audience: file.audience, clientId: file.client?.id ?? null, priority: file.priority, group: file.group },
        });
        return textResult(file, `Saved ${file.title}.`);
      },
    },
    {
      name: "refresh_dispatch_library_file",
      description: "Have Dispatch read a library file again, or re-fetch a link now rather than waiting for its next check. Super Admins only.",
      inputSchema: obj({ id: idProp("The file's id.") }, ["id"]),
      handler: async (user, args) => {
        const { id } = z.object({ id: z.string().min(1).max(40) }).strict().parse(args);
        assertSuperAdmin(user);
        const row = await getLibraryRow(user.workspaceId, id);
        if (!row) throw new Error("That file isn't in the library.");
        if (row.sourceUrl) {
          const outcome = await refreshLink(user.workspaceId, id, { force: true });
          if (outcome === "failed") throw new Error(`${row.title} couldn't be fetched.`);
          return textResult({ id, outcome }, outcome === "changed" ? `${row.title} had changed; Dispatch has the new version.` : `${row.title} is unchanged.`);
        }
        const file = await rereadLibraryFile(user.workspaceId, id);
        return textResult(file, `Read ${row.title} again.`);
      },
    },
    {
      name: "delete_dispatch_library_files",
      description: "Remove files or links from Dispatch's library, so it no longer reads them. Super Admins only; audited.",
      inputSchema: obj({ ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 200 } }, ["ids"]),
      handler: async (user, args) => {
        const { ids } = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(200) }).strict().parse(args);
        assertSuperAdmin(user);
        const deleted = await deleteLibraryFiles(user.workspaceId, ids);
        await audit(user, "dispatch.library_delete", ids.join(",").slice(0, 400), { after: { deleted } });
        return textResult({ deleted }, `Removed ${deleted} from the library.`);
      },
    },

    // ── Super Admins: reviews ──────────────────────────────────────────────────────────────
    {
      name: "list_dispatch_reviews",
      description:
        "Rated and flagged Dispatch answers to review, as Tune Dispatch shows them: `review` (to look at), " +
        "`no_answer`, `low_confidence`, `down`, `up` or `resolved`. Super Admins only.",
      inputSchema: obj({ filter: { type: "string", enum: ["review", "no_answer", "low_confidence", "down", "up", "resolved"], description: "Defaults to review." } }),
      handler: async (user, args) => {
        const { filter } = z
          .object({ filter: z.enum(["review", "no_answer", "low_confidence", "down", "up", "resolved"]).default("review") })
          .strict()
          .parse(args);
        assertSuperAdmin(user);
        const rows = await listRatings(user.workspaceId, filter);
        return textResult(rows, `Dispatch reviews (${filter}).`);
      },
    },
    {
      name: "get_dispatch_review",
      description: "One rated answer in full: the question, the answer, the sources it read, the rating and note, and any cause recorded. Super Admins only.",
      inputSchema: obj({ id: idProp("The rating's id.") }, ["id"]),
      handler: async (user, args) => {
        const { id } = z.object({ id: z.string().min(1).max(40) }).strict().parse(args);
        assertSuperAdmin(user);
        const rating = await getRating(user.workspaceId, id);
        if (!rating) throw new Error("That rating doesn't exist.");
        return textResult(rating, "A rated answer.");
      },
    },
    {
      name: "review_dispatch_answer",
      description:
        `Record why an answer went wrong (${ROOT_CAUSES.join(", ")}), a note, and resolve or reopen it. Fix the ` +
        "cause with the tuning or library tools. Super Admins only; audited.",
      inputSchema: obj(
        {
          id: idProp("The rating's id."),
          cause: { type: ["string", "null"], enum: [...ROOT_CAUSES, null] },
          note: { type: ["string", "null"] },
          status: { type: "string", enum: ["open", "resolved"] },
        },
        ["id"],
      ),
      handler: async (user, args) => {
        const p = z
          .object({
            id: z.string().min(1).max(40),
            cause: z.enum(ROOT_CAUSES as [RootCause, ...RootCause[]]).nullable().optional(),
            note: z.string().max(RATING_COMMENT_MAX).nullable().optional(),
            status: z.enum(["open", "resolved"]).optional(),
          })
          .strict()
          .parse(args);
        assertSuperAdmin(user);
        const before = await getRating(user.workspaceId, p.id);
        if (!before) throw new Error("That rating doesn't exist.");
        const rating = await reviewRating(user, p.id, { cause: p.cause, note: p.note, status: p.status });
        if (!rating) throw new Error("That rating doesn't exist.");
        await audit(user, "dispatch.rating_review", p.id, { before: { status: before.status, cause: before.cause }, after: { status: rating.status, cause: rating.cause } });
        return textResult(rating, `Saved the review (${rating.status}).`);
      },
    },

    // ── Super Admins: Tune Dispatch ────────────────────────────────────────────────────────
    {
      name: "get_dispatch_tuning",
      description:
        "Tune Dispatch: the draft and live vocabulary, answer rules and approved answers, what the draft changes, " +
        "the published versions, the test questions, and how often each approved answer was used. Super Admins only.",
      inputSchema: obj({}),
      handler: async (user) => {
        assertSuperAdmin(user);
        const state = await tuningState(user.workspaceId);
        return textResult(state, `Tuning: ${state.changes.total} unpublished change${state.changes.total === 1 ? "" : "s"}.`);
      },
    },
    {
      name: "set_dispatch_vocabulary",
      description:
        "Add or change words this business uses, and what they mean here (with other names people use), so " +
        `Dispatch reads questions right. A term already there (same spelling, any case) is replaced. ${PUBLISH_HINT} Super Admins only.`,
      inputSchema: obj(
        {
          terms: {
            type: "array",
            minItems: 1,
            items: obj({ term: { type: "string" }, meaning: { type: "string" }, aliases: { type: "array", items: { type: "string" } } }, ["term", "meaning"]),
          },
        },
        ["terms"],
      ),
      handler: async (user, args) => {
        const { terms } = z
          .object({ terms: z.array(z.object({ term: z.string().trim().min(1).max(80), meaning: z.string().trim().min(1).max(400), aliases: z.array(z.string()).max(10).optional() }).strict()).min(1).max(200) })
          .strict()
          .parse(args);
        assertSuperAdmin(user);
        const out = await editDraft(user.workspaceId, (d) => {
          for (const t of terms) {
            const i = d.vocabulary.findIndex((v) => v.term.toLowerCase() === t.term.toLowerCase());
            const entry = { id: i >= 0 ? d.vocabulary[i]!.id : newId(), term: t.term, meaning: t.meaning, aliases: t.aliases ?? (i >= 0 ? d.vocabulary[i]!.aliases : []) };
            if (i >= 0) d.vocabulary[i] = entry;
            else d.vocabulary.push(entry);
          }
          return d;
        });
        return textResult(out, `Saved ${terms.length} term${terms.length === 1 ? "" : "s"} to the draft. ${PUBLISH_HINT}`);
      },
    },
    {
      name: "remove_dispatch_vocabulary",
      description: `Remove terms from Dispatch's vocabulary, by term or id. ${PUBLISH_HINT} Super Admins only.`,
      inputSchema: obj({ terms: { type: "array", items: { type: "string" }, minItems: 1 } }, ["terms"]),
      handler: async (user, args) => {
        const { terms } = z.object({ terms: z.array(z.string().min(1)).min(1).max(200) }).strict().parse(args);
        assertSuperAdmin(user);
        const gone = new Set(terms.map((t) => t.toLowerCase()));
        const out = await editDraft(user.workspaceId, (d) => ({ ...d, vocabulary: d.vocabulary.filter((v) => !gone.has(v.term.toLowerCase()) && !gone.has(v.id.toLowerCase())) }));
        return textResult(out, `Removed from the draft. ${PUBLISH_HINT}`);
      },
    },
    {
      name: "set_dispatch_answer_rules",
      description:
        "Dispatch's answer rules: cite where each fact comes from, never guess, flag what's older than staleDays, " +
        "lead with the answer briefly, British spelling, and your own rules (`custom`, the full list, replaces " +
        `what's there). Only what you pass changes. ${PUBLISH_HINT} Super Admins only.`,
      inputSchema: obj({
        cite: { type: "boolean" },
        noGuess: { type: "boolean" },
        flagOld: { type: "boolean" },
        staleDays: { type: "integer", minimum: 7, maximum: 730 },
        concise: { type: "boolean" },
        british: { type: "boolean" },
        custom: { type: "array", items: { type: "string" } },
      }),
      handler: async (user, args) => {
        const p = z
          .object({
            cite: z.boolean().optional(),
            noGuess: z.boolean().optional(),
            flagOld: z.boolean().optional(),
            staleDays: z.number().int().min(7).max(730).optional(),
            concise: z.boolean().optional(),
            british: z.boolean().optional(),
            custom: z.array(z.string().trim().min(1).max(300)).optional(),
          })
          .strict()
          .parse(args);
        assertSuperAdmin(user);
        const out = await editDraft(user.workspaceId, (d) => ({ ...d, rules: { ...d.rules, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) } }));
        return textResult(out, `Saved the answer rules to the draft. ${PUBLISH_HINT}`);
      },
    },
    {
      name: "set_dispatch_approved_answer",
      description:
        "Add an approved answer (a question and the answer Dispatch should give, for every client or one), or " +
        `change one by id. ${PUBLISH_HINT} Super Admins only.`,
      inputSchema: obj(
        {
          id: idProp("An existing approved answer to change; leave out to add one."),
          question: { type: "string" },
          answer: { type: "string" },
          client: { type: ["string", "null"], description: "Client slug, id or name; null for every client." },
        },
        ["question", "answer"],
      ),
      handler: async (user, args) => {
        const p = z
          .object({
            id: z.string().min(1).max(40).optional(),
            question: z.string().trim().min(1).max(300),
            answer: z.string().trim().min(1).max(4000),
            client: z.string().min(1).nullable().optional(),
          })
          .strict()
          .parse(args);
        assertSuperAdmin(user);
        const clientId = p.client ? (await resolveClient(user, p.client)).id : null;
        const id = p.id ?? newId();
        const out = await editDraft(user.workspaceId, (d) => {
          const i = p.id ? d.approved.findIndex((a) => a.id === p.id) : -1;
          if (p.id && i < 0) throw new Error("That approved answer isn't in the draft.");
          const entry = { id, question: p.question, answer: p.answer, clientId };
          if (i >= 0) d.approved[i] = entry;
          else d.approved.push(entry);
          return d;
        });
        return textResult({ id, ...out }, `Saved the approved answer to the draft. ${PUBLISH_HINT}`);
      },
    },
    {
      name: "remove_dispatch_approved_answer",
      description: `Remove an approved answer by id. ${PUBLISH_HINT} Super Admins only.`,
      inputSchema: obj({ id: idProp("The approved answer's id.") }, ["id"]),
      handler: async (user, args) => {
        const { id } = z.object({ id: z.string().min(1).max(40) }).strict().parse(args);
        assertSuperAdmin(user);
        const out = await editDraft(user.workspaceId, (d) => {
          if (!d.approved.some((a) => a.id === id)) throw new Error("That approved answer isn't in the draft.");
          return { ...d, approved: d.approved.filter((a) => a.id !== id) };
        });
        return textResult(out, `Removed from the draft. ${PUBLISH_HINT}`);
      },
    },
    {
      name: "publish_dispatch_tuning",
      description: "Publish the tuning draft, so Dispatch uses it in the app and in Slack, with a note on what changed. Run the tests first (run_dispatch_test on draft). Super Admins only; audited.",
      inputSchema: obj({ note: { type: "string", description: "What this version changes." } }),
      handler: async (user, args) => {
        const { note } = z.object({ note: z.string().max(300).optional() }).strict().parse(args);
        assertSuperAdmin(user);
        const { version } = await publishDraft(user, note ?? null);
        await audit(user, "dispatch.tuning_publish", `v${version}`, { after: { version, note: note ?? null } });
        return textResult({ version }, `Published version ${version}. Dispatch uses it from its next answer.`);
      },
    },
    {
      name: "discard_dispatch_tuning",
      description: "Throw the tuning draft away, back to what's live. Super Admins only; audited.",
      inputSchema: obj({}),
      handler: async (user) => {
        assertSuperAdmin(user);
        await discardDraft(user.workspaceId);
        await audit(user, "dispatch.tuning_discard", "draft");
        return textResult({ discarded: true }, "The draft is back to what's live.");
      },
    },
    {
      name: "restore_dispatch_tuning",
      description: "Put an earlier published version back into the draft (get_dispatch_tuning lists them), to publish again. Super Admins only; audited.",
      inputSchema: obj({ version: { type: "integer", minimum: 1 } }, ["version"]),
      handler: async (user, args) => {
        const { version } = z.object({ version: z.number().int().min(1) }).strict().parse(args);
        assertSuperAdmin(user);
        const restored = await restoreVersion(user.workspaceId, version);
        if (!restored) throw new Error("That version doesn't exist.");
        await audit(user, "dispatch.tuning_restore", `v${version}`);
        return textResult(restored, `Version ${version} is in the draft. ${PUBLISH_HINT}`);
      },
    },

    // ── Super Admins: test questions ───────────────────────────────────────────────────────
    {
      name: "list_dispatch_tests",
      description: "Dispatch's test questions: each question, what its answer must and must not include, and its last result on the draft and live. Super Admins only.",
      inputSchema: obj({}),
      handler: async (user) => {
        assertSuperAdmin(user);
        const tests = await listTests(user.workspaceId);
        return textResult(tests, `${tests.length} test question${tests.length === 1 ? "" : "s"}.`);
      },
    },
    {
      name: "create_dispatch_test",
      description: "Add a test question: what's asked, for which client, and phrases the answer must and must not include. Super Admins only.",
      inputSchema: obj(
        {
          question: { type: "string" },
          client: idProp("Client slug, id or name to ask about."),
          mustInclude: { type: "array", items: { type: "string" } },
          mustNotInclude: { type: "array", items: { type: "string" } },
        },
        ["question"],
      ),
      handler: async (user, args) => {
        const p = z.object({ question: z.string(), client: z.string().min(1).optional(), mustInclude: z.array(z.string()).optional(), mustNotInclude: z.array(z.string()).optional() }).strict().parse(args);
        assertSuperAdmin(user);
        const clientId = p.client ? (await resolveClient(user, p.client)).id : null;
        const test = await createTest(user, testSchema.parse({ question: p.question, clientId, mustInclude: p.mustInclude, mustNotInclude: p.mustNotInclude }));
        return textResult(test, "Added the test question.");
      },
    },
    {
      name: "update_dispatch_test",
      description: "Change a test question. Only what you pass changes. Super Admins only.",
      inputSchema: obj(
        {
          id: idProp("The test's id."),
          question: { type: "string" },
          client: { type: ["string", "null"] },
          mustInclude: { type: "array", items: { type: "string" } },
          mustNotInclude: { type: "array", items: { type: "string" } },
        },
        ["id"],
      ),
      handler: async (user, args) => {
        const p = z
          .object({ id: z.string().min(1).max(40), question: z.string().optional(), client: z.string().min(1).nullable().optional(), mustInclude: z.array(z.string()).optional(), mustNotInclude: z.array(z.string()).optional() })
          .strict()
          .parse(args);
        assertSuperAdmin(user);
        const clientId = p.client === undefined ? undefined : p.client === null ? null : (await resolveClient(user, p.client)).id;
        const patch = testSchema.partial().parse({
          ...(p.question !== undefined ? { question: p.question } : {}),
          ...(clientId !== undefined ? { clientId } : {}),
          ...(p.mustInclude !== undefined ? { mustInclude: p.mustInclude } : {}),
          ...(p.mustNotInclude !== undefined ? { mustNotInclude: p.mustNotInclude } : {}),
        });
        const test = await updateTest(user.workspaceId, p.id, patch);
        if (!test) throw new Error("That test question doesn't exist.");
        return textResult(test, "Saved the test question.");
      },
    },
    {
      name: "delete_dispatch_test",
      description: "Delete a test question. Super Admins only.",
      inputSchema: obj({ id: idProp("The test's id.") }, ["id"]),
      handler: async (user, args) => {
        const { id } = z.object({ id: z.string().min(1).max(40) }).strict().parse(args);
        assertSuperAdmin(user);
        if (!(await deleteTest(user.workspaceId, id))) throw new Error("That test question doesn't exist.");
        return textResult({ id, deleted: true }, "Deleted the test question.");
      },
    },
    {
      name: "run_dispatch_test",
      description: "Ask Dispatch a test question against the draft tuning or what's live, and check its answer. Returns pass or fail and the answer. Super Admins only.",
      inputSchema: obj({ id: idProp("The test's id."), on: { type: "string", enum: ["draft", "live"], description: "Defaults to draft." } }, ["id"]),
      handler: async (user, args) => {
        const p = z.object({ id: z.string().min(1).max(40), on: z.enum(["draft", "live"]).default("draft") }).strict().parse(args);
        assertSuperAdmin(user);
        await assertAssistantAvailable(user);
        const test = await runTest(user, p.id, p.on);
        if (!test) throw new Error("That test question doesn't exist.");
        return textResult(test, `Ran the test on the ${p.on} tuning.`);
      },
    },
  ];
}
