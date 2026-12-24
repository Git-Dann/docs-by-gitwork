/**
 * Who can read and change each table of a Supabase project, worked out from its committed SQL.
 *
 * The public key is in the website by design, so a table is protected by its own row-level
 * security and nothing else. "RLS is enabled somewhere in the migrations" says nothing about the
 * one table it was forgotten on, so this replays the migrations in order, table by table: created,
 * dropped, renamed, RLS on or off, policies added and removed, access revoked.
 *
 * PURE. Not a SQL parser: it reads statements it knows and ignores the rest, and says so when
 * something it cannot follow (RLS switched on inside a loop, a file that was not read) could
 * change the answer.
 */
import { CATEGORIES } from "./categories";
import { NO_ROWS, readableTableIsPrivate } from "./vibe-security";
import type { PulseScanCheckInput } from "@/types/pulse";

export type PolicyCommand = "all" | "select" | "insert" | "update" | "delete";

export interface SqlPolicy {
  name: string;
  command: PolicyCommand;
  /** Lower case. Empty means everyone, which is what Postgres does when TO is left out. */
  roles: string[];
  using: string | null;
  check: string | null;
  restrictive: boolean;
}

export interface SqlTable {
  name: string;
  columns: string[];
  /** The file that created it, or first named it. */
  file: string;
  created: boolean;
  rls: boolean;
  /** Every right taken away from the public key. */
  closed: boolean;
  policies: SqlPolicy[];
}

export interface SqlAccess {
  tables: SqlTable[];
  /** RLS is switched on by code that works out the table names as it runs. */
  dynamicRls: boolean;
  /** Views in the public schema that read as their owner, so they skip the tables' rules. */
  ownerViews: { name: string; reads: string[] }[];
}

export const ID = String.raw`(?:"[^"]+"|[A-Za-z_][\w$]*)`;
export const NAME = String.raw`(${ID}(?:\s*\.\s*${ID})?)`;

/** `public.orders` and `"Orders"` as [schema, name]. Unquoted names fold to lower case, as Postgres does. */
export function splitName(raw: string): [string, string] {
  const parts = (raw.match(new RegExp(ID, "g")) ?? []).map((p) => (p.startsWith('"') ? p.slice(1, -1) : p.toLowerCase()));
  return parts.length > 1 ? [parts[0], parts[1]] : ["public", parts[0] ?? ""];
}

/** Statements, split on `;` outside strings, quoted names, comments and `$$` bodies. Comments are dropped. */
export function sqlStatements(sql: string): string[] {
  const out: string[] = [];
  let current = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "-" && sql[i + 1] === "-") {
      const end = sql.indexOf("\n", i);
      i = end < 0 ? sql.length : end;
    } else if (c === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? sql.length : end + 2;
      current += " ";
    } else if (c === "'" || c === '"') {
      let end = i + 1;
      while (end < sql.length && !(sql[end] === c && sql[end + 1] !== c)) end += sql[end] === c ? 2 : 1;
      current += sql.slice(i, end + 1);
      i = end + 1;
    } else if (c === "$") {
      const tag = /^\$(?:[A-Za-z_]\w*)?\$/.exec(sql.slice(i, i + 64))?.[0];
      const end = tag ? sql.indexOf(tag, i + tag.length) : -1;
      if (tag && end > 0) { current += sql.slice(i, end + tag.length); i = end + tag.length; }
      else { current += c; i++; }
    } else if (c === ";") {
      if (current.trim()) out.push(current.trim());
      current = "";
      i++;
    } else {
      current += c;
      i++;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** The text inside the bracket that opens at `from`, or null. */
export function bracket(text: string, from: number): string | null {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === "'") { const end = text.indexOf("'", i + 1); if (end < 0) return null; i = end; continue; }
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(from + 1, i);
  }
  return null;
}

