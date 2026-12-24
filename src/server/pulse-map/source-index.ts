/**
 * The JavaScript and TypeScript of a checkout, opened one file at a time as a question needs it:
 * which functions a file declares, what it calls, and which file an import means. Pure text, not a
 * syntax tree, so every answer built on it leans towards "not sure" rather than an accusation.
 *
 * Every pattern here runs over code nobody has vetted: none nests one repeat inside another, and
 * anything with brackets in it is walked by hand.
 */
import { buildImportConfig, jsImportResolver, lexSource } from "@/server/code-health/structure";

export interface Ref { file: string; name: string }

export interface ParsedSource {
  path: string;
  /** Comments gone, each string literal a placeholder (see `lexSource`). */
  code: string;
  strings: string[];
  /** Top-level functions and constants, each with its whole declaration. */
  declared: Map<string, string>;
  /** Local name → where it was imported from, and what it is called there. */
  imported: Map<string, { spec: string; name: string }>;
  /** Exported name → the local name behind it, or another file's. */
  exported: Map<string, { local: string } | { spec: string; name: string }>;
  /** `export * from "…"`. */
  stars: string[];
}

const STR = /\u0001(\d+)\u0002/g;
const JS = /\.[cm]?[jt]sx?$/;
const MAX_CODE = 400_000;

/** From an opening bracket at `at` to just past the one that closes it, or -1. */
export function closing(code: string, at: number): number {
  let depth = 0;
  // A bracket that never closes would otherwise be walked to the end of the file, once per bracket.
  const stop = Math.min(code.length, at + 100_000);
  for (let i = at; i < stop; i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if ((c === ")" || c === "]" || c === "}") && --depth === 0) return i + 1;
  }
  return -1;
}

/** The end of a `function name(…): Type { … }` that starts at `at`. */
function functionEnd(code: string, at: number): number {
  const open = code.indexOf("(", at);
  let i = open < 0 ? -1 : closing(code, open);
  if (i < 0) return -1;
  // A return type can hold braces of its own: `): Promise<{ id: string }> {`.
  for (let turn = 0; turn < 8; turn++) {
    const brace = code.indexOf("{", i);
    if (brace < 0) return -1;
    i = closing(code, brace);
    if (i < 0) return -1;
    const after = /^\s*/.exec(code.slice(i, i + 40))![0].length + i;
    if (!/[>|&[{,]/.test(code[after] ?? "")) return i;
  }
  return i;
}

/** The end of a statement that starts at `at`: its `;`, or a line end with nothing left open. */
function statementEnd(code: string, at: number): number {
  let depth = 0;
  for (let i = at; i < code.length; i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { if (--depth < 0) return i; }
    else if (depth === 0 && c === ";") return i;
    else if (depth === 0 && c === "\n") {
      const rest = code.slice(i, i + 80).trimStart();
      const before = code.slice(Math.max(at, i - 40), i).trimEnd();
      if (!/^(?:[.?:|&)]|=>)/.test(rest) && !/(?:=|=>|[,(?:|&+])$/.test(before)) return i;
    }
  }
  return code.length;
}

export function parseSource(path: string, text: string): ParsedSource {
  const { masked: code, strings } = lexSource(text.slice(0, MAX_CODE), "typescript");
  const out: ParsedSource = { path, code, strings, declared: new Map(), imported: new Map(), exported: new Map(), stars: [] };
  const spec = (i: string) => strings[Number(i)] ?? "";

  for (const m of code.matchAll(/(?<![.\w$])import\s+(?:type\s+)?([^\u0001;()]{1,2000}?)\s*from\s*\u0001(\d+)\u0002/g)) {
    const from = spec(m[2]);
    const names = /\{([^}]*)\}/.exec(m[1])?.[1] ?? "";
    for (const part of names.split(",")) {
      const [a, b] = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      if (a) out.imported.set((b ?? a).trim(), { spec: from, name: a.trim() });
    }
    const outside = m[1].replace(/\{[^}]*\}/, "");
    const star = /\*\s*as\s+([\w$]+)/.exec(outside)?.[1];
    if (star) out.imported.set(star, { spec: from, name: "*" });
    const main = /^\s*([\w$]+)/.exec(outside.replace(/\*\s*as\s+[\w$]+/, ""))?.[1];
    if (main) out.imported.set(main, { spec: from, name: "default" });
  }
  for (const m of code.matchAll(/(?:const|let|var)\s+(?:([\w$]+)|\{([^}]*)\})\s*=\s*(?:await\s+)?(?:require|import)\(\s*\u0001(\d+)\u0002\s*\)/g)) {
    if (m[1]) out.imported.set(m[1], { spec: spec(m[3]), name: "*" });
    else for (const part of m[2].split(",")) {
      const [a, b] = part.trim().split(/\s*:\s*/);
      if (a) out.imported.set((b ?? a).trim(), { spec: spec(m[3]), name: a });
    }
  }
  for (const m of code.matchAll(/(?<![.\w$])export\s*\{([^}]*)\}(?:\s*from\s*\u0001(\d+)\u0002)?/g)) {
    for (const part of m[1].split(",")) {
      const [a, b] = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      if (a) out.exported.set((b ?? a).trim(), m[2] ? { spec: spec(m[2]), name: a.trim() } : { local: a.trim() });
    }
  }
  for (const m of code.matchAll(/(?<![.\w$])export\s*\*\s*from\s*\u0001(\d+)\u0002/g)) out.stars.push(spec(m[1]));

  // Top-level declarations. Depth is reset at each line that can only start one, so a regular
  // expression with an odd bracket in it costs that one declaration and not the rest of the file.
  const starts = /(^|[;}\n])([ \t]*)(export\s+)?(default\s+)?(?:(async\s+)?function\s*\*?\s*([\w$]*)|(?:const|let|var)\s+(?:([\w$]+)|\{([^}=]*)\})\s*(?::[^=\n]{0,300})?=(?![=>])|(default)\s+)/g;
  let depth = 0;
  let seen = 0;
  for (const m of code.matchAll(/(?:exports|module\.exports)\.([\w$]+)\s*=/g)) out.declared.set(m[1], code.slice(m.index, statementEnd(code, m.index + m[0].length)));
  for (const m of code.matchAll(starts)) {
    const at = m.index + m[1].length;
    for (; seen < at; seen++) {
      const c = code[seen];
      if (c === "{" || c === "(" || c === "[") depth++;
      else if (c === "}" || c === ")" || c === "]") depth = Math.max(0, depth - 1);
    }
    if (m[2] === "" && (at === 0 || code[at - 1] === "\n")) depth = 0;
    if (depth > 0) continue;
    const isFunction = m[6] !== undefined;
    const end = isFunction ? functionEnd(code, at) : statementEnd(code, at + m[0].length - m[1].length);
    const body = code.slice(at, end < 0 ? Math.min(code.length, at + 6_000) : end);
    const isDefault = Boolean(m[4] || m[9]);
    const name = m[6] || m[7];
    if (name && !out.declared.has(name)) out.declared.set(name, body);
    for (const part of (m[8] ?? "").split(",")) {
      const local = part.trim().split(/\s*:\s*/).pop();
      if (local && /^[\w$]+$/.test(local)) { out.declared.set(local, body); if (m[3]) out.exported.set(local, { local }); }
    }
    if (m[3] && name) out.exported.set(name, { local: name });
    if (isDefault) {
      const as = name || "default";
      if (!name) out.declared.set("default", body);
      const only = /^\s*export\s+default\s+([\w$]+)\s*$/.exec(body)?.[1];
      out.exported.set("default", { local: only && !["async", "function"].includes(only) ? only : as });
    }
  }
  return out;
}

