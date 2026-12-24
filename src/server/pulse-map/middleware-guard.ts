/**
 * What a Next.js middleware (or proxy) file turns away before a route is reached.
 *
 * The paths it runs on come from its `matcher`; which of those need a sign-in comes from the `if`s
 * around its refusals. Where the code is not one of the shapes read here, the answer is "unclear".
 * A matcher is never turned into a regular expression: it is a stranger's input.
 */
import { escapeRegex } from "@/lib/escape-regex";
import type { MapRoute } from "@/types/pulse-map";
import { closing, SourceIndex, textsIn, type ParsedSource } from "./source-index";

export type MiddlewareAnswer = { kind: "covered" | "public" | "unclear" | "none"; file: string };

const FILE = /^(?:(.*)\/)?(?:src\/)?(?:middleware|proxy)\.[cm]?[jt]s$/;
const REFUSES = /\b40[13]\b|\bredirect\w*\s*\(|\bprotect\s*\(|\bredirectToSignIn\b/;
/** A refusal with no address in its `if` is about sign-in only when the `if` asks about sign-in. */
const ASKS_WHO = /user|session|auth|token|logged|signed|cookie/i;
const LETS_THROUGH = /\bnext\s*\(\s*[^)]*\)|\breturn\s*(?:;|\}|$)|\breturn\s+(?:true|null|undefined)\b/m;
const PUBLIC_NAME = /public|open|unauth|guest|anon|skip|exempt|ignore|bypass|allow_?(?:list|ed)|white_?list|no_?auth|excluded/i;

const under = (path: string, prefix: string) => {
  const p = prefix.replace(/\(\.\*\)$|\/?:\w+\*?$|\*+$/g, "").replace(/\/$/, "");
  return p === "" ? prefix.length > 1 : path === p || path.startsWith(`${p}/`) || (/[^/]$/.test(p) && prefix.endsWith("(.*)") && path.startsWith(p));
};