function columnNames(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i <= body.length; i++) {
    if (body[i] === "(") depth++;
    else if (body[i] === ")") depth--;
    else if (i === body.length || (body[i] === "," && depth === 0)) { parts.push(body.slice(from, i).trim()); from = i + 1; }
  }
  return parts.flatMap((p) => {
    const m = new RegExp(`^(${ID})\\s`).exec(p);
    if (!m || /^(?:constraint|primary|foreign|unique|check|exclude|like)$/i.test(m[1])) return [];
    return [m[1].replace(/"/g, "")];
  });
}

export const clause = (statement: string, word: RegExp): string | null => {
  const m = word.exec(statement);
  return m ? bracket(statement, m.index + m[0].length - 1)?.trim() ?? null : null;
};

export function readSqlAccess(files: ReadonlyMap<string, string>): SqlAccess {
  const tables = new Map<string, SqlTable>();
  const views = new Map<string, { name: string; reads: string[]; closed: boolean }>();
  let dynamicRls = false;

  const touch = (raw: string, file: string): SqlTable | null => {
    const [schema, name] = splitName(raw);
    if (schema !== "public" || !name) return null;
    let t = tables.get(name);
    if (!t) tables.set(name, (t = { name, columns: [], file, created: false, rls: false, closed: false, policies: [] }));
    return t;
  };

  const run = (statement: string, file: string) => {
    let m: RegExpExecArray | null;
    if ((m = new RegExp(`^create\\s+(?:unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?${NAME}`, "i").exec(statement))) {
      const t = touch(m[1], file);
      if (!t) return;
      // `if not exists` on a table that is already there changes nothing.
      if (!t.created) { t.created = true; t.file = file; }
      const open = statement.indexOf("(", m[0].length);
      if (open > 0) t.columns = [...new Set([...t.columns, ...columnNames(bracket(statement, open) ?? "")])];
    } else if ((m = new RegExp(`^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${NAME}([\\s\\S]*)$`, "i").exec(statement))) {
      const t = touch(m[1], file);
      if (!t) return;
      const rest = m[2];
      if (/\benable\s+row\s+level\s+security\b/i.test(rest)) t.rls = true;
      if (/\bdisable\s+row\s+level\s+security\b/i.test(rest)) t.rls = false;
      for (const add of rest.matchAll(new RegExp(`\\badd\\s+(?:column\\s+)?(?:if\\s+not\\s+exists\\s+)?(${ID})\\s+\\w`, "gi"))) {
        if (!/^(?:constraint|primary|foreign|unique|check|column)$/i.test(add[1])) t.columns.push(add[1].replace(/"/g, ""));
      }
      const renamed = new RegExp(`^\\s*rename\\s+to\\s+(${ID})`, "i").exec(rest)?.[1];
      if (renamed) { tables.delete(t.name); t.name = splitName(renamed)[1]; tables.set(t.name, t); }
      if (/^\s*set\s+schema\s+(?!"?public\b)/i.test(rest)) tables.delete(t.name);
    } else if ((m = /^drop\s+table\s+(?:if\s+exists\s+)?([\s\S]+?)(?:\s+(?:cascade|restrict))?$/i.exec(statement))) {
      for (const raw of m[1].split(",")) { const [schema, name] = splitName(raw); if (schema === "public") tables.delete(name); }
    } else if ((m = new RegExp(`^create\\s+policy\\s+("[^"]+"|\\S+)\\s+on\\s+(?:table\\s+)?${NAME}([\\s\\S]*)$`, "i").exec(statement))) {
      const t = touch(m[2], file);
      if (!t) return;
      const rest = m[3];
      const beforeRules = rest.split(/\b(?:using|with\s+check)\s*\(/i)[0];
      const to = /\bto\s+([\s\S]+)$/i.exec(beforeRules)?.[1] ?? "";
      t.policies.push({
        name: m[1].replace(/^"|"$/g, ""),
        command: (/\bfor\s+(all|select|insert|update|delete)\b/i.exec(beforeRules)?.[1].toLowerCase() ?? "all") as PolicyCommand,
        roles: to.split(",").map((r) => r.trim().replace(/"/g, "").toLowerCase()).filter((r) => r && r !== "public"),
        using: clause(rest, /\busing\s*\(/i),
        check: clause(rest, /\bwith\s+check\s*\(/i),
        restrictive: /\bas\s+restrictive\b/i.test(beforeRules),
      });
    } else if ((m = new RegExp(`^alter\\s+policy\\s+("[^"]+"|\\S+)\\s+on\\s+${NAME}([\\s\\S]*)$`, "i").exec(statement))) {
      const name = m[1].replace(/^"|"$/g, "");
      const p = touch(m[2], file)?.policies.find((x) => x.name === name);
      if (!p) return;
      const to = /\bto\s+([\s\S]+)$/i.exec(m[3].split(/\b(?:using|with\s+check|rename)\b/i)[0])?.[1];
      if (to) p.roles = to.split(",").map((r) => r.trim().replace(/"/g, "").toLowerCase()).filter((r) => r && r !== "public");
      p.using = clause(m[3], /\busing\s*\(/i) ?? p.using;
      p.check = clause(m[3], /\bwith\s+check\s*\(/i) ?? p.check;
    } else if ((m = new RegExp(`^drop\\s+policy\\s+(?:if\\s+exists\\s+)?("[^"]+"|\\S+)\\s+on\\s+${NAME}`, "i").exec(statement))) {
      const name = m[1].replace(/^"|"$/g, "");
      const t = touch(m[2], file);
      if (t) t.policies = t.policies.filter((p) => p.name !== name);
    } else if ((m = /^revoke\s+all\b[\s\S]*?\bon\s+([\s\S]+?)\s+from\s+([\s\S]+)$/i.exec(statement))) {
      // `authenticated` matters as much: anyone can usually sign up.
      if (!/\banon\b/i.test(m[2]) || !/\bauthenticated\b/i.test(m[2])) return;
      if (/^all\s+tables\s+in\s+schema\s+"?public\b/i.test(m[1])) { for (const t of tables.values()) t.closed = true; for (const v of views.values()) v.closed = true; }
      else for (const raw of m[1].replace(/^table\s+/i, "").split(",")) {
        const [schema, name] = splitName(raw);
        if (schema !== "public") continue;
        const t = tables.get(name); if (t) t.closed = true;
        const v = views.get(name); if (v) v.closed = true;
      }
    } else if ((m = /^grant\b[\s\S]*?\bon\s+([\s\S]+?)\s+to\s+([\s\S]+)$/i.exec(statement))) {
      if (!/\b(?:anon|authenticated|public)\b/i.test(m[2])) return;
      if (/^all\s+tables\s+in\s+schema\s+"?public\b/i.test(m[1])) { for (const t of tables.values()) t.closed = false; for (const v of views.values()) v.closed = false; }
      else for (const raw of m[1].replace(/^table\s+/i, "").split(",")) {
        const t = tables.get(splitName(raw)[1]); if (t) t.closed = false;
      }
    } else if ((m = new RegExp(`^create\\s+(?:or\\s+replace\\s+)?view\\s+${NAME}([\\s\\S]*)$`, "i").exec(statement))) {
      const [schema, name] = splitName(m[1]);
      if (schema !== "public") return;
      const head = m[2].split(/\bas\b/i)[0];
      if (/security_invoker\s*(?:=\s*'?(?:on|true|1)'?)?\s*[,)]/i.test(head)) { views.delete(name); return; }
      const reads = [...m[2].matchAll(new RegExp(`\\b(?:from|join)\\s+${NAME}`, "gi"))].map((r) => splitName(r[1])).filter(([s]) => s === "public").map(([, n]) => n);
      views.set(name, { name, reads: [...new Set(reads)], closed: false });
    } else if ((m = new RegExp(`^alter\\s+view\\s+(?:if\\s+exists\\s+)?${NAME}[\\s\\S]*\\bsecurity_invoker\\s*(?:=\\s*'?(?:on|true|1)'?)?\\s*[,)]`, "i").exec(statement))) {
      views.delete(splitName(m[1])[1]);
    } else if ((m = /^drop\s+view\s+(?:if\s+exists\s+)?([\s\S]+?)(?:\s+(?:cascade|restrict))?$/i.exec(statement))) {
      for (const raw of m[1].split(",")) views.delete(splitName(raw)[1]);
    } else if (/^do\b/i.test(statement)) {
      const body = /\$(\w*)\$([\s\S]*)\$\1\$/.exec(statement)?.[2] ?? "";
      if (/\bexecute\b[\s\S]*?row\s+level\s+security/i.test(body)) dynamicRls = true;
      // `BEGIN CREATE POLICY …; EXCEPTION …` hides the statement behind the block's own words.
      for (const inner of sqlStatements(body)) run(inner.replace(/^[\s\S]*?\b(?:begin|then|else|loop)\s+(?=(?:create|alter|drop|grant|revoke)\b)/i, ""), file);
    } else if (/^create\s+(?:or\s+replace\s+)?function\b/i.test(statement) && /\bevent_trigger\b/i.test(statement) && /row\s+level\s+security/i.test(statement)) {
      dynamicRls = true;
    }
  };

  for (const file of [...files.keys()].sort()) for (const s of sqlStatements(files.get(file)!)) run(s, file);
  return {
    tables: [...tables.values()],
    dynamicRls,
    ownerViews: [...views.values()].filter((v) => !v.closed && v.reads.some((r) => tables.get(r)?.rls)).map(({ name, reads }) => ({ name, reads })),
  };
}

export const always = (expression: string | null) => expression !== null && /^\(*\s*(?:true|1\s*=\s*1)\s*\)*$/i.test(expression);
const forStrangers = (p: SqlPolicy) => p.roles.length === 0 || p.roles.includes("anon");
const forAnyUser = (p: SqlPolicy) => forStrangers(p) || p.roles.includes("authenticated");
/** Rights a policy gives over rows that already exist, when its rule is "always yes". */
const changesAnything = (p: SqlPolicy) => !p.restrictive && (p.command === "all" || p.command === "update" || p.command === "delete") && always(p.using);
/** A user can edit their own `user_metadata`, so a rule that trusts it can be talked round. */
const trustsUserMetadata = (p: SqlPolicy) => /user_meta_?data/i.test(`${p.using ?? ""} ${p.check ?? ""}`);

const PREFIX = "Protected by row-level security: ";
const names = (list: string[], max = 5) => `${list.slice(0, max).join(", ")}${list.length > max ? ` and ${list.length - max} more` : ""}`;

export function supabaseSqlCheck(args: {
  files: ReadonlyMap<string, string>;
  /** SQL files in the repository that were not read. */
  unread: number;
  /** Tables the app's own code asks Supabase for. */
  usedByApp: ReadonlySet<string>;
}): PulseScanCheckInput {
  const base = { category: CATEGORIES.SECURITY, checkKey: "web_supabase_rls_migrations", label: "Row-level security is enabled in migrations" } as const;
  const { tables, dynamicRls, ownerViews } = readSqlAccess(args.files);
  const open = tables.filter((t) => !t.closed);
  const exposed = open.filter((t) => t.created && !t.rls);
  // SQL outside `supabase/` may belong to another database (Prisma on Neon, Supabase only for sign-in).
  const surely = exposed.filter((t) => /(?:^|\/)supabase\//i.test(t.file) || args.usedByApp.has(t.name));
  const live = open.filter((t) => t.rls);
  const at = (t: SqlTable) => `${t.name} (${t.file})`;

  if (exposed.length > 0 && !dynamicRls && args.unread === 0) {
    const some = surely.length > 0 ? surely : exposed;
    const one = some.length === 1;
    return {
      ...base,
      status: surely.length > 0 ? "FAIL" : "WARN",
      confidence: surely.length > 0 ? "HIGH" : "MEDIUM",
      detail: `${names(some.map((t) => t.name))} ${one ? "is" : "are"} created without row-level security${live.length > 0 ? `, while ${live.length} other table${live.length === 1 ? " has" : "s have"} it` : ""}. ` +
        (surely.length > 0
          ? "The public key is in your website by design, so on most Supabase projects anyone can read, change and delete every row in " + (one ? "it" : "them") + ". (Tables made since 30 October 2026 also need access granted first.)"
          : "If this database is your Supabase one, anyone with the public key can read and change " + (one ? "it" : "them") + "."),
      evidence: some.slice(0, 6).map(at).join(" · "),
    };
  }

  const wide = live.flatMap((t) => t.policies.filter((p) => changesAnything(p) && forStrangers(p)).map((p) => ({ t, p })));
  if (wide.length > 0) {
    const roleName = wide.find(({ p }) => /service.?role|admin/i.test(p.name));
    return {
      ...base,
      status: "FAIL",
      confidence: "HIGH",
      detail: `Row-level security is on, but a policy on ${names([...new Set(wide.map(({ t }) => t.name))])} says yes to everyone, so anyone with the public key can change or delete any row.` +
        (roleName ? ` "${roleName.p.name}" reads as if it is only for the server, but nothing in it says so. The service role skips these rules anyway, so delete the policy.` : ""),
      evidence: wide.slice(0, 5).map(({ t, p }) => `${t.name}: "${p.name}" (${p.command}, using true)`).join(" · "),
    };
  }

  const weak: string[] = [];
  const evidence: string[] = [];
  const say = (sentence: string, found: string[]) => { if (found.length > 0) { weak.push(sentence); evidence.push(...found.slice(0, 3)); } };
  const metadata = live.flatMap((t) => t.policies.filter(trustsUserMetadata).map((p) => `${t.name}: "${p.name}"`));
  say("A policy trusts `user_metadata`, which any signed-in person can edit for themselves. Use `app_metadata` or a table of roles.", metadata);
  const anyUserWrites = live.flatMap((t) => t.policies.filter((p) => changesAnything(p) && forAnyUser(p)).map((p) => `${t.name}: "${p.name}"`));
  say("A policy lets any signed-in person change or delete everybody's rows.", anyUserWrites);
  const readable = live.filter((t) => t.policies.some((p) => !p.restrictive && p.command === "select" && always(p.using) && forAnyUser(p)) &&
    readableTableIsPrivate(t.name, JSON.stringify([Object.fromEntries(t.columns.map((c) => [c, null]))])));
  say(`${names(readable.map((t) => t.name))} ${readable.length === 1 ? "looks" : "look"} private and can be read by ${readable.some((t) => t.policies.some((p) => p.command === "select" && always(p.using) && forStrangers(p))) ? "anyone" : "every signed-in person"}, because the rule for reading always says yes.`, readable.map((t) => `${t.name}: select using true`));
  say("A view reads its tables as their owner, which skips their rules. Add `with (security_invoker = on)`.", ownerViews.map((v) => `view ${v.name} reads ${v.reads.slice(0, 3).join(", ")}`));
  if (weak.length > 0) return { ...base, status: "WARN", confidence: "HIGH", detail: `Every table Pulse read has row-level security, but some rules are too open. ${weak.join(" ")}`, evidence: evidence.join(" · ") };

  if (exposed.length > 0) {
    return { ...base, status: "INCONCLUSIVE",
      detail: dynamicRls
        ? "Row-level security is switched on by code that picks the tables as it runs, so Pulse could not tell which ones it covers. Supabase's Security Advisor lists any it missed."
        : `${names(exposed.map((t) => t.name))} ${exposed.length === 1 ? "has" : "have"} no row-level security in the SQL Pulse read, but ${args.unread} SQL file${args.unread === 1 ? " was" : "s were"} not read. Supabase's Security Advisor lists any table without it.`,
      evidence: exposed.slice(0, 6).map(at).join(" · ") };
  }
  if (live.length === 0) return { ...base, status: "INCONCLUSIVE", detail: "The SQL in this repository creates no tables, so how the Supabase tables are protected is not established. Supabase's Security Advisor lists any without row-level security." };
  return { ...base, status: "PASS", confidence: "HIGH", detail: `Row-level security is on for ${live.length === 1 ? "the one table" : `all ${live.length} tables`} in the committed SQL, and no rule gives everyone the right to change rows.`, evidence: `${PREFIX}${live.map((t) => t.name).slice(0, 200).join(", ")}` };
}

const listAfter = (evidence: string | null | undefined, prefix: string): string[] | null => {
  const at = (evidence ?? "").indexOf(prefix);
  return at < 0 ? null : evidence!.slice(at + prefix.length).split(" · ")[0].split(", ").filter(Boolean);
};

/**
 * From outside, a protected table and an empty one give the same answer: no rows. With the code
 * scanned as well, the migrations say which it is. Returns the settled answer, or null.
 */
export function settleFromMigrations(live: PulseScanCheckInput, sql: PulseScanCheckInput): PulseScanCheckInput | null {
  if (live.status !== "INCONCLUSIVE" || sql.status !== "PASS") return null;
  const asked = listAfter(live.evidence, NO_ROWS);
  const guarded = new Set(listAfter(sql.evidence, PREFIX) ?? []);
  if (!asked || asked.length === 0 || !asked.every((t) => guarded.has(t))) return null;
  return { ...live, status: "PASS", confidence: "HIGH",
    detail: `${names(asked)} gave a stranger no rows on the live site, and the migrations switch row-level security on for ${asked.length === 1 ? "it" : "each of them"}. The two together settle it.` };
}
