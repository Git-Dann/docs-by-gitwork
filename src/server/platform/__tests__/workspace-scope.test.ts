/**
 * Export and delete a business (§369) work from a list of tables derived from the schema. These
 * tests keep that list honest as the schema grows: a new model is either reached from a business
 * or explained, and a new column that looks like a secret is either left out of exports or
 * explained.
 */
import { SCHEMA_MODELS } from "@/generated/schema-models";
import { describe, expect, it } from "vitest";
import {
  EXPORT_SKIPPED_MODELS,
  LOOKS_SECRET,
  LOOSE_PARENTS,
  NOT_BUSINESS_DATA,
  NOT_SECRET_FIELDS,
  SECRET_FIELDS,
  buildPlans,
  deleteOrder,
  isSecretField,
  unexplainedModels,
} from "@/server/platform/workspace-scope";

const models = SCHEMA_MODELS;
const byName = new Map(models.map((m) => [m.name, m]));
const plans = buildPlans();
const planOf = new Map(plans.map((p) => [p.model, p]));

describe("which tables belong to a business", () => {
  it("every model is reached from a business or explained in NOT_BUSINESS_DATA", () => {
    // A failure names the model: reach it (a workspaceId, a relation to a business's row, or a
    // LOOSE_PARENTS entry) or say in NOT_BUSINESS_DATA why it belongs to no business.
    expect(unexplainedModels()).toEqual([]);
  });

  it("nothing explained as global is also reached from a business", () => {
    for (const name of Object.keys(NOT_BUSINESS_DATA)) {
      expect(byName.has(name), `${name} is not a model any more`).toBe(true);
      expect(planOf.has(name), `${name} now belongs to a business: take it out of NOT_BUSINESS_DATA`).toBe(false);
    }
  });

  it("every loose parent names a real column and a business's table", () => {
    for (const [name, loose] of Object.entries(LOOSE_PARENTS)) {
      expect(byName.get(name)?.fields.some((f) => f.name === loose.field), `${name}.${loose.field}`).toBe(true);
      expect(planOf.has(loose.parent), `${name} → ${loose.parent}`).toBe(true);
      expect(planOf.get(name)?.scope).toEqual({ kind: "loose", field: loose.field, parent: loose.parent });
    }
  });

  it("finds rows the way you'd expect for the common shapes", () => {
    expect(planOf.get("Workspace")?.scope).toEqual({ kind: "workspace" });
    expect(planOf.get("Task")?.scope).toEqual({ kind: "direct" });
    expect(planOf.get("TaskComment")?.scope).toEqual({ kind: "parent", relations: [{ field: "task", parent: "Task" }], mode: "required" });
    expect(planOf.get("ClientWikiIntakeComment")?.scope.kind).toBe("parent");
    expect(plans.length).toBeGreaterThan(190);
  });

  it("skips only real tables of a business in an export", () => {
    for (const name of Object.keys(EXPORT_SKIPPED_MODELS)) expect(planOf.has(name), name).toBe(true);
  });
});

describe("secrets never leave in an export", () => {
  it("a column whose name looks secret is left out, or explained in NOT_SECRET_FIELDS", () => {
    const unexplained: string[] = [];
    for (const plan of plans) {
      const m = byName.get(plan.model)!;
      for (const f of m.fields) {
        if (f.kind !== "scalar" || !LOOKS_SECRET.test(f.name)) continue;
        if (!isSecretField(plan.model, f.name) && !NOT_SECRET_FIELDS[`${plan.model}.${f.name}`]) unexplained.push(`${plan.model}.${f.name}`);
      }
    }
    expect(unexplained).toEqual([]);
  });

  it("the lists name real columns", () => {
    for (const key of [...Object.keys(SECRET_FIELDS), ...Object.keys(NOT_SECRET_FIELDS)]) {
      const [model, field] = key.split(".");
      expect(byName.get(model)?.fields.some((f) => f.name === field), key).toBe(true);
    }
  });

  it("leaves out the keys, tokens and encrypted values we know about", () => {
    const ws = planOf.get("Workspace")!;
    for (const f of ["anthropicApiKey", "openaiApiKey", "slackBotTokenEncrypted", "billingDetails", "figmaToken", "emailSmtpPassword"]) {
      expect(ws.exportFields).not.toContain(f);
      expect(ws.secretFields).toContain(f);
    }
    expect(planOf.get("ClientWiki")!.exportFields).not.toContain("shareToken");
    expect(planOf.get("ClientPlatformLogin")!.exportFields).not.toContain("passwordCipher");
    expect(planOf.get("IntegrationConnection")!.exportFields).not.toContain("credentials");
    expect(planOf.get("WorkspaceMember")!.exportFields).toContain("role");
  });

  it("writes stored files as files, not inline", () => {
    expect(planOf.get("Document")!.fileFields).toEqual(["pressDoc"]);
    expect(planOf.get("Expense")!.fileFields).toEqual(["receiptImage", "receiptThumb"]);
    for (const plan of plans) for (const f of plan.fileFields) expect(plan.exportFields).not.toContain(f);
  });
});

describe("delete order", () => {
  const order = deleteOrder(plans).map((p) => p.model);
  const at = new Map(order.map((m, i) => [m, i]));

  it("deletes every table of a business, the workspace last", () => {
    expect(new Set(order)).toEqual(new Set(plans.map((p) => p.model)));
    expect(order.at(-1)).toBe("Workspace");
  });

  it("deletes a row before anything it points at (bar the one SetNull loop)", () => {
    const wrong: string[] = [];
    for (const m of models) {
      if (!at.has(m.name)) continue;
      for (const f of m.fields) {
        if (f.kind !== "object" || !f.relationFromFields?.length || f.type === m.name || !at.has(f.type)) continue;
        if (at.get(m.name)! > at.get(f.type)! && f.relationOnDelete !== "SetNull") wrong.push(`${m.name}.${f.name} → ${f.type}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