/** Whether the matcher sends this path to the middleware. Null when it is written in a way not read here. */
export function matcherTakes(matchers: string[], path: string): boolean | null {
  if (matchers.length === 0) return true;
  let unsure = false;
  for (const m of matchers) {
    const not = m.indexOf("(?!");
    if (not >= 0) {
      const end = closing(m, not);
      if (end < 0) { unsure = true; continue; }
      const start = m.slice(0, not).replace(/\($/, "");
      if (!path.startsWith(start)) continue;
      const rest = path.slice(start.length);
      // `.*\.png$` and friends are about files, never about an address.
      const left = m.slice(not + 3, end - 1).split("|").map((a) => a.replace(/\\/g, "").replace(/^\/?\(?\^?/, "").replace(/[$)]+$/, "")).filter((a) => a && !a.startsWith(".*") && !a.startsWith("."));
      if (!left.some((a) => (/[*+?[({]/.test(a) ? rest.startsWith(a.split(/[*+?[({.]/)[0]) && a.split(/[*+?[({.]/)[0] !== "" : rest.startsWith(a)))) return true;
    } else if (/^\/(?:\(\.\*\)|:path\*|\*)?$/.test(m) && m !== "/") return true;
    else if (m === "/") { if (path === "/") return true; }
    else if (/^\/[\w\-./[\]]*(?:\/?:\w+\*?|\/?\(\.\*\))?$/.test(m)) { if (/[:(]/.test(m) ? under(path, m) : path === m) return true; }
    // Clerk's `/(api|trpc)(.*)`.
    else if (/^\/\(([\w|-]+)\)\(?\.?\*?\)?$/.test(m)) { if (/^\/\(([\w|-]+)\)/.exec(m)![1].split("|").some((a) => path === `/${a}` || path.startsWith(`/${a}/`))) return true; }
    else unsure = true;
  }
  return unsure ? null : false;
}

interface Rules { covered: string[]; open: string[]; rest: boolean }

/** Which path strings an expression talks about, through the names of lists and helpers in the file. */
function pathsIn(src: ParsedSource, code: string, turns = 3): string[] {
  const out = textsIn(src, code).filter((s) => s.startsWith("/"));
  if (turns === 0) return out;
  for (const m of code.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)/g)) {
    const body = src.declared.get(m[1]) ?? localValue(src, m[1]);
    if (body && body.length < 20_000 && body !== code) out.push(...pathsIn(src, body, turns - 1));
  }
  return [...new Set(out)];
}

/** `const isApp = pathname.startsWith("/app")` inside the middleware itself. */
function localValue(src: ParsedSource, name: string): string | null {
  if (!/public|protect|route|path|api|app|page|auth|private|admin|open|login|allow|skip|is[A-Z]/i.test(name)) return null;
  const m = new RegExp(`\\b(?:const|let|var)\\s+${escapeRegex(name)}\\s*=\\s*([^;]{1,1500}?)(?:;|\\n\\s*(?:const|let|if|return|\\}))`).exec(src.code);
  return m ? m[1] : null;
}

/** `const t = await getToken({ req }); if (!t)`: the name says nothing, what it was set from does. */
const setFromWho = (code: string, test: string) => {
  const name = /^\s*!\s*([A-Za-z_$]\w*)\s*$/.exec(test)?.[1];
  return name !== undefined && ASKS_WHO.test(new RegExp(`\\b(?:const|let|var)\\s+${escapeRegex(name)}\\s*=\\s*([^;\\n]{1,300})`).exec(code)?.[1] ?? "");
};

export function rulesOf(src: ParsedSource, code: string): Rules {
  const out: Rules = { covered: [], open: [], rest: false };
  let turns = 0;
  let inside = 0;
  for (const m of code.matchAll(/\bif\s*\(/g)) {
    if (++turns > 200) break;
    const open = m.index + m[0].length - 1;
    const end = closing(code, open);
    if (end < 0) continue;
    const test = code.slice(open + 1, end - 1);
    const at = end + /^\s*/.exec(code.slice(end, end + 200))![0].length;
    const stop = code[at] === "{" ? closing(code, at) : code.indexOf(";", at);
    const then = code.slice(at, stop < 0 ? at + 400 : stop + 1);
    const refuses = REFUSES.test(then);
    // Split on the joins, so `!user && !isPublic(path)` is read a part at a time.
    const parts = test.split(/&&|\|\|/);
    const yes: string[] = [];
    const no: string[] = [];
    for (const part of parts) {
      const names = [...part.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)/g)].map((n) => n[1]);
      if (/\.\s*method\b/.test(part)) continue;
      const found = pathsIn(src, part);
      if (found.length === 0) continue;
      const turned = /^\s*\(*\s*!/.test(part) || /!==?/.test(part);
      (turned ? no : names.some((n) => PUBLIC_NAME.test(n)) && !refuses ? out.open : yes).push(...found);
    }
    if (refuses) {
      if (yes.length > 0) { out.covered.push(...yes); inside = Math.max(inside, stop); }
      else if (no.length > 0) { out.open.push(...no); if (m.index >= inside) out.rest = true; }
      // An `if` within a block about some address is about that address, not about everything.
      else if (m.index >= inside && (ASKS_WHO.test(test) || setFromWho(code, test))) out.rest = true;
    } else if (yes.length > 0 && LETS_THROUGH.test(then) && then.length < 300) out.open.push(...yes);
  }
  return out;
}

export function middlewareGuard(index: SourceIndex, checksSignIn: (file: string, code: string) => boolean): (route: MapRoute) => MiddlewareAnswer {
  const found = index.paths.filter((p) => FILE.test(p) && !/(?:^|\/)(?:node_modules|examples?|tests?|lib|server|utils|api)\//.test(p)).flatMap((file) => {
    const src = index.open(file);
    if (!src) return [];
    const matchers = textsIn(src, src.declared.get("config") ?? "").filter((s) => s.startsWith("/"));
    const main = src.exported.get("middleware") ?? src.exported.get("proxy") ?? src.exported.get("default");
    // `export { default } from "next-auth/middleware"`: everything the matcher sends it.
    const library = (main && "spec" in main && /next-auth|@auth|@workos|@kinde|auth0/.test(main.spec)) || /\bwithAuth\s*\(|\bauthkitMiddleware\s*\(/.test(src.code);
    const at = index.exportOf(file, main && "local" in main ? "default" : "middleware");
    let code = main && "local" in main ? src.declared.get(main.local) ?? src.code : at ? "" : src.code;
    let within = src;
    // The template that hands over to `updateSession(request)` in a file beside it.
    const calls = [...src.code.matchAll(/\breturn\s+(?:await\s+)?([A-Za-z_$][\w$]*)\s*\(/g)].flatMap((m) => { const r = index.find(file, m[1]); return r && r.file !== file ? [r] : []; });
    if (calls[0] && !REFUSES.test(code)) { within = index.open(calls[0].file)!; code = within.declared.get(calls[0].name) ?? ""; }
    const checks = library || checksSignIn(within.path, code) || /\breq(?:uest)?\s*\.\s*auth\b|\buserId\b/.test(code);
    const rules = library ? { covered: [], open: pathsIn(src, src.code).filter((p) => !matchers.includes(p)), rest: true } : rulesOf(within, code);
    // `authMiddleware({ publicRoutes: [...] })`, Clerk's older form.
    if (/\bauthMiddleware\s*\(/.test(src.code)) { rules.rest = true; rules.open.push(...textsIn(src, src.code).filter((s) => s.startsWith("/") && !matchers.includes(s))); }
    const dir = FILE.exec(file)![1]?.replace(/\/?src$/, "") ?? "";
    return [{ file, dir, matchers, checks: checks || /\bauthMiddleware\s*\(/.test(src.code), refuses: library || REFUSES.test(code) || rules.rest, rules }];
  });
  return (route) => {
    const gate = found.filter((g) => g.dir === "" || route.file.startsWith(`${g.dir}/`)).sort((a, b) => b.dir.length - a.dir.length)[0];
    if (!gate || !gate.checks || !gate.refuses) return { kind: "none", file: "" };
    const path = route.path.replace(/:\w+/g, "x").replace(/\*/g, "x");
    const taken = matcherTakes(gate.matchers, path);
    if (taken === false) return { kind: "none", file: gate.file };
    const longest = (list: string[]) => Math.max(-1, ...list.filter((p) => under(path, p)).map((p) => p.length));
    const open = longest(gate.rules.open);
    const covered = longest(gate.rules.covered);
    if (open >= 0 && open >= covered) return { kind: "public", file: gate.file };
    if (taken === true && (covered >= 0 || gate.rules.rest)) return { kind: "covered", file: gate.file };
    return { kind: "unclear", file: gate.file };
  };
}
