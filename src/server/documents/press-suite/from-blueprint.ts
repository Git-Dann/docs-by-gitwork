/**
 * A Blocks contract blueprint → Press markdown (§337).
 *
 * The NDA, the master services agreement and the data processing agreement already exist as Blocks
 * blueprints whose clause WORDING has been drafted and reviewed (`src/lib/templates/`). The suite
 * does not re-draft them: it reads the same blueprints and sets them in Press, so a clause fixed
 * in one place is fixed in both, and Blocks can be retired without losing the text.
 *
 * What maps: numbered `prose` sections (clause-style lines become `N.1`, `N.2`, with two-space
 * indented lines as `(a)`, `(b)`), plain `prose`, `callout`, `parties`, `term`, `checklist` and
 * `signatures`. The cover is dropped (Press draws its own). Anything else is skipped rather than
 * approximated, and `blueprintToMarkdown` says which keys it skipped so a test can hold the line.
 */

import type { SectionBlueprint } from "@/lib/default-template";
import { signatureTable } from "@/server/documents/press-suite/context";

type Data = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const arr = <T = unknown>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

/** Clause-style prose: each unindented line a numbered clause, each indented line a lettered sub-clause. */
function clauses(section: number, content: string): string[] {
  const out: string[] = [];
  let clause = 0;
  let sub = 0;
  for (const raw of content.split("\n")) {
    if (!raw.trim()) continue;
    if (/^ {2}\S/.test(raw)) {
      out.push(`(${LETTERS[sub++] ?? "z"}) ${raw.trim()}`);
    } else {
      clause += 1;
      sub = 0;
      out.push(`${section}.${clause} ${raw.trim()}`);
    }
  }
  return out;
}

/**
 * Plain prose: paragraphs kept. A lone paragraph stays a paragraph; several become N.1, N.2, except
 * a paragraph that is already a sub-clause (`(a) …`) or a bullet, which keeps its own marker under
 * the clause above it.
 */
function prose(section: number, content: string): string[] {
  const paras = content.split(/\n{2,}/).map((p) => p.replace(/\n/g, " ").trim()).filter(Boolean);
  if (paras.length <= 1) return paras;
  let clause = 0;
  return paras.map((p) => (/^([-*] |\([a-z]{1,4}\) )/.test(p) ? p : `${section}.${++clause} ${p}`));
}

export interface ConvertResult {
  markdown: string;
  skipped: string[];
}

export interface ConvertParties {
  /** The business's registered name: a party with this name is "us". */
  ours: string;
  /** The client's registered name: every other party in a blueprint is the client. */
  theirs: string;
}

export function blueprintToMarkdown(
  blueprints: SectionBlueprint[],
  vars: Record<string, string>,
  parties: ConvertParties,
): ConvertResult {
  const fill = (s: string) => s.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k: string) => vars[k.toLowerCase()] || m);
  const out: string[] = [];
  const skipped: string[] = [];
  let n = 0;

  for (const b of blueprints) {
    if (b.visible === false) continue;
    const d = (b.data ?? {}) as unknown as Data;
    switch (b.key) {
      case "cover":
        break;
      case "prose": {
        n += 1;
        out.push(`## ${n}. ${b.title}`);
        const content = fill(str(d.content));
        out.push(...(d.style === "clauses" ? clauses(n, content) : prose(n, content)), "");
        break;
      }
      case "term": {
        n += 1;
        out.push(`## ${n}. ${b.title}`);
        const lines = [
          str(d.effectiveDate) && `This agreement starts on the date it is signed by the last party to sign it.`,
          typeof d.initialTermMonths === "number" && `It runs for an initial term of ${d.initialTermMonths} months.`,
          d.autoRenew
            ? /^successive/i.test(str(d.renewalTerm))
              ? `It then renews for ${str(d.renewalTerm).replace(/^Successive/, "successive")}.`
              : str(d.renewalTerm)
                ? `Renewal: ${str(d.renewalTerm).replace(/^Co-terminus/, "co-terminous")}.`
                : ""
            : "",
          typeof d.noticePeriodDays === "number" && `Either party may end it on ${d.noticePeriodDays} days' written notice.`,
          str(d.terminationForCause),
          str(d.governingLaw) && `This agreement is governed by the law of ${d.governingLaw}, and the courts of ${d.governingLaw} have exclusive jurisdiction.`,
        ].filter((x): x is string => typeof x === "string" && x.length > 0);
        lines.forEach((l, i) => out.push(`${n}.${i + 1} ${fill(l)}`));
        out.push("");
        break;
      }
      case "callout": {
        const headline = fill(str(d.headline) || b.title);
        out.push(`> **${headline}**`, `> ${fill(str(d.body))}`, "");
        break;
      }
      case "checklist": {
        out.push(`### ${b.title}`);
        if (str(d.intro)) out.push(fill(str(d.intro)));
        for (const item of arr<string>(d.items)) out.push(`- ${fill(String(item))}`);
        out.push("");
        break;
      }
      case "parties": {
        // Unnumbered, so the clause numbers below it match the cross-references in the wording.
        out.push(`### ${b.title}`);
        if (str(d.intro)) out.push(fill(str(d.intro)), "");
        for (const p of arr<Data>(d.parties)) {
          const name = str(p.name) === parties.ours ? parties.ours : parties.theirs;
          out.push(`- **${name}**${str(p.role) ? `, ${fill(str(p.role))}` : ""}`);
        }
        out.push("");
        break;
      }
      case "data_table": {
        out.push(`### ${b.title}`);
        if (str(d.caption)) out.push(fill(str(d.caption)), "");
        const cols = arr<string>(d.columns).map(String);
        if (cols.length) {
          out.push(`| ${cols.join(" | ")} |`, `|${cols.map(() => "------").join("|")}|`);
          for (const r of arr<unknown[]>(d.rows)) out.push(`| ${r.map((c) => fill(String(c)).replace(/\|/g, "\\|")).join(" | ")} |`);
        }
        out.push("");
        break;
      }
      case "signatures": {
        out.push("\\pagebreak", `## Signed by the parties`);
        if (str(d.intro)) out.push(fill(str(d.intro)), "");
        const blocks = arr<Data>(d.blocks).map((s) => ({
          party: s.type === "client" ? parties.theirs : fill(str(s.partyName)),
          details: arr<string>(s.details).map((x) => fill(String(x))),
        }));
        out.push(signatureTable(blocks), "");
        if (str(d.note)) out.push(`^ ${fill(str(d.note))}`);
        break;
      }
      default:
        skipped.push(b.key);
    }
  }
  return { markdown: out.join("\n"), skipped };
}
