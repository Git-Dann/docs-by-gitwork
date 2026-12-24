/**
 * The parts of a Supabase project that row-level security does not cover: database functions that
 * run with their owner's rights, and public storage buckets that hand out their file list.
 *
 * Worked out from the committed SQL by replaying it in order, like `supabase-sql.ts`. The rules are
 * Supabase's own, read December 2026: advisor lints 0011, 0025 and 0028 (github.com/supabase/splinter)
 * and "Securing your API". Two of them are easy to get wrong:
 *
 * - Every new function can be called by everyone, because Postgres grants EXECUTE to PUBLIC.
 *   Revoking from `anon` alone changes nothing. Projects made before 2026 also grant `anon` by
 *   name, so revoking from PUBLIC alone may not be enough either.
 * - `alter default privileges ... in schema public revoke ... from public` does nothing: the grant
 *   to PUBLIC is a global default, so it can only be revoked without a schema.
 */
import type { PulseScanCheckInput } from "@/types/pulse";
import { CATEGORIES } from "./categories";
import { always, bracket, clause, ID, NAME, splitName, sqlStatements } from "./supabase-sql";

export interface SqlFunction {
  name: string;
  /** How many arguments a caller gives, which tells overloads apart. */
  args: number;
  file: string;
  definer: boolean;
  searchPath: boolean;
  returns: string;
  argText: string;
  body: string;
  /** Granted to everyone, and granted to the signed-out role by name. */
  everyone: boolean;
  anon: boolean;
}

interface ListPolicy { name: string; bucket: string | null }

export interface SqlExtras {
  functions: SqlFunction[];
  publicBuckets: string[];
  /** Rules that let a caller read every row about a bucket's files. `null` bucket: every bucket. */
  listing: ListPolicy[];
  /** Rights are changed by code that works out the names as it runs. */
  dynamicGrants: boolean;
}

const count = (inside: string): number => {
  if (!inside.trim()) return 0;
  let depth = 0;
  const parts = [""];
  for (const c of inside) {
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    if (c === "," && depth === 0) parts.push(""); else parts[parts.length - 1] += c;
  }
  return parts.filter((p) => !/^\s*out\s/i.test(p)).length;
};

/** `f(int, text), public.g` as names with how many arguments each takes. */
function named(list: string): { name: string; args: number | null }[] {
  const out: { name: string; args: number | null }[] = [];
  let i = 0;
  const one = new RegExp(`\\s*,?\\s*${NAME}\\s*`, "y");
  while (i < list.length && out.length < 500) {
    one.lastIndex = i;
    const m = one.exec(list);
    if (!m) break;
    i = one.lastIndex;
    let args: number | null = null;
    if (list[i] === "(") {
      const inside = bracket(list, i);
      if (inside === null) break;
      args = count(inside);
      i += inside.length + 2;
    }
    const [schema, name] = splitName(m[1]);
    if (schema === "public") out.push({ name, args });
  }
  return out;
}

const string = (v: string) => /^\s*'((?:[^']|'')*)'/.exec(v)?.[1].replace(/''/g, "'") ?? null;

/** The values of one row, split on commas that are not inside a string or a bracket. */
function cells(row: string): string[] {
  const out = [""];
  let depth = 0;
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (c === "'") { const end = row.indexOf("'", i + 1); const stop = end < 0 ? row.length : end; out[out.length - 1] += row.slice(i, stop + 1); i = stop; continue; }
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    if (c === "," && depth === 0) out.push(""); else out[out.length - 1] += c;
  }
  return out.map((c) => c.trim());
}

