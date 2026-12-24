/**
 * What the database itself allows, condensed for the reviewer. PURE.
 *
 * In a Supabase app the browser talks to the database directly, so whether `delete().eq("id", id)`
 * is a hole is decided by a policy in a migration written months earlier. Without the policies in
 * front of it a reviewer either accuses every query or excuses every query. The migrations are too
 * long to send with every batch, so this replays them in order and keeps the end state: policies
 * still in force, tables with row level security never switched on, security definer functions,
 * public views and grants, each with the file and line it came from.
 */

import type { SourceFile } from "./select";

interface Statement {
  text: string;
  file: string;
  line: number;
}

/** Split SQL on `;` outside strings, comments and dollar-quoted bodies, keeping line numbers. */
export function sqlStatements(sql: string, file: string): Statement[] {
  const out: Statement[] = [];
  let start = 0;
  let i = 0;
  // Counted forward once. Counting from the top for each statement froze the server on a file of
  // many short ones.
  let line = 1;
  let counted = 0;
  const lineAt = (pos: number) => {
    for (; counted < pos; counted++) if (sql.charCodeAt(counted) === 10) line++;
    return line;
  };
  const push = (end: number) => {
    const raw = sql.slice(start, end);
    // Leading comments and blank lines are not where the statement is.
    const lead = /^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/.exec(raw)![0].length;
    const text = raw.slice(lead).trim();
    if (text) out.push({ text, file, line: lineAt(start + lead) });
  };
  while (i < sql.length) {
    const c = sql[i];
    if (c === "-" && sql[i + 1] === "-") {
      const nl = sql.indexOf("\n", i);
      i = nl === -1 ? sql.length : nl;
    } else if (c === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (c === "'" || c === '"') {
      const end = sql.indexOf(c, i + 1);
      i = end === -1 ? sql.length : end + 1;
    } else if (c === "$") {
      const tag = /^\$[A-Za-z_0-9]*\$/.exec(sql.slice(i, i + 40))?.[0];
      if (!tag) { i++; continue; }
      const end = sql.indexOf(tag, i + tag.length);
      i = end === -1 ? sql.length : end + tag.length;
    } else if (c === ";") {
      push(i);
      start = ++i;
    } else i++;
  }
  push(sql.length);
  return out;
}

const NAME = String.raw`((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)`;
const norm = (name: string) => name.replace(/"/g, "").toLowerCase().replace(/^public\./, "");
const one = (s: string, max = 700) => {
  const flat = s.replace(/--[^\n]*/g, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)} …` : flat;
};

const CREATE_TABLE = new RegExp(String.raw`^create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?${NAME}`, "i");
const DROP_TABLE = new RegExp(String.raw`^drop\s+table\s+(?:if\s+exists\s+)?${NAME}`, "i");
const RLS = new RegExp(String.raw`^alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?${NAME}[\s\S]*?\b(enable|disable)\s+row\s+level\s+security`, "i");
const POLICY = new RegExp(String.raw`^(create|alter)\s+policy\s+("[^"]+"|\w+)\s+on\s+${NAME}`, "i");
const DROP_POLICY = new RegExp(String.raw`^drop\s+policy\s+(?:if\s+exists\s+)?("[^"]+"|\w+)\s+on\s+${NAME}`, "i");
const FUNCTION = new RegExp(String.raw`^create\s+(?:or\s+replace\s+)?function\s+${NAME}`, "i");
const VIEW = new RegExp(String.raw`^create\s+(?:or\s+replace\s+)?(?:materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?${NAME}`, "i");
const GRANT = /^(grant|revoke)\b[\s\S]*\b(anon|authenticated|public)\b/i;

export interface RulesDigest {
  text: string;
  /** SQL files the digest was worked out from. */
  files: string[];
}

export function databaseRulesDigest(files: SourceFile[], maxChars = 24_000): RulesDigest | null {
  // Timestamped migrations sort into the order they ran in.
  const sql = files.filter((f) => f.path.endsWith(".sql")).sort((a, b) => a.path.localeCompare(b.path));
  const tables = new Map<string, Statement>();
  const rls = new Set<string>();
  const policies = new Map<string, Statement>();
  const definers = new Map<string, Statement>();
  // An ordinary function runs with the caller's rights, which matters when the caller is code
  // holding the service key: does it filter by owner, or trust whoever called it?
  const called = new Set(files.filter((f) => !f.path.endsWith(".sql")).flatMap((f) => [...f.text.matchAll(/\.rpc\(\s*["'`](\w+)["'`]/g)].map((m) => m[1].toLowerCase())));
  const plain = new Map<string, Statement>();
  const views = new Map<string, Statement>();
  const grants: Statement[] = [];
  const used = new Set<string>();

  const replay = (s: Statement) => {
    let m: RegExpExecArray | null;
    if ((m = CREATE_TABLE.exec(s.text))) {
      if (!tables.has(norm(m[1]))) tables.set(norm(m[1]), s);
      return;
    }
    if ((m = DROP_TABLE.exec(s.text))) {
      const t = norm(m[1]);
      tables.delete(t);
      rls.delete(t);
      for (const k of [...policies.keys()]) if (k.startsWith(`${t} `)) policies.delete(k);
      return;
    }
    if ((m = DROP_POLICY.exec(s.text))) {
      policies.delete(`${norm(m[2])} ${norm(m[1])}`);
      return;
    }
    if ((m = RLS.exec(s.text))) {
      if (/enable/i.test(m[2])) rls.add(norm(m[1]));
      else rls.delete(norm(m[1]));
    } else if ((m = POLICY.exec(s.text))) {
      const key = `${norm(m[3])} ${norm(m[2])}`;
      const before = /alter/i.test(m[1]) ? policies.get(key) : undefined;
      policies.set(key, before ? { ...s, text: `${before.text}; ${s.text}` } : s);
    } else if ((m = FUNCTION.exec(s.text))) {
      const name = norm(m[1]);
      definers.delete(name);
      plain.delete(name);
      if (/security\s+definer/i.test(s.text)) definers.set(name, s);
      else if (called.has(name)) plain.set(name, s);
      else return;
    } else if ((m = VIEW.exec(s.text))) views.set(norm(m[1]), s);
    else if (GRANT.test(s.text)) grants.push(s);
    else return;
    used.add(s.file);
  };
  for (const f of sql) for (const s of sqlStatements(f.text, f.path)) replay(s);
  // Plain Postgres behind a server has no policies, and its tables are not reachable by a browser.
  if (!policies.size && !rls.size && !definers.size) return null;

  const at = (s: Statement) => `${s.file}:${s.line}`;
  const publicTables = [...tables].filter(([t]) => !t.includes("."));
  const hasPolicy = (t: string) => [...policies.keys()].some((k) => k.startsWith(`${t} `));
  const parts: string[] = [];
  const section = (title: string, lines: string[]) => {
    if (lines.length) parts.push(`${title}\n${lines.join("\n")}`);
  };
  section(
    "Tables in the public schema where row level security is never enabled in these files:",
    publicTables.filter(([t]) => !rls.has(t)).map(([t, s]) => `- ${t} (${at(s)})`),
  );
  section(
    "Tables with row level security on and no policy (so only the service role can reach them):",
    publicTables.filter(([t]) => rls.has(t) && !hasPolicy(t)).map(([t, s]) => `- ${t} (${at(s)})`),
  );
  section("Policies in force:", [...policies.values()].map((s) => `- ${at(s)} ${one(s.text)}`));
  section(
    "Security definer functions (they run with the owner's rights, past row level security):",
    [...definers.values()].map((s) => `- ${at(s)} ${one(s.text, 1200)}`),
  );
  section("Functions the code calls through rpc (they run with the caller's rights):", [...plain.values()].map((s) => `- ${at(s)} ${one(s.text, 1200)}`));
  section("Views (they run with their owner's rights unless security_invoker is set):", [...views.values()].map((s) => `- ${at(s)} ${one(s.text, 400)}`));
  section("Grants to browser roles:", grants.map((s) => `- ${at(s)} ${one(s.text, 200)}`));
  let text = parts.join("\n\n");
  if (text.length > maxChars) text = `${text.slice(0, maxChars)}\n… cut here: the rest of the database rules are not shown.`;
  return { text, files: [...used] };
}

const OWNER_FIELD = /(user|owner|team|org|workspace|tenant|account|customer|member|author|createdBy|role|admin|public|visib|shared|price|amount|credit|balance|token|secret|status)/i;

/** Which fields say who owns a row, for each Prisma model: enough to see that a query ignores them. */
export function ownershipDigest(files: SourceFile[], maxChars = 6_000): string | null {
  const lines: string[] = [];
  for (const f of files.filter((x) => x.path.endsWith(".prisma"))) {
    for (const m of f.text.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
      const fields = m[2]
        .split("\n")
        .map((l) => /^\s*(\w+)\s+([\w[\]?]+)/.exec(l))
        .filter((x): x is RegExpExecArray => !!x && OWNER_FIELD.test(x[1]) && /^(String|Int|BigInt|Boolean|Decimal|Float|[A-Z]\w*(Role|Status|Visibility))/.test(x[2]))
        .map((x) => x[1]);
      if (fields.length) lines.push(`${m[1]}: ${fields.slice(0, 14).join(", ")}`);
    }
  }
  if (!lines.length) return null;
  const text = lines.join("\n");
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n… more models not shown.` : text;
}
