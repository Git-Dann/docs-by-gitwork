/**
 * MCP tools for the planning parts of a client's wiki: Estimates (§58), Charts (the `insights`
 * section, §48), Metrics (§65/§68/§74) and the older Timeline's milestones.
 *
 * Every read and write goes through the server functions the wiki's own routes call, so a change
 * made by Claude is the change a person would have made in the editor. Things are addressed by id
 * or by exact title/name on THAT client; another client's id is "not found", never a write.
 *
 * Who may do what mirrors the app:
 * - Reads are for the Gitwork team on a client they can see. The internal wiki (assertClientReader)
 *   already hands these sections to anyone who can read the client, so a read here shows nothing new.
 * - Estimate, chart and metrics writes need 'Manage clients', like their routes: they change what
 *   the client reads.
 * - Milestones follow /api/milestones: anyone on the team who can see the client (assertClientInScope
 *   inside the server functions).
 * - Timeline rows (feature blocks) are the task-category tools in handler.ts, so they are not
 *   repeated here; get_timeline points at them.
 *
 * Metrics carry no money gate of their own: the revenue figures are the client's OWN product
 * numbers, shown to the client in their wiki, not Gitwork's financials. Hidden metrics come back
 * flagged `hidden` (the internal view the wiki shows the team); the client never sees them. The
 * metrics API token is never returned and cannot be set here — only whether one is on file.
 */

import { z } from "zod";
import {
  ForbiddenError,
  assertCan,
  canManageClients,
  type EffectiveUser,
} from "@/server/auth/effective-user";
import { isExternalRole } from "@/types/auth";
import type { ToolCallResult, ToolDef } from "@/server/mcp/tool-kit";
import {
  createWikiEstimate,
  deleteWikiEstimate,
  loadWikiEstimates,
  updateWikiEstimate,
} from "@/server/wiki-estimates";
import {
  createInsightBoard,
  deleteInsightBoard,
  loadWikiInsights,
  updateInsightBoard,
  type WikiInsightBoardRecord,
} from "@/server/wiki-insights";
import {
  MetricsConfigError,
  listWikiMetricEndpoints,
  loadWikiMetrics,
  refreshWikiMetrics,
  setWikiMetricsConfig,
  type MetricsConfigPatch,
} from "@/server/wiki-metrics";
import { createMilestone, deleteMilestone, listMilestones, updateMilestone } from "@/server/milestones";
import { listFeatureBlocks } from "@/server/feature-blocks";
import {
  boardSchema,
  estimateSchema,
  milestoneInputSchema,
  milestoneUpdateSchema,
  type EstimateInput,
} from "@/server/validators";
import {
  ESTIMATE_LIMITS,
  buildEstimateReadout,
  formatDate,
  formatPlanDuration,
  teamLabel,
  toIsoDate,
  type EstimatePlan,
} from "@/lib/wiki-estimates";
import { FEATURED_MAX } from "@/lib/wiki-metrics";
import type { Estimate } from "@/types/wiki-estimates";

export interface PlanningToolDeps {
  resolveClient: (user: EffectiveUser, input: string) => Promise<{ id: string; slug: string; name: string }>;
  textResult: (payload: unknown, summary?: string) => ToolCallResult;
}

// ─── Gates ──────────────────────────────────────────────────────────────────────

function assertTeam(user: EffectiveUser): void {
  if (isExternalRole(user.role)) throw new ForbiddenError("Only the Gitwork team can use the wiki's planning tools.");
}