/** A string's value from its placeholder number. */
export const textsIn = (s: ParsedSource, code: string): string[] => [...code.matchAll(STR)].map((m) => s.strings[Number(m[1])] ?? "");

export class SourceIndex {
  private parsed = new Map<string, ParsedSource | null>();
  private resolve: (file: string, spec: string) => string | null;
  /** Packages this repository holds itself: name → folder. `@acme/db` is a file here, not a library. */
  private own = new Map<string, string>();

  constructor(readonly files: ReadonlyMap<string, string>, readonly paths: readonly string[]) {
    const config = buildImportConfig((p) => files.get(p) ?? null, [...files.keys()].filter((p) => /(?:^|\/)(?:ts|js)config(?:\.[\w-]+)?\.json$/.test(p)));
    for (const [p, text] of files) {
      if (!/(?:^|\/)package\.json$/.test(p) || /node_modules\//.test(p)) continue;
      const name = /"name"\s*:\s*"([^"]{1,200})"/.exec(text.slice(0, 5_000))?.[1];
      if (name && p.includes("/") && !this.own.has(name)) this.own.set(name, p.slice(0, -"/package.json".length));
    }
    const direct = jsImportResolver([...paths], config);
    this.resolve = (file, spec) => {
      const hit = direct(file, spec);
      const name = hit ? null : this.workspace(spec);
      if (!name) return hit;
      const dir = this.own.get(name)!;
      const rest = spec.slice(name.length);
      return direct(`${dir}/package.json`, `.${rest || "/index"}`) ?? direct(`${dir}/package.json`, `./src${rest || "/index"}`);
    };
  }

  private workspace(spec: string): string | null {
    const name = spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
    return this.own.has(name) ? name : null;
  }

  /** The import is of this repository's own code, and no file for it was found. */
  lost(file: string, spec: string): boolean {
    return (/^(?:[.~#]|@\/)/.test(spec) || this.workspace(spec) !== null) && this.resolve(file, spec) === null;
  }

  open(path: string): ParsedSource | null {
    if (!this.parsed.has(path)) {
      const text = this.files.get(path);
      this.parsed.set(path, text === undefined || !JS.test(path) ? null : parseSource(path, text));
    }
    return this.parsed.get(path)!;
  }

  importedFile(from: string, spec: string): string | null { return this.resolve(from, spec); }

  /** Where a name used in `file` is declared. Null when it is a library's, or could not be followed. */
  find(file: string, name: string, turns = 6): Ref | null {
    const src = this.open(file);
    if (!src || turns === 0) return null;
    if (src.declared.has(name)) return { file, name };
    const from = src.imported.get(name);
    return from ? this.exportOf(this.resolve(file, from.spec), from.name, turns - 1) : null;
  }

  /** The declaration behind what `file` exports as `name`, through any re-exports. */
  exportOf(file: string | null, name: string, turns = 6): Ref | null {
    const src = file ? this.open(file) : null;
    if (!file || !src || turns === 0) return null;
    const x = src.exported.get(name);
    if (x && "local" in x) return this.find(file, x.local, turns - 1);
    if (x) return this.exportOf(this.resolve(file, x.spec), x.name, turns - 1);
    if (src.declared.has(name)) return { file, name };
    for (const star of src.stars.slice(0, 40)) {
      const hit = this.exportOf(this.resolve(file, star), name, turns - 1);
      if (hit) return hit;
    }
    return null;
  }
}
