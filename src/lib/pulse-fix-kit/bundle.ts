/** The kit as text: a README that says what to do in what order, the files laid out by path, and the block a prompt carries. */

import { kitDns, kitFiles, STACKS, type FixKit, type ReadyFix } from "./index";
import { txtQuoted, txtStrings } from "./dns";

/** Inside a code span, where only the pipe needs a backslash: a doubled one would be copied into DNS. */
const cell = (s: string) => s.split("|").join("\\|").replace(/\n/g, "<br>");

/** A fence longer than any run of backticks inside, so nothing a file holds can end it. */
export function fenced(content: string, language = ""): string {
  const longest = Math.max(2, ...[...content.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${content.replace(/\n$/, "")}\n${fence}`;
}

/** Something to type, as opposed to something to do. */
export const isCommand = (s: string) => /^(?:curl|dig|docker|grep|git|gh|python3?) /.test(s);

/** Where a file goes in the download. Only a file that is new keeps its real path, so unpacking over a project overwrites nothing. */
export function bundlePath(file: { path: string; mode: string }): string {
  const folder = { create: "new-files", merge: "add-to-your-files", replace: "changed-files" }[file.mode] ?? "new-files";
  const safe = file.path.split("/").filter((p) => p && p !== "." && p !== "..").join("/");
  return `${folder}/${safe}`;
}

export function kitReadme(kit: FixKit): string {
  const files = kitFiles(kit);
  const dns = kitDns(kit);
  const out = [
    `# Ready-made fixes for ${kit.scan.projectName}`, "",
    `Written by Pulse from its scan${kit.scan.inputUrl ? ` of ${kit.scan.inputUrl}` : ""}, for ${STACKS[kit.stack]}. No AI wrote any of it.`, "",
    "Work through it in order. Release one group, check it, then do the next.", "",
    "- **new-files** can be copied into your project as they are.",
    "- **changed-files** are your own files, whole, with the change made. Compare them before you copy them over: the scan may be older than your code.",
    "- **add-to-your-files** hold only the lines to add to a file you already have.",
    `- Anything that says REPLACE_ME is a value Pulse could not know. Search for it before you release.`, "",
    "## The order to do things", "",
    ...kit.fixes.flatMap((f, n) => [
      `### ${n + 1}. ${f.title}`, "",
      `${f.confidence === "ready" ? "Ready to use." : "Check first."} ${f.why}`, "",
      ...(f.caution ? [`**Careful:** ${f.caution}`, ""] : []),
      ...(f.files.length > 0 ? [`Files: ${f.files.map((x) => `\`${bundlePath(files.find((y) => y.path === x.path) ?? x)}\``).join(", ")}`, ""] : []),
      ...(f.dns.length > 0 ? ["See the DNS table below.", ""] : []),
      ...f.steps.map((s, i) => `${i + 1}. ${s.replace(/\n/g, "\n   ")}`), ...(f.steps.length ? [""] : []),
      ...(f.mustCheck.length > 0 ? ["Check:", "", ...f.mustCheck.map((m) => `- ${m}`), ""] : []),
      "To confirm it worked:", "", ...f.verify.flatMap((v) => [isCommand(v) ? fenced(v, "sh") : v, ""]),
    ]),
  ];
  if (dns.length > 0) {
    out.push(
      "## DNS records", "",
      "| Do | Type | Name | Value | Instead of |", "| --- | --- | --- | --- | --- |",
      ...dns.map((r) => `| ${r.action === "add" ? "Add" : "Replace"} | ${r.type} | \`${r.name}\` | \`${cell(r.value)}\` | ${r.replaces ? `\`${cell(r.replaces)}\`` : ""} |`), "",
      "Some providers want only the part of the name before your domain.", "",
      ...dns.filter((r) => r.type === "TXT" && txtStrings(r.value).length > 1).flatMap((r) => [`\`${r.name}\` is longer than one DNS string allows. If your provider does not split it for you, enter:`, "", fenced(txtQuoted(r.value)), ""]),
    );
  }
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

/** Everything in the download, by path. */
export function kitBundle(kit: FixKit): Record<string, string> {
  const files: Record<string, string> = { "README.md": kitReadme(kit) };
  for (const f of kitFiles(kit)) files[bundlePath(f)] = f.content;
  return files;
}

const FILE_ACTION = { create: "Create", merge: "Add to", replace: "Replace" } as const;

/** One fix as a coding agent should read it: exact content, then what to check. */
export function fixPromptBlock(fix: ReadyFix): string {
  const out = [`Ready-made fix (written by Pulse from the scan, ${fix.confidence === "ready" ? "ready to use" : "check before using"}): ${fix.title}`];
  for (const f of fix.files) {
    // A whole changed file can be long, and the agent has the original: say what it is and give it once.
    out.push(`${FILE_ACTION[f.mode]} \`${f.path}\`${f.note && f.mode !== "replace" ? `. ${f.note}` : ""}`, fenced(f.content.length > 12_000 ? `${f.content.slice(0, 12_000)}\n(cut short here)` : f.content, f.language));
  }
  for (const r of fix.dns) out.push(`DNS, for a person to set: ${r.action} ${r.type} ${r.name} = ${r.value}${r.replaces ? ` (in place of: ${r.replaces.replace(/\n/g, " and ")})` : ""}`);
  if (fix.steps.length) out.push(`Steps:\n${fix.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`);
  if (fix.mustCheck.length) out.push(`Check first:\n${fix.mustCheck.map((m) => `- ${m}`).join("\n")}`);
  if (fix.caution) out.push(`Careful: ${fix.caution}`);
  out.push(`Confirm with: ${fix.verify.join(" ; ")}`);
  return out.join("\n");
}