/** Estimates, charts and metrics settings: the routes need 'Manage clients'. */
function assertManager(user: EffectiveUser, label: string): void {
  assertTeam(user);
  assertCan(user, canManageClients, label);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One of a list, by id or exact (case-insensitive) title. Two with that title is an error, never a guess. */
function pick<T extends { id: string }>(
  items: T[],
  ref: string,
  titleOf: (item: T) => string,
  what: string,
  clientName: string,
  listTool: string,
): T {
  const want = ref.trim();
  const byId = items.find((i) => i.id === want);
  if (byId) return byId;
  const named = items.filter((i) => titleOf(i).trim().toLowerCase() === want.toLowerCase());
  if (named.length === 1) return named[0];
  if (named.length > 1) {
    throw new Error(`${clientName} has ${named.length} ${what}s called "${ref}". Pass the id from ${listTool}.`);
  }
  const titles = items.map(titleOf);
  throw new Error(
    `No ${what} "${ref}" on ${clientName}. ` +
      (titles.length ? `Its ${what}s: ${titles.join(", ")}.` : `It has no ${what}s yet.`),
  );
}

// ─── Estimates ──────────────────────────────────────────────────────────────────

function planOut(p: EstimatePlan, withPhases: boolean) {
  return {
    team: p.devs,
    workingDays: p.workingDays,
    duration: formatPlanDuration(p),
    start: toIsoDate(p.start),
    finish: toIsoDate(p.end),
    finishWithContingency: toIsoDate(p.upperEnd),
    noFasterThan: p.noFasterThan,
    ...(withPhases
      ? {
          phases: p.phases.map((ph) => ({
            name: ph.name,
            devsUsed: ph.devsUsed,
            workingDays: ph.workingDays,
            start: toIsoDate(ph.start),
            end: toIsoDate(ph.end),
          })),
        }
      : {}),
  };
}

/** The figures the page derives at render — the same engine, so Claude states what the client reads. */
function readoutOf(e: Estimate, withPhases: boolean, today = new Date()) {
  const r = buildEstimateReadout(e, today);
  return {
    start: toIsoDate(r.start),
    startAgreed: r.startAgreed,
    totalEffortDays: r.totalEffortDays,
    recommendedTeam: r.recommended?.devs ?? null,
    plans: r.plans.map((p) => planOut(p, withPhases)),
  };
}

function estimateLine(e: Estimate, today = new Date()): string {
  const r = buildEstimateReadout(e, today);
  const rec = r.recommended;
  if (!rec) return `${e.title}: nothing to plan yet.`;
  return (
    `${e.title}: ${formatPlanDuration(rec)} with ${teamLabel(rec.devs)}, finishing ${formatDate(rec.end)}` +
    (rec.upperEnd.getTime() !== rec.end.getTime() ? ` (${formatDate(rec.upperEnd)} with contingency)` : "") +
    (r.startAgreed ? "" : `, if we start ${formatDate(r.start)}`) +
    "."
  );
}

const phaseInput = z.object({
  id: z.string().optional(),
  name: z.string(),
  effortDays: z.number(),
  maxDevs: z.number().nullable().optional(),
});

const estimateFields = {
  title: z.string().optional(),
  summary: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
  teamSizes: z.array(z.number()).optional(),
  recommendedTeam: z.number().nullable().optional(),
  coordination: z.enum(["LOW", "TYPICAL", "HIGH"]).optional(),
  contingencyPct: z.number().optional(),
  phases: z.array(phaseInput).optional(),
};

const clientOnly = z.object({ client: z.string().min(1) });
const estimateRef = z.object({ client: z.string().min(1), estimate: z.string().min(1) });
const createEstimateInput = z.object({ client: z.string().min(1), ...estimateFields, title: z.string() });
const updateEstimateInput = estimateRef.extend(estimateFields);

/** A phase's id is only a row key inside one estimate. Keep the caller's, or mint one. */
function phasesFor(phases: z.infer<typeof phaseInput>[]) {
  return phases.map((p, i) => ({
    id: p.id?.trim() || `phase-${i + 1}`,
    name: p.name,
    effortDays: p.effortDays,
    maxDevs: p.maxDevs ?? null,
  }));
}

const estimateProps = {
  title: { type: "string", description: "Up to 120 characters." },
  summary: { type: ["string", "null"], description: "One or two lines under the title (up to 600)." },
  startDate: {
    type: ["string", "null"],
    description: "YYYY-MM-DD, or null when not agreed (the page then plans from next Monday and says so).",
  },
  teamSizes: {
    type: "array",
    items: { type: "integer" },
    description: `Team sizes to compare, 1–${ESTIMATE_LIMITS.maxTeam}, up to ${ESTIMATE_LIMITS.maxTeamSizes}.`,
  },
  recommendedTeam: {
    type: ["integer", "null"],
    description: "The team size the page opens on. Must be one of teamSizes, or it is dropped.",
  },
  coordination: {
    type: "string",
    enum: ["LOW", "TYPICAL", "HIGH"],
    description: "What each extra developer costs in coordination.",
  },
  contingencyPct: {
    type: "integer",
    description: `Shown as a shaded tail after each finish date, 0–${ESTIMATE_LIMITS.maxContingencyPct}.`,
  },
  phases: {
    type: "array",
    description:
      `The work, in order, up to ${ESTIMATE_LIMITS.maxPhases} phases. Passing phases replaces the whole list. ` +
      "Effort is developer-days (one person, one day); maxDevs caps how many people a phase can use (null = no cap).",
    items: {
      type: "object",
      properties: {
        id: { type: "string", description: "Keep the id from get_estimate when editing; omit for a new phase." },
        name: { type: "string" },
        effortDays: { type: "number" },
        maxDevs: { type: ["integer", "null"] },
      },
      required: ["name", "effortDays"],
      additionalProperties: false,
    },
  },
};

// ─── Charts ─────────────────────────────────────────────────────────────────────

/** The stored board back as a write input, so an update changes only what the caller passed. */
function boardAsInput(b: WikiInsightBoardRecord): Record<string, unknown> {
  const base = { title: b.title, caption: b.caption };
  if (b.kind === "bar" || b.kind === "pie") {
    return {
      ...base,
      type: b.kind === "pie" ? "PIE" : "BAR",
      valueUnit: b.unit,
      points: b.points.map((p) => ({ label: p.label, value: p.value, color: p.color, note: p.note })),
    };
  }
  if (b.kind === "venn") {
    const set = (key: "A" | "B" | "C") => b.sets.find((s) => s.key === key)?.label ?? null;
    return {
      ...base,
      type: "VENN",
      setALabel: set("A"),
      setBLabel: set("B"),
      setCLabel: set("C"),
      items: b.items.map((i) => ({ label: i.label, region: i.region, note: i.note })),
    };
  }
  return {
    ...base,
    type: "NODE",
    // `core` falls back to the title when none was set; keep it unset so a rename still follows.
    coreLabel: b.core === b.title ? null : b.core,
    branches: b.branches.map((br) => ({
      label: br.label,
      color: br.color,
      note: br.note,
      link: br.link,
      leaves: br.leaves.map((l) => ({ label: l.label, note: l.note, link: l.link })),
    })),
  };
}

function chartContent(b: WikiInsightBoardRecord): string {
  if (b.kind === "bar" || b.kind === "pie") return `${b.kind} chart, ${plural(b.points.length, "value")}`;
  if (b.kind === "venn") return `Venn diagram, ${plural(b.sets.length, "set")}, ${plural(b.items.length, "item")}`;
  const leaves = b.branches.reduce((n, br) => n + br.leaves.length, 0);
  return `node diagram, ${plural(b.branches.length, "branch", "branches")}, ${plural(leaves, "leaf", "leaves")}`;
}

const chartRef = z.object({ client: z.string().min(1), chart: z.string().min(1) });
const upsertChartInput = z.object({
  client: z.string().min(1),
  chart: z.string().min(1).optional(),
  type: z.enum(["BAR", "PIE", "VENN", "NODE"]).optional(),
  title: z.string().optional(),
  caption: z.string().nullable().optional(),
  valueUnit: z.string().nullable().optional(),
  setALabel: z.string().nullable().optional(),
  setBLabel: z.string().nullable().optional(),
  setCLabel: z.string().nullable().optional(),
  coreLabel: z.string().nullable().optional(),
  points: z.array(z.record(z.string(), z.unknown())).optional(),
  items: z.array(z.record(z.string(), z.unknown())).optional(),
  branches: z.array(z.record(z.string(), z.unknown())).optional(),
});

const COLOR_KEYS = ["blue", "violet", "emerald", "amber", "rose", "slate"];

// ─── Metrics ────────────────────────────────────────────────────────────────────

const metricsSettingsInput = z.object({
  client: z.string().min(1),
  enabled: z.boolean().optional(),
  hiddenKeys: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
  featuredKeys: z.array(z.string().trim().min(1).max(200)).max(FEATURED_MAX).optional(),
  apiEndpoint: z
    .object({ serverUrl: z.string().trim().min(1).max(500), path: z.string().trim().min(1).max(500) })
    .nullable()
    .optional(),
});

// ─── Milestones ─────────────────────────────────────────────────────────────────

const upsertMilestoneInput = z.object({
  client: z.string().min(1),
  milestone: z.string().min(1).optional(),
  name: z.string().optional(),
  date: z.string().optional(),
  description: z.string().optional(),
  color: z.string().optional(),
});
const milestoneRef = z.object({ client: z.string().min(1), milestone: z.string().min(1) });

const clientProp = { type: "string", description: "Client slug, name, or cuid (see list_clients)." };

export function buildPlanningTools({ resolveClient, textResult }: PlanningToolDeps): ToolDef[] {
  return [
    // ── Estimates ──
    {
      name: "list_estimates",
      description:
        "List a client's Estimates: how long each piece of work takes with 1, 2, 3… developers. Each comes with " +
        "the figures the wiki shows — duration, finish date and the contingency tail per team size — worked out " +
        "from the stored effort, so they always add up. Says whether the section is on (shown to the client).",
      inputSchema: {
        type: "object",
        properties: { client: clientProp },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const p = clientOnly.parse(args);
        const client = await resolveClient(user, p.client);
        const section = await loadWikiEstimates(client.id);
        const lines = [
          `${client.name} — ${plural(section.estimates.length, "estimate")}` +
            (section.enabled ? "." : ". The Estimates section is off, so the client can't see them."),
          ...section.estimates.map((e) => `- ${estimateLine(e)}`),
        ];
        return textResult(
          {
            enabled: section.enabled,
            estimates: section.estimates.map((e) => ({
              id: e.id,
              title: e.title,
              summary: e.summary,
              startDate: e.startDate,
              teamSizes: e.teamSizes,
              recommendedTeam: e.recommendedTeam,
              coordination: e.coordination,
              contingencyPct: e.contingencyPct,
              phaseCount: e.phases.length,
              readout: readoutOf(e, false),
              updatedAt: e.updatedAt,
            })),
          },
          lines.join("\n"),
        );
      },
    },
    {
      name: "get_estimate",
      description:
        "One of a client's estimates in full: its phases (effort in developer-days, the most people each can " +
        "use), assumptions, and the plan for every team size compared, phase by phase with dates. Name it by " +
        "id or exact title.",
      inputSchema: {
        type: "object",
        properties: {
          client: clientProp,
          estimate: { type: "string", description: "The estimate's id or exact title (see list_estimates)." },
        },
        required: ["client", "estimate"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const p = estimateRef.parse(args);
        const client = await resolveClient(user, p.client);
        const section = await loadWikiEstimates(client.id);
        const e = pick(section.estimates, p.estimate, (x) => x.title, "estimate", client.name, "list_estimates");
        return textResult({ ...e, readout: readoutOf(e, true) }, estimateLine(e));
      },
    },
    {
      name: "create_estimate",
      description:
        "Add an estimate to a client's wiki: the phases of the work with their effort in developer-days, and " +
        "the team sizes to compare. The wiki works out every duration and finish date from those. Defaults: " +
        "teams of 1–4 (opening on 2), typical coordination, 20% contingency. Doesn't turn the Estimates section " +
        "on — use enable_wiki_section when it's ready for the client. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: { client: clientProp, ...estimateProps },
        required: ["client", "title", "phases"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertManager(user, "add an estimate");
        const p = createEstimateInput.parse(args);
        const client = await resolveClient(user, p.client);
        const input: EstimateInput = estimateSchema.parse({
          title: p.title,
          summary: p.summary ?? null,
          startDate: p.startDate ?? null,
          teamSizes: p.teamSizes ?? [1, 2, 3, 4],
          recommendedTeam: p.recommendedTeam === undefined ? 2 : p.recommendedTeam,
          coordination: p.coordination ?? "TYPICAL",
          contingencyPct: p.contingencyPct ?? 20,
          phases: phasesFor(p.phases ?? []),
        });
        const before = new Set((await loadWikiEstimates(client.id)).estimates.map((e) => e.id));
        const section = await createWikiEstimate(client.id, input);
        const created = section.estimates.find((e) => !before.has(e.id)) ?? section.estimates.at(-1);
        if (!created) throw new Error(`The estimate wasn't saved on ${client.name}.`);
        return textResult(
          { ...created, readout: readoutOf(created, false), sectionEnabled: section.enabled },
          `Added to ${client.name}. ${estimateLine(created)}` +
            (section.enabled ? "" : " The Estimates section is off, so the client can't see it yet."),
        );
      },
    },
    {
      name: "update_estimate",
      description:
        "Change one of a client's estimates: title, summary, start date, team sizes, recommended team, " +
        "coordination, contingency or phases. Only what you pass changes; passing `phases` replaces the whole " +
        "list (keep each phase's id from get_estimate). Name it by id or exact title. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: clientProp,
          estimate: { type: "string", description: "The estimate's id or exact title." },
          ...estimateProps,
        },
        required: ["client", "estimate"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertManager(user, "edit an estimate");
        const p = updateEstimateInput.parse(args);
        const client = await resolveClient(user, p.client);
        const section = await loadWikiEstimates(client.id);
        const current = pick(section.estimates, p.estimate, (x) => x.title, "estimate", client.name, "list_estimates");
        const changes = [p.title, p.summary, p.startDate, p.teamSizes, p.recommendedTeam, p.coordination, p.contingencyPct, p.phases];
        if (changes.every((c) => c === undefined)) throw new Error("Nothing to change. Pass at least one field to update.");
        // The route replaces the estimate AND its phase list, so the merge happens here.
        const input: EstimateInput = estimateSchema.parse({
          title: p.title ?? current.title,
          summary: p.summary !== undefined ? p.summary : current.summary,
          startDate: p.startDate !== undefined ? p.startDate : current.startDate,
          teamSizes: p.teamSizes ?? current.teamSizes,
          recommendedTeam: p.recommendedTeam !== undefined ? p.recommendedTeam : current.recommendedTeam,
          coordination: p.coordination ?? current.coordination,
          contingencyPct: p.contingencyPct ?? current.contingencyPct,
          phases: p.phases ? phasesFor(p.phases) : current.phases,
        });
        const next = await updateWikiEstimate(client.id, current.id, input);
        const updated = next.estimates.find((e) => e.id === current.id);
        if (!updated) throw new Error(`No estimate "${p.estimate}" on ${client.name}.`);
        return textResult({ ...updated, readout: readoutOf(updated, false) }, `Updated on ${client.name}. ${estimateLine(updated)}`);
      },
    },
    {
      name: "delete_estimate",
      description:
        "Remove one of a client's estimates. Cannot be undone. Name it by id or exact title. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: clientProp,
          estimate: { type: "string", description: "The estimate's id or exact title." },
        },
        required: ["client", "estimate"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertManager(user, "delete an estimate");
        const p = estimateRef.parse(args);
        const client = await resolveClient(user, p.client);
        const section = await loadWikiEstimates(client.id);
        const found = pick(section.estimates, p.estimate, (x) => x.title, "estimate", client.name, "list_estimates");
        const next = await deleteWikiEstimate(client.id, found.id);
        return textResult(
          { deleted: true, id: found.id, remaining: next.estimates.length },
          `Removed "${found.title}" from ${client.name}. ${plural(next.estimates.length, "estimate")} left.`,
        );
      },
    },

    // ── Charts ──
    {
      name: "list_charts",
      description:
        "List the charts and diagrams on a client's wiki (the Charts section): bar and pie charts, Venn " +
        "diagrams and node diagrams, in page order, with what each holds. Says whether the section is on.",
      inputSchema: {
        type: "object",
        properties: { client: clientProp },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const p = clientOnly.parse(args);
        const client = await resolveClient(user, p.client);
        const section = await loadWikiInsights(client.id);
        const lines = [
          `${client.name} — ${plural(section.boards.length, "chart")}` +
            (section.enabled ? "." : ". The Charts section is off, so the client can't see them."),
          ...section.boards.map((b) => `- ${b.title}: ${chartContent(b)}.`),
        ];
        return textResult(
          {
            enabled: section.enabled,
            charts: section.boards.map((b) => ({
              id: b.id,
              kind: b.kind,
              title: b.title,
              caption: b.caption,
              holds: chartContent(b),
              updatedAt: b.updatedAt,
            })),
          },
          lines.join("\n"),
        );
      },
    },
    {
      name: "get_chart",
      description:
        "One chart or diagram from a client's wiki in full: its values (bar/pie), sets and items (Venn), or " +
        "core, branches and leaves (node). Name it by id or exact title.",
      inputSchema: {
        type: "object",
        properties: {
          client: clientProp,
          chart: { type: "string", description: "The chart's id or exact title (see list_charts)." },
        },
        required: ["client", "chart"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const p = chartRef.parse(args);
        const client = await resolveClient(user, p.client);
        const section = await loadWikiInsights(client.id);
        const board = pick(section.boards, p.chart, (b) => b.title, "chart", client.name, "list_charts");
        return textResult(board, `${board.title} (${client.name}): ${chartContent(board)}.`);
      },
    },
    {
      name: "upsert_chart",
      description:
        "Create a chart or diagram on a client's wiki, or change one (pass `chart`, its id or exact title). " +
        "Types: BAR and PIE take `points` ({label, value, color?, note?}; a pie value can't be negative); VENN " +
        "takes setALabel, setBLabel, optional setCLabel and `items` ({label, region: A, B, AB — or C, AC, BC, " +
        "ABC with a third set}); NODE takes coreLabel and `branches` ({label, color?, note?, link?, leaves: " +
        "[{label, note?, link?}]}, up to 10). Colours: blue, violet, emerald, amber, rose, slate. When " +
        "changing a chart only what you pass changes, but a list you pass replaces the whole list. Doesn't " +
        "turn the Charts section on (enable_wiki_section, section 'insights'). Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: clientProp,
          chart: { type: "string", description: "To change a chart: its id or exact title. Omit to create one." },
          type: { type: "string", enum: ["BAR", "PIE", "VENN", "NODE"], description: "Required to create." },
          title: { type: "string", description: "Required to create. Up to 120 characters." },
          caption: { type: ["string", "null"], description: "A line under the chart (up to 1000)." },
          valueUnit: { type: ["string", "null"], description: "BAR/PIE: the unit after each value, e.g. '%' or 'k' (up to 12)." },
          setALabel: { type: ["string", "null"], description: "VENN: the first set." },
          setBLabel: { type: ["string", "null"], description: "VENN: the second set." },
          setCLabel: { type: ["string", "null"], description: "VENN: a third set, or null for two." },
          coreLabel: { type: ["string", "null"], description: "NODE: the centre. Defaults to the title." },
          points: {
            type: "array",
            description: "BAR/PIE values, in order (up to 40).",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                value: { type: "number" },
                color: { type: ["string", "null"], enum: [...COLOR_KEYS, null] },
                note: { type: ["string", "null"] },
              },
              required: ["label", "value"],
              additionalProperties: false,
            },
          },
          items: {
            type: "array",
            description: "VENN items (up to 120).",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                region: { type: "string", enum: ["A", "B", "C", "AB", "AC", "BC", "ABC"] },
                note: { type: ["string", "null"] },
              },
              required: ["label", "region"],
              additionalProperties: false,
            },
          },
          branches: {
            type: "array",
            description: "NODE branches (up to 10), each with its leaves.",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                color: { type: ["string", "null"], enum: [...COLOR_KEYS, null] },
                note: { type: ["string", "null"] },
                link: { type: ["string", "null"], description: "http(s) only; anything else is dropped." },
                leaves: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      label: { type: "string" },
                      note: { type: ["string", "null"] },
                      link: { type: ["string", "null"] },
                    },
                    required: ["label"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["label"],
              additionalProperties: false,
            },
          },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertManager(user, "edit charts");
        const p = upsertChartInput.parse(args);
        const client = await resolveClient(user, p.client);
        const ref = p.chart;
        const passed = Object.fromEntries(
          Object.entries(p).filter(([k, v]) => k !== "client" && k !== "chart" && v !== undefined),
        );

        if (!ref) {
          if (!p.type || !p.title) throw new Error("A new chart needs a type and a title.");
          const created = await createInsightBoard(client.id, boardSchema.parse(passed));
          return textResult(created, `Added "${created.title}" to ${client.name}: ${chartContent(created)} (id: ${created.id}).`);
        }

        const section = await loadWikiInsights(client.id);
        const current = pick(section.boards, ref, (b) => b.title, "chart", client.name, "list_charts");
        if (Object.keys(passed).length === 0) throw new Error("Nothing to change. Pass at least one field to update.");
        // The route replaces the board's meta AND its content; merging over the stored board
        // keeps whatever the caller left out.
        const input = boardSchema.parse({ ...boardAsInput(current), ...passed });
        const updated = await updateInsightBoard(client.id, current.id, input);
        if (!updated) throw new Error(`No chart "${ref}" on ${client.name}.`);
        return textResult(updated, `Updated "${updated.title}" on ${client.name}: ${chartContent(updated)}.`);
      },
    },
    {
      name: "delete_chart",
      description:
        "Remove a chart or diagram from a client's wiki. Cannot be undone. Name it by id or exact title. " +
        "Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: clientProp,
          chart: { type: "string", description: "The chart's id or exact title." },
        },
        required: ["client", "chart"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertManager(user, "delete charts");
        const p = chartRef.parse(args);
        const client = await resolveClient(user, p.client);
        const section = await loadWikiInsights(client.id);
        const found = pick(section.boards, p.chart, (b) => b.title, "chart", client.name, "list_charts");
        const ok = await deleteInsightBoard(client.id, found.id);
        if (!ok) throw new Error(`No chart "${p.chart}" on ${client.name}.`);
        return textResult({ deleted: true, id: found.id }, `Removed "${found.title}" from ${client.name}.`);
      },
    },

    // ── Metrics ──
    {
      name: "get_metrics",
      description:
        "A client's Metrics section: their own product numbers (users, sessions, subscriptions, revenue…) as " +
        "the wiki shows them, from stored snapshots — each with last month's figure to compare, a 6-month " +
        "history, and whether it's hidden from the client or featured on their dashboard. Also the source " +
        "(Care analytics or an endpoint from their API Docs), when it was read, and whether it's due a " +
        "refresh. With 'Manage clients', also the endpoints that can be picked as a source.",
      inputSchema: {
        type: "object",
        properties: { client: clientProp },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const p = clientOnly.parse(args);
        const client = await resolveClient(user, p.client);
        const m = await loadWikiMetrics(client.id);
        const endpoints = canManageClients(user) ? await listWikiMetricEndpoints(client.id) : undefined;
        const hidden = m.metrics.filter((x) => x.hidden).length;
        const summary = !m.enabled
          ? `${client.name}'s Metrics section is off.`
          : !m.source
            ? `${client.name}'s Metrics section is on but not connected: no Care analytics connector and no API endpoint picked.`
            : `${client.name} — ${plural(m.metrics.length, "figure")} for ${m.period ?? "no month yet"} from ${m.sourceLabel}` +
              (m.capturedAt ? `, read ${m.capturedAt.slice(0, 10)}` : "") +
              (hidden ? `; ${hidden} hidden from the client` : "") +
              (m.monthToDate ? `; ${m.monthToDate.period} so far, read ${m.monthToDate.capturedAt.slice(0, 10)}` : "") +
              (m.needsRefresh ? ". Due a refresh (refresh_metrics)." : ".");
        return textResult(
          {
            enabled: m.enabled,
            source: m.source,
            sourceLabel: m.sourceLabel,
            mode: m.mode,
            period: m.period,
            previousPeriod: m.previousPeriod,
            capturedAt: m.capturedAt,
            needsRefresh: m.needsRefresh,
            metrics: m.metrics,
            historyPeriods: m.historyPeriods,
            monthToDate: m.monthToDate,
            apiEndpoint: m.apiEndpoint,
            hasApiToken: m.hasApiToken,
            ...(endpoints ? { endpoints } : {}),
          },
          summary,
        );
      },
    },
    {
      name: "update_metrics_settings",
      description:
        "Change a client's Metrics section: turn it on or off, choose which metrics are hidden from the client " +
        "(hiddenKeys) and which (up to 3) are featured on their dashboard (featuredKeys) — each list replaces " +
        "the current one, so get_metrics first — or pick the API Docs endpoint to read when there's no Care " +
        "connector (apiEndpoint, one of get_metrics' endpoints; null clears it). A token for that endpoint is " +
        "set in the wiki, not here. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: {
          client: clientProp,
          enabled: { type: "boolean", description: "Show or hide the section." },
          hiddenKeys: {
            type: "array",
            items: { type: "string" },
            description: "Metric keys the client must not see. Replaces the list; [] shows them all.",
          },
          featuredKeys: {
            type: "array",
            items: { type: "string" },
            description: `Metric keys for the dashboard card, at most ${FEATURED_MAX}. Replaces the list.`,
          },
          apiEndpoint: {
            type: ["object", "null"],
            properties: { serverUrl: { type: "string" }, path: { type: "string" } },
            required: ["serverUrl", "path"],
            additionalProperties: false,
            description: "A GET endpoint from the client's API Docs page, or null to clear it.",
          },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertManager(user, "manage the metrics section");
        const p = metricsSettingsInput.parse(args);
        const client = await resolveClient(user, p.client);
        const patch: MetricsConfigPatch = {
          ...(p.enabled !== undefined ? { enabled: p.enabled } : {}),
          ...(p.hiddenKeys !== undefined ? { hiddenKeys: p.hiddenKeys } : {}),
          ...(p.featuredKeys !== undefined ? { featuredKeys: p.featuredKeys } : {}),
          ...(p.apiEndpoint !== undefined ? { apiEndpoint: p.apiEndpoint } : {}),
        };
        if (Object.keys(patch).length === 0) throw new Error("Nothing to change. Pass at least one setting.");
        try {
          await setWikiMetricsConfig(client.id, patch);
        } catch (err) {
          if (err instanceof MetricsConfigError) throw new Error(err.message);
          throw err;
        }
        const m = await loadWikiMetrics(client.id);
        const changed = [
          p.enabled !== undefined ? (p.enabled ? "turned on" : "turned off") : "",
          p.hiddenKeys !== undefined ? `${plural(p.hiddenKeys.length, "metric")} hidden from the client` : "",
          p.featuredKeys !== undefined ? `${p.featuredKeys.length} featured` : "",
          p.apiEndpoint !== undefined ? (p.apiEndpoint ? `reading GET ${p.apiEndpoint.path}` : "endpoint cleared") : "",
        ].filter(Boolean);
        return textResult(
          {
            enabled: m.enabled,
            source: m.source,
            sourceLabel: m.sourceLabel,
            apiEndpoint: m.apiEndpoint,
            hasApiToken: m.hasApiToken,
            hidden: m.metrics.filter((x) => x.hidden).map((x) => x.key),
            featured: m.metrics.filter((x) => x.featured).map((x) => x.key),
          },
          `${client.name}'s Metrics: ${changed.join(", ")}.`,
        );
      },
    },
    {
      name: "refresh_metrics",
      description:
        "Read a client's metrics from their source now (as the section's Refresh button does) and store them: " +
        "any missing or stale month, plus the running month. Calls the client's own API, one month at a time. " +
        "Says which months were read and which failed, and why. Requires 'Manage clients'.",
      inputSchema: {
        type: "object",
        properties: { client: clientProp },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertManager(user, "refresh the metrics section");
        const p = clientOnly.parse(args);
        const client = await resolveClient(user, p.client);
        const result = await refreshWikiMetrics(client.id, new Date(), { force: true });
        const summary = !result.source
          ? `${client.name}'s Metrics aren't connected, so there was nothing to read.`
          : [
              result.fetched.length ? `Read ${result.fetched.join(", ")} for ${client.name}.` : `Nothing new read for ${client.name}.`,
              ...result.failed.map((f) => `${f.period} failed: ${f.error}`),
            ].join(" ");
        return textResult(result, summary);
      },
    },

    // ── Timeline ──
    {
      name: "get_timeline",
      description:
        "A client's Timeline as stored: its rows (task categories, with dates, colour, task count and " +
        "progress; a row needs both dates to draw as a bar) and its milestones (single-date markers). Rows " +
        "are edited with create_task_category / update_task_category / delete_task_category, milestones with " +
        "upsert_milestone / delete_milestone, and releases with the release tools.",
      inputSchema: {
        type: "object",
        properties: { client: clientProp },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const p = clientOnly.parse(args);
        const client = await resolveClient(user, p.client);
        const [rows, milestones] = await Promise.all([listFeatureBlocks(user, client.id), listMilestones(user, client.id)]);
        const dated = rows.filter((r) => r.startDate && r.endDate).length;
        const next = milestones.find((m) => new Date(m.date).getTime() >= Date.now());
        return textResult(
          { rows, milestones },
          `${client.name} — ${plural(rows.length, "row")} (${dated} with dates), ${plural(milestones.length, "milestone")}` +
            (next ? `; next: ${next.name} on ${next.date.slice(0, 10)}.` : "."),
        );
      },
    },
    {
      name: "upsert_milestone",
      description:
        "Add a milestone (a single-date marker on a client's Timeline), or change one (pass `milestone`, its " +
        "id or exact name). A new one needs a name and a date. Only what you pass changes; '' clears the " +
        "description or colour.",
      inputSchema: {
        type: "object",
        properties: {
          client: clientProp,
          milestone: { type: "string", description: "To change one: its id or exact name (see get_timeline). Omit to add." },
          name: { type: "string", description: "Up to 160 characters." },
          date: { type: "string", description: "YYYY-MM-DD." },
          description: { type: "string", description: "Up to 2000 characters; '' clears it." },
          color: { type: "string", description: "Colour key from the Timeline's palette; '' clears it." },
        },
        required: ["client"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const p = upsertMilestoneInput.parse(args);
        const client = await resolveClient(user, p.client);
        if (!p.milestone) {
          if (!p.name?.trim() || !p.date) throw new Error("A new milestone needs a name and a date.");
          const input = milestoneInputSchema.parse({
            clientId: client.id,
            name: p.name.trim(),
            date: p.date,
            ...(p.description ? { description: p.description } : {}),
            ...(p.color ? { color: p.color } : {}),
          });
          const created = await createMilestone(user, input);
          return textResult(created, `Added milestone "${created.name}" on ${created.date.slice(0, 10)} to ${client.name}.`);
        }
        const all = await listMilestones(user, client.id);
        const found = pick(all, p.milestone, (m) => m.name, "milestone", client.name, "get_timeline");
        const patch = milestoneUpdateSchema.parse({
          ...(p.name !== undefined ? { name: p.name.trim() } : {}),
          ...(p.date !== undefined ? { date: p.date } : {}),
          ...(p.description !== undefined ? { description: p.description || null } : {}),
          ...(p.color !== undefined ? { color: p.color || null } : {}),
        });
        if (Object.keys(patch).length === 0) throw new Error("Nothing to change. Pass at least one field to update.");
        const updated = await updateMilestone(user, found.id, patch);
        return textResult(updated, `Updated milestone "${updated.name}" (${updated.date.slice(0, 10)}) on ${client.name}.`);
      },
    },
    {
      name: "delete_milestone",
      description: "Remove a milestone from a client's Timeline. Cannot be undone. Name it by id or exact name.",
      inputSchema: {
        type: "object",
        properties: {
          client: clientProp,
          milestone: { type: "string", description: "The milestone's id or exact name." },
        },
        required: ["client", "milestone"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        assertTeam(user);
        const p = milestoneRef.parse(args);
        const client = await resolveClient(user, p.client);
        const all = await listMilestones(user, client.id);
        const found = pick(all, p.milestone, (m) => m.name, "milestone", client.name, "get_timeline");
        await deleteMilestone(user, found.id);
        return textResult({ deleted: true, id: found.id }, `Removed milestone "${found.name}" from ${client.name}.`);
      },
    },
  ];
}
