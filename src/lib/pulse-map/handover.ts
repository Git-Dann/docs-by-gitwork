/**
 * The handover document: the product map, what to work on and what to be careful of, as one
 * Markdown file a developer can keep in the repository or give to an AI tool. Pure, no AI.
 */
import { SIGN_OFF_QUESTIONS, latestSignOffs, signOffWords, type SignOff } from "@/lib/pulse-signoff";
import { dataDiagram, systemDiagram } from "./diagram";
import { guardWords } from "./routes";
import { pageWord, unmappedWords } from "./unmapped";
import { findingTaskHref } from "@/lib/pulse-findings";
import { EFFORT_WORDS, TIER_WORDS, type PulseIssue } from "@/lib/pulse-issues";
import type { CodeHealthReport } from "@/types/code-health";
import type { MapArea, ProductMap } from "@/types/pulse-map";

const TIER_ORDER = { P1: 0, P2: 1, P3: 2 } as const;

/** Everything still to do, whether or not somebody has it: worst first, then the most telling. */
export function workList(issues: PulseIssue[]): PulseIssue[] {
  return issues.filter((i) => i.view === "open" || i.view === "in_progress")
    .sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || b.score - a.score || a.title.localeCompare(b.title));
}

export interface CarefulFile { path: string; why: string }

/** Files where a small change has a large effect, from the code's own history and imports. */
export function carefulFiles(health: CodeHealthReport | null | undefined, max = 6): CarefulFile[] {
  const out = new Map<string, string>();
  for (const h of health?.structure?.hubs ?? []) if (h.fanIn >= 10) out.set(h.path, `${h.fanIn} other files use it`);
  for (const h of health?.history?.hotspots ?? []) {
    if (h.changes < 5) continue;
    const had = out.get(h.path);
    out.set(h.path, `${had ? `${had}, and it has` : "Has"} changed ${h.changes} times in ${health!.history!.months} months`);
  }
  // Both reasons at once is the strongest case.
  return [...out].map(([path, why]) => ({ path, why })).sort((a, b) => Number(b.why.includes(", and")) - Number(a.why.includes(", and"))).slice(0, max);
}

export interface HandoverInput {
  projectName: string;
  url: string | null;
  repo: string | null;
  score: number | null;
  scannedAt: string | null;
  issues: PulseIssue[];
  map: ProductMap | null;
  health: CodeHealthReport | null;
  /** Where Foundry is, for links back to the scan and the board. */
  origin: string;
  scanId: string;
  /** What people have confirmed about this product. Left out when nobody could be asked. */
  signOffs?: SignOff[];
}