export function readSqlExtras(files: ReadonlyMap<string, string>): SqlExtras {
  let functions: SqlFunction[] = [];
  const buckets = new Map<string, boolean>();
  let listing: ListPolicy[] = [];
  let dynamicGrants = false;
  const start = { everyone: true, anon: true };
  const pick = (list: string) => { const wanted = named(list); return functions.filter((f) => wanted.some((w) => w.name === f.name && (w.args === null || w.args === f.args))); };

  const run = (s: string, file: string) => {
    let m: RegExpExecArray | null;
    if ((m = new RegExp(`^create\\s+(?:or\\s+replace\\s+)?function\\s+${NAME}\\s*(?=\\()`, "i").exec(s))) {
      const [schema, name] = splitName(m[1]);
      if (schema !== "public") return;
      const argText = bracket(s, m[0].length);
      if (argText === null) return;
      const rest = s.slice(m[0].length + argText.length + 2);
      const quoted = /\$(\w*)\$([\s\S]*)\$\1\$/.exec(rest);
      const body = quoted?.[2] ?? /\bas\s+'([\s\S]*)'/i.exec(rest)?.[1] ?? /\b(?:begin\s+atomic|return)\b([\s\S]*)$/i.exec(rest)?.[1] ?? "";
      const head = quoted ? rest.slice(0, quoted.index) + " " + rest.slice(quoted.index + quoted[0].length) : rest;
      const args = count(argText);
      const before = functions.find((f) => f.name === name && f.args === args);
      functions = functions.filter((f) => f !== before);
      functions.push({ name, args, file, argText, body: uncommented(body), returns: (/\breturns\s+([\w.]+(?:\s+\w+)?)/i.exec(head)?.[1] ?? "").toLowerCase(),
        definer: /\bsecurity\s+definer\b/i.test(head), searchPath: /\bset\s+"?search_path"?\s*(?:=|to\b|from\b)/i.test(head),
        // Replacing a function keeps who may call it.
        everyone: before?.everyone ?? start.everyone, anon: before?.anon ?? start.anon });
    } else if ((m = new RegExp(`^alter\\s+(?:function|routine)\\s+(${NAME}\\s*(?:\\([^)]*\\))?)([\\s\\S]*)$`, "i").exec(s))) {
      const how = m[3];
      for (const f of pick(m[1])) {
        if (/\bsecurity\s+invoker\b/i.test(how)) f.definer = false;
        if (/\bsecurity\s+definer\b/i.test(how)) f.definer = true;
        if (/\bset\s+"?search_path\b/i.test(how)) f.searchPath = true;
        const to = new RegExp(`\\brename\\s+to\\s+(${ID})`, "i").exec(how)?.[1];
        if (to) f.name = splitName(to)[1];
        if (/\bset\s+schema\s+(?!"?public\b)/i.test(how)) functions = functions.filter((x) => x !== f);
      }
    } else if ((m = /^drop\s+(?:function|routine)\s+(?:if\s+exists\s+)?([\s\S]+)$/i.exec(s))) {
      const gone = new Set(pick(m[1]));
      functions = functions.filter((f) => !gone.has(f));
    } else if ((m = /^(grant|revoke)\s+(?:grant\s+option\s+for\s+)?(?:all(?:\s+privileges)?|execute)\s+on\s+(all\s+)?(?:functions?|routines?)\s+([\s\S]+?)\s+(?:to|from)\s+([^()]+)$/i.exec(s))) {
      const give = m[1].toLowerCase() === "grant";
      const all = m[2] ? /^in\s+schema\s+[^;]*\bpublic\b/i.test(m[3]) : null;
      if (all === false) return;
      for (const f of all ? functions : pick(m[3])) {
        if (/\bpublic\b/i.test(m[4])) f.everyone = give;
        if (/\banon\b/i.test(m[4])) f.anon = give;
      }
    } else if ((m = /^alter\s+default\s+privileges\b([\s\S]*?)\b(grant|revoke)\s+(?:all(?:\s+privileges)?|execute)\s+on\s+(?:functions|routines)\s+(?:to|from)\s+([\s\S]+)$/i.exec(s))) {
      const give = m[2].toLowerCase() === "grant";
      const schema = /\bin\s+schema\s+([\s\S]+)$/i.exec(m[1])?.[1];
      if (schema && !/\bpublic\b/i.test(schema)) return;
      if (/\bpublic\b/i.test(m[3]) && (give || !schema)) start.everyone = give;
      if (/\banon\b/i.test(m[3])) start.anon = give;
    } else if ((m = /^insert\s+into\s+"?storage"?\s*\.\s*"?buckets"?\s*(?=\()/i.exec(s))) {
      const cols = bracket(s, m[0].length);
      const values = /\bvalues\s*(?=\()/i.exec(s);
      if (!cols || !values) return;
      const names = cols.split(",").map((c) => c.trim().replace(/"/g, "").toLowerCase());
      const id = names.indexOf("id");
      const open = names.indexOf("public");
      let at = values.index + values[0].length;
      for (let n = 0; n < 200 && s[at] === "("; n++) {
        const row = bracket(s, at);
        if (row === null) break;
        const v = cells(row);
        const bucket = string(v[id] ?? "");
        if (bucket) buckets.set(bucket, open >= 0 && /^true\b/i.test(v[open] ?? ""));
        at += row.length + 2;
        while (/[\s,]/.test(s[at] ?? "")) at++;
      }
    } else if ((m = /^update\s+"?storage"?\s*\.\s*"?buckets"?\s+set\s+([\s\S]*?)\bwhere\b([\s\S]+)$/i.exec(s))) {
      const to = /\bpublic"?\s*=\s*(true|false)\b/i.exec(m[1])?.[1];
      const bucket = /\b(?:id|name)\s*=\s*'([^']+)'/i.exec(m[2])?.[1];
      if (to && bucket) buckets.set(bucket, to.toLowerCase() === "true");
    } else if ((m = /^create\s+policy\s+("[^"]+"|\S+)\s+on\s+"?storage"?\s*\.\s*"?objects"?([\s\S]*)$/i.exec(s))) {
      const before = m[2].split(/\b(?:using|with\s+check)\s*\(/i)[0];
      if (/\bas\s+restrictive\b/i.test(before) || /\bfor\s+(?:insert|update|delete)\b/i.test(before)) return;
      const to = /\bto\s+([\s\S]+)$/i.exec(before)?.[1];
      if (to && !/\b(?:anon|authenticated|public)\b/i.test(to)) return;
      const using = clause(m[2], /\busing\s*\(/i);
      const only = using === null ? null : /^\(*\s*bucket_id\s*=\s*'([^']+)'(?:\s*::\s*\w+)?\s*\)*$/i.exec(using.trim())?.[1] ?? null;
      if (always(using) || only) listing.push({ name: m[1].replace(/^"|"$/g, ""), bucket: only });
    } else if ((m = /^drop\s+policy\s+(?:if\s+exists\s+)?("[^"]+"|\S+)\s+on\s+"?storage"?\s*\.\s*"?objects"?/i.exec(s))) {
      const name = m[1].replace(/^"|"$/g, "");
      listing = listing.filter((p) => p.name !== name);
    } else if (/^do\b/i.test(s)) {
      const body = /\$(\w*)\$([\s\S]*)\$\1\$/.exec(s)?.[2] ?? "";
      if (/\bexecute\b/i.test(body) && /\b(?:revoke|security\s+invoker)\b/i.test(body)) dynamicGrants = true;
      for (const inner of sqlStatements(body)) run(inner.replace(/^[\s\S]*?\b(?:begin|then|else|loop)\s+(?=(?:create|alter|drop|grant|revoke|insert|update)\b)/i, ""), file);
    }
  };
  for (const file of [...files.keys()].sort()) for (const s of sqlStatements(files.get(file)!)) run(s, file);
  return { functions, publicBuckets: [...buckets].filter(([, open]) => open).map(([b]) => b), listing, dynamicGrants };
}

const uncommented = (body: string) => body.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, " ");

/** Asks who is calling, in any of the ways Postgres and Supabase offer. */
const ASKS = /\bauth\s*\.\s*(?:uid|jwt|role|email)\s*\(|request\.(?:jwt|header|cookie)|\bcurrent_setting\s*\(|\b(?:session_user|current_user|current_role)\b/i;
/** The caller has to know something only the right person was sent. */
const GIVEN_SECRET = /\b\w*(?:token|secret|password|passcode|api_?key|otp|invite_?code|invitation_?code|access_?code|share_?(?:id|key|code)|signature|hash)\w*\b/i;

type Does = "dynamic" | "changes" | "adds" | "reads" | "nothing";
function does(body: string): Does {
  const code = body.replace(/'(?:[^']|'')*'/g, "''");
  if (/\bexecute\s+(?!on\b|function\b|procedure\b)(?:format\s*\(|[a-z_('])/i.test(code)) return "dynamic";
  // `for update` locks a row, `do update` belongs to an insert, `set n = n + 1` is a counter.
  const updates = [...code.matchAll(/\bupdate\s+(?:only\s+)?(?:"?\w+"?\s*\.\s*)?"?\w+"?(?:\s+(?:as\s+)?\w+)?\s+set\s+([^;]{0,600})/gi)];
  const counter = (set: string) => /^\s*"?(\w+)"?\s*=\s*(?:coalesce\s*\(\s*)?(?:\w+\.)?"?\1"?[^,;]{0,40}[+-]\s*(?:\d+|1)\b(?![^;]*?,\s*"?\w+"?\s*=(?!=))/i.test(set.split(/\bwhere\b/i)[0]);
  // The `http` and `pg_net` extensions: a request that changes something somewhere else.
  if (/\bhttp_(?:post|put|patch|delete)\s*\(/i.test(code) || (/\b(?:extensions|net)\s*\.\s*http\w*\s*\(/i.test(code) && /'(?:POST|PUT|PATCH|DELETE)'/i.test(body))) return "changes";
  if (/\bdelete\s+from\b|\btruncate\b/i.test(code) || updates.some((u) => !counter(u[1]))) return "changes";
  if (/\binsert\s+into\b/i.test(code) || updates.length > 0) return "adds";
  return /\bfrom\s+(?:only\s+)?(?!pg_|information_schema)"?[a-z_]/i.test(code) ? "reads" : "nothing";
}

const BASE = {
  functions: { category: CATEGORIES.SECURITY, checkKey: "supabase_public_functions", label: "Database functions check who is calling" },
  path: { category: CATEGORIES.SECURITY, checkKey: "supabase_function_search_path", label: "Database functions fix their search path" },
  listing: { category: CATEGORIES.SECURITY, checkKey: "supabase_bucket_listing", label: "Public storage does not hand out its file list" },
} as const;
const list = (all: string[], max = 4) => `${all.slice(0, max).join(", ")}${all.length > max ? ` and ${all.length - max} more` : ""}`;

/** Nothing when the project has no such functions or buckets: there is no question to answer. */
export function supabaseExtrasChecks(files: ReadonlyMap<string, string>, unread: number): PulseScanCheckInput[] {
  const sql = readSqlExtras(files);
  const out: PulseScanCheckInput[] = [];
  const unsure = unread > 0 || sql.dynamicGrants;
  const why = unread > 0 ? `${unread} SQL file${unread === 1 ? " was" : "s were"} not read` : "rights are changed by code that picks the names as it runs";

  // A trigger's function cannot be called by a person.
  const mine = sql.functions.filter((f) => f.definer && !/^(?:trigger|event_trigger)\b/.test(f.returns));
  if (mine.length > 0) {
    const byName = new Map(sql.functions.map((f) => [f.name.toLowerCase(), f]));
    const asks = (f: SqlFunction, deep = 2): boolean => ASKS.test(f.body) || (deep > 0 && [...f.body.matchAll(/\b([a-z_]\w*)\s*\(/gi)].some((c) => { const g = byName.get(c[1].toLowerCase()); return g !== undefined && g !== f && asks(g, deep - 1); }));
    const RANK: Does[] = ["nothing", "reads", "adds", "changes", "dynamic"];
    // A function that only calls another does what that one does.
    const effect = (f: SqlFunction, deep = 2): Does => {
      const all = [does(f.body), ...(deep > 0 ? [...f.body.matchAll(/\b([a-z_]\w*)\s*\(/gi)].map((c) => byName.get(c[1].toLowerCase())).filter((g): g is SqlFunction => g !== undefined && g !== f).map((g) => effect(g, deep - 1)) : [])];
      return all.reduce((a, b) => (RANK.indexOf(b) > RANK.indexOf(a) ? b : a));
    };
    const open = mine.filter((f) => (f.everyone || f.anon) && !asks(f) && !GIVEN_SECRET.test(f.argText)).map((f) => ({ f, does: effect(f) })).filter((x) => x.does !== "nothing");
    const worst = open.filter((x) => x.f.everyone && (x.does === "dynamic" || x.does === "changes"));
    const at = (some: typeof open) => some.slice(0, 6).map((x) => `${x.f.name} (${x.f.file})`).join(" · ");
    const names = (some: typeof open) => list(some.map((x) => `\`${x.f.name}\``));
    if (open.length === 0) {
      out.push(unread > 0 ? { ...BASE.functions, status: "INCONCLUSIVE", confidence: "LOW", detail: `Nothing was found in the SQL Pulse read, but ${why}.` }
        : { ...BASE.functions, status: "PASS", confidence: "MEDIUM", detail: `${mine.length === 1 ? "The one function that runs" : `All ${mine.length} functions that run`} with the database owner's rights either ask who is calling or cannot be called from outside.` });
    } else if (unsure) {
      out.push({ ...BASE.functions, status: "INCONCLUSIVE", confidence: "LOW", detail: `${names(open)} ${open.length === 1 ? "runs" : "run"} with the database owner's rights and nothing in ${open.length === 1 ? "it" : "them"} asks who is calling, but ${why}, so who may call ${open.length === 1 ? "it" : "them"} is not settled. Supabase's Security Advisor lists any that are open.`, evidence: at(open) });
    } else if (worst.length > 0) {
      const one = worst.length === 1;
      out.push({ ...BASE.functions, status: "FAIL", confidence: "HIGH", evidence: at(worst),
        detail: `Anyone with the public key, which is in your website by design, can call ${names(worst)}. ${one ? "It runs" : "They run"} with the database owner's rights, so the tables' own rules do not apply, and ${one ? "it changes" : "they change"} data${worst.some((x) => x.does === "dynamic") ? " or runs SQL put together on the spot" : ""} without asking who is calling.` });
    } else {
      const one = open.length === 1;
      const reads = open.every((x) => x.does === "reads");
      out.push({ ...BASE.functions, status: "WARN", confidence: "MEDIUM", evidence: at(open),
        detail: `${names(open)} ${one ? "runs" : "run"} with the database owner's rights, which skips the tables' own rules, and ${reads ? `${one ? "returns" : "return"} data` : `${one ? "adds or reads" : "add or read"} data`} without asking who is calling. ${open.some((x) => !x.f.everyone) ? "Access was taken from `public`, but older Supabase projects also give it to `anon` by name. " : ""}That is fine for something meant to be public, such as a contact form or a view counter.` });
    }
    const loose = sql.functions.filter((f) => f.definer && !f.searchPath);
    if (loose.length > 0) out.push({ ...BASE.path, status: unread > 0 ? "INCONCLUSIVE" : "WARN", confidence: "MEDIUM", evidence: loose.slice(0, 6).map((f) => `${f.name} (${f.file})`).join(" · "),
      detail: `${list(loose.map((f) => `\`${f.name}\``))} ${loose.length === 1 ? "runs" : "run"} with the database owner's rights but ${loose.length === 1 ? "does" : "do"} not say which schemas to look in.${unread > 0 ? ` A later file may fix it: ${why}.` : ""}` });
    else out.push({ ...BASE.path, status: unread > 0 ? "INCONCLUSIVE" : "PASS", confidence: "MEDIUM", detail: `Every function that runs with the database owner's rights says which schemas to look in${unread > 0 ? `, in the SQL Pulse read. ${why[0].toUpperCase()}${why.slice(1)}` : ""}.` });
  }

  if (sql.publicBuckets.length > 0) {
    const listed = sql.publicBuckets.flatMap((b) => { const p = sql.listing.find((x) => x.bucket === null || x.bucket === b); return p ? [{ b, p }] : []; });
    if (listed.length > 0) out.push({ ...BASE.listing, status: unread > 0 ? "INCONCLUSIVE" : "WARN", confidence: "HIGH", evidence: listed.slice(0, 5).map(({ b, p }) => `${b}: "${p.name}"`).join(" · "),
      detail: `The public ${listed.length === 1 ? "bucket" : "buckets"} ${list(listed.map(({ b }) => `\`${b}\``))} ${listed.length === 1 ? "has" : "have"} a rule that lets people list every file in ${listed.length === 1 ? "it" : "them"}. Files in a public bucket open by their address without that rule.${unread > 0 ? ` A later file may remove it: ${why}.` : ""}` });
    else out.push({ ...BASE.listing, status: unread > 0 ? "INCONCLUSIVE" : "PASS", confidence: "MEDIUM", detail: unread > 0 ? `No rule that lists a public bucket's files was found, but ${why}.` : "No rule in the committed SQL lets people list the files in a public bucket." });
  }
  return out;
}
