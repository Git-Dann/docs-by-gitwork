/**
 * A business-suite document's .docx (§337): the house Press template with the right cover (or
 * none), and the template's body written in.
 */

import { suiteTemplate } from "@/lib/press-suite";
import { buildGitworkPressTemplate, pressBodyOptions } from "@/server/documents/press-template";
import { setPressBody } from "@/server/documents/press-body";
import type { SuiteContext } from "@/server/documents/press-suite/context";
import { SUITE_BUILDERS, type SuiteDraft } from "@/server/documents/press-suite/templates";

export class UnknownSuiteTemplate extends Error {}

export function draftSuiteDocument(templateId: string, ctx: SuiteContext): SuiteDraft {
  const build = SUITE_BUILDERS[templateId];
  if (!build || !suiteTemplate(templateId)) throw new UnknownSuiteTemplate(`No business-suite template "${templateId}".`);
  return build(ctx);
}

export async function buildSuiteDocument(
  templateId: string,
  ctx: SuiteContext,
  draft: SuiteDraft = draftSuiteDocument(templateId, ctx),
): Promise<Uint8Array> {
  const template = suiteTemplate(templateId)!;
  const noCover = template.cover === "none";
  const shell = await buildGitworkPressTemplate({
    title: draft.title,
    clientName: ctx.client?.name || undefined,
    documentNumber: ctx.documentNumber,
    // A business's chosen cover style replaces the template's own (§423); "none" stays none.
    cover: template.cover === "none" ? "simple" : (ctx.theme?.coverStyle ?? template.cover),
    noCover,
    accentClause: draft.accentClause,
    standfirst: draft.standfirst,
    preparedBy: ctx.author.name || undefined,
    identity: ctx.identity,
    theme: ctx.theme ?? null,
    date: ctx.date,
  });
  return setPressBody(new Uint8Array(shell), draft.body, pressBodyOptions(ctx.identity, ctx.theme ?? null));
}