/** Text from a repository or a page, made safe to sit on one Markdown line. */
const line = (s: string) => s.replace(/\s+/g, " ").replace(/([\\`<>|*_[\]])/g, "\\$1").trim();
/** Our own words, which may hold `code` on purpose. */
const own = (s: string) => s.replace(/\s+/g, " ").trim();
const code = (s: string) => `\`${s.replace(/`/g, "'").replace(/\s+/g, " ")}\``;

function areas(list: MapArea[]): string[] {
  return list.flatMap((a) => [
    `**${line(a.name)}** (${a.routes.length + a.more})`, "",
    ...a.routes.map((r) => `- ${code(r.path)}${r.methods ? ` ${r.methods.join(", ")}` : ""} in ${code(r.file)}${r.note ? `. ${line(r.note)}` : ""}${r.guard ? `. ${line(guardWords(r.guard))}` : ""}`),
    ...(a.more ? [`- and ${a.more} more`] : []), "",
  ]);
}

export function handoverMarkdown(h: HandoverInput): string {
  const { map } = h;
  const work = workList(h.issues);
  const out: string[] = [`# ${line(h.projectName)}: handover`, ""];
  if (map?.about) out.push(line(map.about), "");
  const facts = [
    h.url && `- **Live at:** ${h.url}`,
    h.repo && `- **Code:** https://github.com/${h.repo}`,
    h.score !== null && `- **Pulse score:** ${h.score} out of 100${h.scannedAt ? `, scanned ${h.scannedAt.slice(0, 10)}` : ""}`,
    map && map.stack.length > 0 && `- **Built with:** ${map.stack.map((s) => `${s.name}${s.version ? ` ${s.version}` : ""}`).join(", ")}`,
    map?.permissions?.length && `- **Asks its user for:** ${map.permissions.map((p) => p.name.toLowerCase()).join(", ")}`,
    `- **Full scan:** ${h.origin}/app/pulse/${h.scanId}`,
  ].filter(Boolean) as string[];
  out.push(...facts, "");

  out.push("## What to work on", "");
  if (work.length === 0) out.push("Nothing open.", "");
  let n = 0;
  for (const tier of ["P1", "P2"] as const) {
    const list = work.filter((i) => i.tier === tier);
    if (list.length === 0) continue;
    out.push(`### ${TIER_WORDS[tier].title}`, "");
    for (const i of list) {
      const task = i.lead.task;
      const href = task ? findingTaskHref(task) : null;
      const who = task ? ` On the board${task.assigneeName ? `, with ${line(task.assigneeName)}` : ", nobody has it yet"}${href ? `: ${h.origin}${href}` : ""}.` : "";
      out.push(`${++n}. **${own(i.title)}**${i.effort ? ` (${EFFORT_WORDS[i.effort].toLowerCase()})` : ""}.${who}`);
      if (i.why) out.push(`   ${own(i.why)}`);
      if (i.fix) out.push(`   **Fix:** ${own(i.fix)}`);
    }
    out.push("");
  }
  const later = work.filter((i) => i.tier === "P3").length;
  if (later) out.push(`${later} smaller ${later === 1 ? "improvement is" : "improvements are"} listed in the scan.`, "");

  if (h.signOffs) {
    const said = latestSignOffs(h.signOffs);
    out.push("## Confirmed by a person", "", "Pulse can't see these, so somebody has to say.", "", ...SIGN_OFF_QUESTIONS.map((q) => `- **${q.question}** ${line(signOffWords(q, said.get(q.id)))}`), "");
  }

  if (!map) return `${out.join("\n").trim()}\n`;

  const cannot = unmappedWords(map);
  if (cannot) out.push(`## ${cannot.title}`, "", line(cannot.body), "");
  // A drawing of a project Pulse could not read would be one box, and look like the answer.
  if (!cannot?.all) out.push("## How it fits together", "", "```mermaid", systemDiagram(map), "```", "");

  if (!cannot?.all || map.run.steps.length) out.push("## Run it", "");
  if (map.run.needs.length) out.push(`You need: ${map.run.needs.map(line).join(", ")}.`, "");
  map.run.steps.forEach((s, i) => out.push(`${i + 1}. ${code(s.command)}: ${s.what}`));
  if (map.run.other.length) out.push("", "Other commands:", "", ...map.run.other.map((s) => `- ${code(s.command)}: ${s.what}`));
  if (map.run.files?.length) out.push("", "Not in the repository, so ask for them:", "", ...map.run.files.map((f) => `- ${code(f.path)}: ${line(f.what)}`));
  out.push("");

  if (map.gaps.length) out.push("## Not written down yet", "", ...map.gaps.map((g) => `- **${own(g.title)}.** ${own(g.fix)}`), "");
  if (map.start.length || map.docs.length) {
    out.push("## Open these first", "", ...map.docs.map((d) => `- ${code(d.path)}: ${d.what}`), ...map.start.map((s) => `- ${code(s.path)}: ${s.why}`), "");
  }
  const careful = carefulFiles(h.health);
  if (careful.length) out.push("## Change these with care", "", ...careful.map((c) => `- ${code(c.path)}: ${c.why}`), "");
  if (map.services.length) out.push("## Outside services", "", "Ask for access to each of these.", "", ...map.services.map((s) => `- **${line(s.name)}**: ${s.what} (${code(s.because)})`), "");
  if (map.settings.length) {
    out.push("## Settings", "", "Names only. Ask for the values; never put them in this file.", "", "| Setting | Used in | In the example file |", "| --- | --- | --- |",
      ...map.settings.map((s) => `| ${code(s.name)} | ${s.files.map(code).join(", ") || "not found in the code"}${s.how ? `, from ${line(s.how)}` : ""} | ${s.documented ? "Yes" : "No"} |`), "");
  }
  const people = map.models.filter((m) => m.personal?.length);
  if (people.length) {
    out.push("## Personal data", "", "These look like they hold something about a person, going by the names of their fields. Use it to answer a request to see or delete someone's data, and check it against the privacy policy.", "",
      ...people.slice(0, 40).map((m) => `- **${line(m.name)}**: ${m.personal!.join(", ")}`), ...(people.length > 40 ? [`- and ${people.length - 40} more`] : []), "");
  }
  const joins = dataDiagram(map.models);
  if (joins) out.push("## How the data joins up", "", ...(map.modelCount > 20 ? ["The 20 most connected."] : []), "", "```mermaid", joins, "```", "");
  if (map.models.length) {
    out.push("## Data", "", ...map.models.slice(0, 60).map((m) => `- **${line(m.name)}**: ${m.fields} fields${m.links.length ? `, linked to ${m.links.slice(0, 8).map(line).join(", ")}${m.links.length > 8 ? ` and ${m.links.length - 8} more` : ""}` : ""}`),
      ...(map.modelCount > 60 ? [`- and ${map.modelCount - 60} more in ${code(map.models[0].file)}`] : []), "");
  }
  if (map.jobs.length) out.push("## Runs on a schedule", "", ...map.jobs.map((j) => `- **${line(j.name)}**: ${line(j.when)} (${code(j.file)})`), "");
  if (map.pages.length) out.push(`## ${pageWord(map)} (${map.pageCount})`, "", ...areas(map.pages));
  if (map.api.length) {
    out.push(`## API (${map.apiCount})`, "");
    if (map.openWrites?.length) {
      out.push("### Check these first", "", "They can change data, and Pulse saw nothing in the code that asks who is calling. Some may be open on purpose.", "",
        ...map.openWrites.map((r) => `- ${code(r.path)}${r.guard?.only ?? r.methods ? ` ${(r.guard?.only ?? r.methods)!.join(", ")}` : ""} in ${code(r.file)}`), "", "### All of them", "");
    }
    out.push(...areas(map.api));
  }
  if (map.apps.length) out.push("## Apps and packages", "", ...map.apps.map((a) => `- ${code(a.path)}: ${line(a.name)}${a.what !== "App" && a.what !== "Package" ? `. ${line(a.what)}` : ""}`), "");
  if (map.unread) out.push(`_Pulse does not read ${line(map.unread)} yet, so those are not listed here._`, "");
  if (!map.routesComplete || map.read.truncated) out.push(`_Pulse read ${map.read.files} of ${map.read.of} files this time, so something missing here may still exist._`, "");
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}
