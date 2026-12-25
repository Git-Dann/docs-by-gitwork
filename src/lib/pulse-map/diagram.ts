/**
 * The product drawn from its map, as Mermaid text: GitHub, Notion and most editors draw it, so the
 * handover needs no picture and no library. Names come from a stranger's repository, so each one is
 * reduced to letters, numbers and a few safe marks before it goes in.
 */
import type { MapModel, ProductMap } from "@/types/pulse-map";

const MAX_MODELS = 20;
const id = (s: string) => s.replace(/\W+/g, "_").slice(0, 60) || "x";
const label = (s: string) => s.replace(/[^\p{L}\p{N} .,'/&()+-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "unnamed";

/** The models everything else hangs off, and how they join. Null when nothing is linked. */
export function dataDiagram(models: readonly MapModel[]): string | null {
  const shown = models.slice(0, MAX_MODELS);
  const names = new Set(shown.map((m) => m.name));
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const m of shown) {
    for (const l of m.links) {
      const pair = [id(m.name), id(l)].sort().join(" ");
      if (!names.has(l) || l === m.name || seen.has(pair)) continue;
      seen.add(pair);
      lines.push(`  ${id(m.name)} }o--o{ ${id(l)} : ""`);
    }
  }
  return lines.length ? ["erDiagram", ...lines].join("\n") : null;
}

/** What talks to what: the visitor, the app, its data, the services it uses and what runs on a timer. */
export function systemDiagram(map: ProductMap): string {
  const app = `app["${label(map.repo.split("/")[1] ?? "The product")}"]`;
  const lines = ["flowchart LR", `  people(["People"]) --> ${app}`];
  if (map.modelCount) lines.push(`  app --> data[("${map.modelCount} ${map.modelCount === 1 ? "table" : "tables"}")]`);
  if (map.jobs.length) lines.push(`  timer(["${map.jobs.length} scheduled ${map.jobs.length === 1 ? "job" : "jobs"}"]) --> app`);
  map.services.slice(0, 16).forEach((s, i) => lines.push(`  app --> s${i}["${label(s.name)}<br/>${label(s.what)}"]`));
  if (map.services.length > 16) lines.push(`  app --> more["${map.services.length - 16} more"]`);
  return lines.join("\n");
}
