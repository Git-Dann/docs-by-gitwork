/**
 * Starter templates for every business (§423).
 *
 * Gitwork's stock templates are rows in Gitwork's own workspace, so another business had none of
 * its own and its new documents were built from the bare code blueprint. This gives each business
 * its own proposal, SOW, SLA, MSA, NDA and change order, made from the same blueprints and written
 * as that business (`rebrandValue`), so they show in its template gallery and it can edit them.
 *
 * - **Never Gitwork.** A Gitwork workspace is refused before anything is read.
 * - **Create only.** A row that exists is left alone, so a business's own edits are never
 *   overwritten and running it twice changes nothing.
 * - **Per-business slugs.** `DocumentTemplate.slug` is globally unique, so each row is
 *   `<workspace slug>-<type>-starter`. A slug already held by another workspace is skipped.
 *
 * Press starters are not here: the Press suite is code (press-suite/templates.ts), already built
 * as the business at creation time, not `DocumentTemplate` rows.
 */

import { DocumentType, Prisma, type PrismaClient } from "@prisma/client";
import { getTemplateBlueprintsForType, TEMPLATE_DESCRIPTION_BY_TYPE } from "@/lib/templates";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import { isGitworkSlug, rebrandValue, workspaceIdentity, type WorkspaceIdentity } from "@/lib/workspace-identity";

export const BUSINESS_STARTER_TYPES = [
  DocumentType.PROPOSAL,
  DocumentType.SOW,
  DocumentType.SLA,
  DocumentType.MSA,
  DocumentType.NDA,
  DocumentType.CO,
] as const;

export type BusinessStarterType = (typeof BUSINESS_STARTER_TYPES)[number];

/** Plain names: the gallery already says which business it is. */
const STARTER_NAME: Record<BusinessStarterType, string> = {
  PROPOSAL: "Proposal",
  SOW: "Statement of work",
  SLA: "Service level agreement",
  MSA: "Master service agreement",
  NDA: "Non-disclosure agreement",
  CO: "Change order",
};

/** Marks a row as one of these starters, so a later version can find its own rows. */
export const BUSINESS_STARTER_MARKER = "businessStarter";
export const BUSINESS_STARTER_VERSION = 1;

export function businessTemplateSlug(workspaceSlug: string, type: BusinessStarterType): string {
  return `${workspaceSlug}-${type.toLowerCase()}-starter`;
}

export interface BusinessTemplateRow {
  slug: string;
  name: string;
  description: string;
  documentType: BusinessStarterType;
  sections: Array<{ key: string; title: string; description: string; sortOrder: number; isVisible: boolean; data: unknown }>;
  metadata: Record<string, unknown>;
  isDefault: true;
}

/** The rows a business should have. Pure; throws for Gitwork, which must never get them. */
export function planBusinessTemplates(identity: WorkspaceIdentity, workspaceSlug: string): BusinessTemplateRow[] {
  if (identity.isGitwork || isGitworkSlug(workspaceSlug)) {
    throw new Error("Gitwork keeps its own templates; business starters are for other businesses.");
  }
  return BUSINESS_STARTER_TYPES.map((type) => {
    const sections = getTemplateBlueprintsForType(type).map((blueprint, index) => ({
      key: blueprint.key,
      title: blueprint.title,
      description: blueprint.description,
      sortOrder: index,
      isVisible: blueprint.visible ?? true,
      data: blueprint.data as unknown,
    }));
    return {
      slug: businessTemplateSlug(workspaceSlug, type),
      name: STARTER_NAME[type],
      description: TEMPLATE_DESCRIPTION_BY_TYPE[type],
      documentType: type,
      sections: rebrandValue(sections, identity),
      metadata: { [BUSINESS_STARTER_MARKER]: BUSINESS_STARTER_VERSION },
      isDefault: true,
    };
  });
}

export interface SeedBusinessTemplatesResult {
  workspaceSlug: string;
  skipped: "gitwork" | "missing" | null;
  created: string[];
  existing: string[];
  /** Slugs another workspace already holds. Left alone. */
  taken: string[];
}

type Db = Pick<PrismaClient, "workspace" | "documentTemplate">;

/**
 * Give one business its starters. Dry run unless `apply`. Safe to call for a business that
 * already has some or all of them, and for Gitwork (a no-op).
 */
export async function seedBusinessTemplates(
  db: Db,
  workspaceId: string,
  { apply }: { apply: boolean },
): Promise<SeedBusinessTemplatesResult> {
  const ws = await db.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, slug: true, name: true, branding: true },
  });
  if (!ws) return { workspaceSlug: workspaceId, skipped: "missing", created: [], existing: [], taken: [] };
  const identity = workspaceIdentity({ slug: ws.slug, name: ws.name, branding: parseWorkspaceBranding(ws.branding) });
  if (identity.isGitwork) return { workspaceSlug: ws.slug, skipped: "gitwork", created: [], existing: [], taken: [] };

  const result: SeedBusinessTemplatesResult = { workspaceSlug: ws.slug, skipped: null, created: [], existing: [], taken: [] };
  for (const row of planBusinessTemplates(identity, ws.slug)) {
    const found = await db.documentTemplate.findUnique({ where: { slug: row.slug }, select: { workspaceId: true } });
    if (found) {
      (found.workspaceId === ws.id ? result.existing : result.taken).push(row.slug);
      continue;
    }
    if (apply) {
      await db.documentTemplate.create({
        data: {
          workspaceId: ws.id,
          slug: row.slug,
          name: row.name,
          description: row.description,
          documentType: row.documentType,
          sections: row.sections as unknown as Prisma.InputJsonValue,
          metadata: row.metadata as Prisma.InputJsonValue,
          isDefault: row.isDefault,
        },
      });
    }
    result.created.push(row.slug);
  }
  return result;
}
