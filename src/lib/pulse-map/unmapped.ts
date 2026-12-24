/**
 * What to say when Pulse can't map a project, so a page with nothing on it is never taken for a
 * finished answer. Pure: the tab, the document and the tools that read it all say the same thing.
 */
import type { MapUnmapped, ProductMap } from "@/types/pulse-map";
import { MADE_OR_BORROWED, nearest } from "./platforms/common";

/** Languages by file ending, the ones Pulse reads and the ones it does not. */
const LANGUAGES: [RegExp, string, read: boolean][] = [
  [/\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i, "JavaScript or TypeScript", true], [/\.py$/i, "Python", true], [/\.php$/i, "PHP", true], [/\.rb$/i, "Ruby", true],
  [/\.go$/i, "Go", true], [/\.java$/i, "Java", true], [/\.kts?$/i, "Kotlin", true], [/\.swift$/i, "Swift", true], [/\.dart$/i, "Dart", true],
  [/\.(?:cs|cshtml|razor|xaml)$/i, "C#", false], [/\.(?:fs|vb)$/i, ".NET", false], [/\.rs$/i, "Rust", false], [/\.(?:exs?|heex)$/i, "Elixir", false], [/\.(?:c|cc|cpp|cxx)$/i, "C or C++", false],
  [/\.mm?$/, "Objective-C", false], [/\.scala$/i, "Scala", false], [/\.clj[cs]?$/i, "Clojure", false], [/\.hs$/i, "Haskell", false], [/\.erl$/i, "Erlang", false], [/\.lua$/i, "Lua", false],
  [/\.p[lm]$/i, "Perl", false], [/\.jl$/i, "Julia", false], [/\.r$/i, "R", false], [/\.sol$/i, "Solidity", false], [/\.gd$/i, "Godot script", false], [/\.tf$/i, "Terraform", false], [/\.ipynb$/i, "Jupyter notebooks", false], [/\.elm$/i, "Elm", false],
];

/** `anything` says whether the map found pages, an API, data or a framework it knows. */
export function unmappedOf(paths: readonly string[], read: Iterable<string>, anything: boolean): MapUnmapped | null {
  const counts = new Map<string, { n: number; read: boolean }>();
  let total = 0;
  const xcode = paths.some((p) => p.includes(".xcodeproj/"));
  for (const p of paths) {
    if (MADE_OR_BORROWED.test(p)) continue;
    const l = LANGUAGES.find(([re]) => re.test(p));
    // `.m` is also MATLAB's, so it takes an Xcode project to say what it is.
    if (!l || (l[1] === "Objective-C" && !xcode)) continue;
    total++;
    counts.set(l[1], { n: (counts.get(l[1])?.n ?? 0) + 1, read: l[2] });
  }
  const top = [...counts].sort((a, b) => b[1].n - a[1].n)[0];
  const most = top && top[1].n > total * 0.6 ? top : null;
  const files = [...read];
  const some: string[] = [];
  while (some.length < 3 && some.length < files.length) { const next = nearest(files.filter((f) => !some.includes(f)).slice(0, 2_000)); if (!next) break; some.push(next); }
  if (!anything) return { kind: most?.[0] ?? null, all: true, read: some };
  return most && !most[1].read && most[1].n >= 5 ? { kind: most[0], all: false, read: some } : null;
}

export interface UnmappedWords { title: string; body: string; all: boolean }

/** Null when the map is a map. An older scan kept no reason, so an empty one is told apart by being empty. */
export function unmappedWords(map: ProductMap): UnmappedWords | null {
  const u = map.unmapped;
  if (!u) {
    if (map.pageCount || map.apiCount || map.modelCount || map.stack.length) return null;
    return { all: true, title: "Pulse could not map this project", body: `This scan read ${files(map.read.files)} and recognised no pages, screens, API or framework in ${map.read.files === 1 ? "it" : "them"}. Pulse reads more kinds of project now, so scan it again. Until then, start with its README.` };
  }
  const most = u.kind ? `Most of its code is ${u.kind}. ` : "";
  if (!u.all) return { all: false, title: "Pulse can't map most of this project yet", body: `${most}Pulse does not read that yet, so what follows covers only the rest of it.` };
  const readme = map.docs.find((d) => /^README/i.test(d.path));
  // After reading only some of it, finding nothing says more about the reading than about the project.
  const part = map.read.truncated;
  return {
    all: true, title: part ? "Pulse could not map this project" : "Pulse can't map this kind of project yet",
    body: `${most}Pulse read ${part ? `only ${map.read.files.toLocaleString("en-GB")} of ` : ""}${files(part ? map.read.of : map.read.files)}${u.read.length ? ` (${u.read.join(", ")}${map.read.files > u.read.length ? " and more" : ""})` : ""} and recognised no pages, screens, API or framework in ${map.read.files === 1 ? "it" : "them"}. ${readme ? `Open ${readme.path} to see what it is and how to run it.` : "There is no README either, so ask whoever built it."}`,
  };
}
const files = (n: number) => `${n.toLocaleString("en-GB")} ${n === 1 ? "file" : "files"}`;

/** What to call the map's `pages`. */
export const pageWord = (map: ProductMap) => map.pageWord ?? "Pages";
