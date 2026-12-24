/**
 * Give every business other than Gitwork its own starter templates (§423): proposal, SOW, SLA,
 * MSA, NDA and change order, written as that business. New businesses get them when they are
 * made; this fills them in for businesses made before.
 *
 *   npx tsx scripts/seed-business-templates.ts                 # dry run, every business
 *   npx tsx scripts/seed-business-templates.ts --apply         # write them
 *   npx tsx scripts/seed-business-templates.ts acme --apply    # one business, by slug
 *
 * Create only: a template a business already has is never changed, and Gitwork is never touched.
 * Required env: DATABASE_URL.
 */

import { createPrismaClient } from "../src/lib/prisma-client";
import { seedBusinessTemplates } from "../src/server/documents/business-templates";
import { isGitworkSlug } from "../src/lib/workspace-identity";

const prisma = createPrismaClient();

async function main() {
  const apply = process.argv.includes("--apply");
  const only = process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? null;
  console.log(apply ? "APPLY: templates will be written.\n" : "Dry run: nothing is written. Re-run with --apply.\n");

  const workspaces = await prisma.workspace.findMany({
    where: only ? { slug: only } : {},
    select: { id: true, slug: true },
    orderBy: { createdAt: "asc" },
  });
  if (only && !workspaces.length) console.log(`No business with the slug "${only}".`);

  for (const ws of workspaces) {
    if (isGitworkSlug(ws.slug)) {
      console.log(`${ws.slug}: Gitwork, left alone`);
      continue;
    }
    const r = await seedBusinessTemplates(prisma, ws.id, { apply });
    const verb = apply ? "created" : "would create";
    console.log(
      `${ws.slug}: ${verb} ${r.created.length}, already had ${r.existing.length}` +
        (r.taken.length ? `, slug taken by another business: ${r.taken.join(", ")}` : ""),
    );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
