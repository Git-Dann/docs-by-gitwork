/**
 * What to do about the libraries with known flaws, in the order worth doing it. Pure.
 *
 * Shared by the check and the libraries table, so the two can never say different things. A
 * library known to be for development only comes last: it is not on the live product. One nobody
 * could place is treated as if it is.
 */
import { compareVersions } from "@/lib/code-portfolio";
import type { VulnerablePackage } from "@/types/code-health";

export const isDevOnly = (p: Pick<VulnerablePackage, "dev">) => p.dev === true;

/** The lowest version that clears every warning which has a fix, and how many that is. */
export function fixVersion(p: Pick<VulnerablePackage, "version" | "advisories">): { to: string | null; clears: number; unfixed: number } {
  const fixes = p.advisories.map((a) => a.fixedIn).filter((f): f is string => Boolean(f) && compareVersions(f!, p.version) > 0).sort(compareVersions);
  return { to: fixes.at(-1) ?? null, clears: fixes.length, unfixed: p.advisories.length - fixes.length };
}

const warnings = (n: number) => `${n} ${n === 1 ? "warning" : "warnings"}`;

/** "Upgrade next to 15.5.28, clears 5 warnings". */
export function libraryAction(p: Pick<VulnerablePackage, "name" | "version" | "advisories" | "direct" | "via">): string {
  if (p.advisories.some((a) => a.malicious)) return `Remove ${p.name} ${p.version}: it was published to do harm`;
  const { to, clears, unfixed } = fixVersion(p);
  const left = unfixed > 0 ? `; ${unfixed} ${unfixed === 1 ? "has" : "have"} no fix yet` : "";
  const parent = p.direct === true ? undefined : p.via?.[0];
  if (!to) return parent ? `No fixed version yet. ${parent} brings it in, so see whether you can do without it` : "No fixed version yet. Look for a replacement";
  return parent
    ? `Update ${parent}, which brings it in, until ${p.name} is ${to} or later: clears ${warnings(clears)}${left}`
    : `Upgrade ${p.name} to ${to}, clears ${warnings(clears)}${left}`;
}

/** Where the library runs and who chose it, in a few words. Empty when nothing is known. */
export function libraryPlace(p: Pick<VulnerablePackage, "name" | "dev" | "direct" | "via" | "imported">): string {
  const parts: string[] = [];
  if (p.dev === true) parts.push("development only");
  else if (p.dev === false) parts.push("in production");
  const via = p.via ?? [];
  if (p.direct === true) parts.push("chosen by the project");
  else if (via.length > 0) parts.push(`brought in by ${via[0]}${via.length > 1 ? ` and ${via.length - 1} more` : ""}`);
  else if (p.direct === false) parts.push("brought in by another library");
  if (p.imported === false) parts.push(p.direct === true || via.length === 0 ? "not imported by your code" : `${via[0]} is not imported by your code`);
  return parts.join(" · ");
}

/** The highest chance, 0 to 1, that attackers use one of its flaws in the next 30 days. */
export function attackChance(p: Pick<VulnerablePackage, "advisories">): number | null {
  const known = p.advisories.map((a) => a.epss).filter((e): e is number => typeof e === "number");
  return known.length > 0 ? Math.max(...known) : null;
}

export const percent = (n: number) => (n < 0.01 ? "under 1%" : n >= 0.99 ? "over 99%" : `${Math.round(n * 100)}%`);

/** One line per thing to do, the most useful first: grouped by the library the project controls. */
export function libraryActions(vulnerable: readonly VulnerablePackage[]): { text: string; clears: number; dev: boolean }[] {
  const byParent = new Map<string, { names: Set<string>; clears: number; dev: boolean }>();
  const out: { text: string; clears: number; dev: boolean }[] = [];
  const order: (string | number)[] = [];
  for (const p of vulnerable) {
    const parent = p.direct === true ? undefined : p.via?.[0];
    const { to, clears } = fixVersion(p);
    if (!parent || !to || p.advisories.some((a) => a.malicious)) {
      order.push(out.length);
      out.push({ text: libraryAction(p), clears, dev: isDevOnly(p) });
      continue;
    }
    const row = byParent.get(parent) ?? { names: new Set<string>(), clears: 0, dev: true };
    if (!byParent.has(parent)) order.push(parent);
    row.names.add(p.name);
    row.clears += clears;
    row.dev &&= isDevOnly(p);
    byParent.set(parent, row);
  }
  return order.map((o) => {
    if (typeof o === "number") return out[o];
    const r = byParent.get(o)!;
    const names = [...r.names];
    return { text: `Update ${o}, which brings in ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}: clears up to ${warnings(r.clears)}`, clears: r.clears, dev: r.dev };
  });
}
