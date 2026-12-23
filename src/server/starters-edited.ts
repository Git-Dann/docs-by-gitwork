import { prisma } from "@/lib/prisma";

/**
 * Built-in starters someone has edited: those with a saved version. The catalogue is written again
 * on every boot, so without this each deploy put the shipped text back over their edit, and brought
 * back anything they had archived (§469).
 */
export async function editedStarterSlugs(slugs: string[]): Promise<Set<string>> {
  const rows = await prisma.starter.findMany({ where: { slug: { in: slugs }, versions: { some: {} } }, select: { slug: true } });
  return new Set(rows.map((r) => r.slug));
}
