// Where a value from outside becomes part of something it should not: SQL text, a redirect,
// a server-side request, raw HTML, or a login decided by a token nobody checked.
//
// These are pattern rules on one file at a time, not dataflow. A wrong accusation costs more
// than a miss here (it is a FAIL in Security, and it can hold a launch), so each rule asks what
// lands in the gap and stays quiet when that is a list of placeholders, a constant, a number,
// an escaped value, or something the code looked at first.
//
// ⚠️ The text is a stranger's. Walks are single-pass and every repeat in a regex is bounded.

import { stripCStyleComments } from "./native-mobile";

const JS_LIKE = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i;
/** Declarations looked up per file, so a file of 10,000 queries stays cheap. */
const MAX_LOOKUPS = 60;

// ── What is being put in ─────────────────────────────────────────────────────

const LITERAL = /^(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`$]*`|-?\d+(?:\.\d+)?|true|false|null|None|undefined)$/;
/** A string that is nothing but placeholders: `"?"`, `'%s'`, `` `$${i + 1}` ``, `"(?, ?)"`. Never `'${name}'`. */
const PLACEHOLDER_TOKEN = /(["'`])[\s(]{0,4}(?:(?:\?|%s|\$(?:\d{1,3}|\$\{[^{}`]{0,60}\})?|:(?:[a-z_]{1,20}(?:\$\{[^{}`]{0,40}\})?|\$\{[^{}`]{0,40}\})|@p(?:\$\{[^{}`]{0,40}\})?)(?:::\w{1,20})?[\s),(]{0,4}){1,30}\1/;
const REPEATS = /\b(?:join|repeat|fill|implode|str_repeat|Repeat|Join|array_fill)\b/;
const NUMBER_OR_ESCAPE =
  /^(?:\((?:int|integer|float)\)|\+\s*[\w$]|(?:Number|parseInt|parseFloat|BigInt|int|float|len|count|intval|floatval|Math\.\w+|strconv\.Itoa|Integer\.\w+|Long\.\w+)\s*\(|(?:[\w$]+(?:\.|->|::)){0,4}(?:escape\w*|quote\w*|sanitize\w*|real_escape_string|mysqli_real_escape_string|pg_escape_\w+|esc_sql|prepare)\s*\()/i;
/** SQL built by the project's own helper: `getDateSQL(…)`, `versionIdSql`, `eventQuery`. */
const FRAGMENT = /^(?!(?:req|request)\b)(?:[\w$]+\.){0,3}[\w$]*(?:sql|query|clause|fragment|subselect|recordset|placeholders?)(?:\([\s\S]*\))?$/i;
const DATE = /^(?:[\w$]+\.){0,3}(?:format|to)[\w$]*(?:date|time|timestamp|iso)[\w$]*\(|\.(?:toISOString|getTime|toUnixInteger)\(\)$|^Date\.now\(\)/i;
/** An escape somewhere in the making of a list: `ids.map((id) => sqlQuoted(id)).join(', ')`. */
const ESCAPES_EACH = /\b(?:\w*(?:escape|quoted|sanitize)\w*|quote|quoteLiteral|quote_literal)\s*\(/i;
/** An unquoted call to a function of the project's own: what it gives back is not known here. */
const OWN_FUNCTION = /^(?!(?:get|read|input|prompt|arg|cookie|header|String|decodeURI))[a-z_$][\w$]*\(/;
/** Tools a developer runs by hand: nobody outside can reach them. */
const DEV_TOOL = /(?:^|\/)(?:scripts?|migrations?|seeds?|seeders?)\//i;
/** Names for a table, column or schema: SQL cannot take those as parameters, so they are written in. */
const IDENTIFIER_NAME = /(?:table|schema|column|col|field|prefix|database|sequence|view|index|direction|order|sort_?dir)(?:s|_?names?)?$/i;
const CONSTANT_NAME = /^(?:(?:self|this|[A-Z]\w*)(?:\.|->|::))?[A-Z][A-Z0-9_]*(?:(?:\.|\?\.)[\w$]+|\[[^\]\n]{1,80}\])*$/;
/** Straight from the person making the request, in any of the languages read. */
const FROM_REQUEST = /\b(?:req|request)(?:\.|->)(?:query|body|params|cookies|args|form|values|GET|POST|data|input|get|all|json|nextUrl)\b|\$_(?:GET|POST|REQUEST|COOKIE)\b|(?<![\w.$])params\[|\bsearchParams\b/;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The expression that starts here: to the first `;`, `,` or unmatched bracket at its own level. */
function expressionAt(text: string, from: number, stopAtPlus = false): string {
  let depth = 0;
  let quote = "";
  const end = Math.min(text.length, from + 500);
  for (let i = from; i < end; i++) {
    const ch = text[i];
    if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") { if (depth-- === 0) return text.slice(from, i).trim(); }
    else if (depth === 0 && (ch === ";" || ch === "," || (stopAtPlus && ch === "+"))) return text.slice(from, i).trim();
    // A line that ends at its own level is the end, unless the next one carries it on.
    else if (depth === 0 && ch === "\n" && !/^\s*(?:[.?:+|&]|\?\?)/.test(text.slice(i + 1, i + 60))) return text.slice(from, i).trim();
  }
  return text.slice(from, end).trim();
}

class FileFacts {
  private lookups = 0;
  private readonly seen = new Map<string, boolean>();
  constructor(readonly text: string) {}

  /** What a name is given in this file, everywhere it is given something. */
  private values(name: string, sigil: boolean): string[] {
    if (this.lookups++ > MAX_LOOKUPS) return [];
    const out: string[] = [];
    // Where a statement starts, so `WHERE id = ${id}` is not read as giving `id` a value.
    const start = sigil ? "(?<![\\w$>])\\$" : "(?:^|[;{(,]|\\b(?:const|let|var)\\s)[ \\t]{0,60}";
    const re = new RegExp(`${start}${escapeRe(name)}[ \\t]{0,4}(?::[^=\\n]{1,80})?=(?![=>~])[ \\t]{0,4}\\n?[ \\t]{0,40}`, "gm");
    for (let m = re.exec(this.text); m && out.length < 12; m = re.exec(this.text)) {
      const value = expressionAt(this.text, m.index + m[0].length);
      if (!/^['"]?\$\{/.test(value)) out.push(value);
    }
    return out;
  }

  /** `const SORTS = { newest: "created_at" }`: whatever is looked up in it was written here. */
  private isFixedList(name: string): boolean {
    if (/^[A-Z][A-Z0-9_]*$/.test(name)) return true;
    const v = this.values(name, false);
    return v.length > 0 && v.every((x) => /^(?:Object\.freeze\(\s*)?(?:[{[]|new\s+(?:Map|Set)\b|dict\(|array\()/.test(x) && !FROM_REQUEST.test(x));
  }

  /** Is it the visitor's own text, here or one assignment back? */
  fromRequest(expr: string): boolean {
    if (FROM_REQUEST.test(expr)) return true;
    const name = /^\s*([A-Za-z_$][\w$]*)\s*$/.exec(expr)?.[1];
    return name !== undefined && this.values(name, false).some((v) => FROM_REQUEST.test(v));
  }

  /** Can this expression not carry a stranger's text into the query? */
  safe(raw: string, depth = 0): boolean {
    const expr = raw.trim().replace(/^\((.*)\)$/, "$1").replace(/(?:!|\s+as\s+(?:const|string|number))$/, "").trim();
    if (expr === "" || LITERAL.test(expr)) return true;
    if (REPEATS.test(expr) && (PLACEHOLDER_TOKEN.test(expr) || /^[\w$.]{0,60}(?:placeholder|mark|ref|param|binding)s?\.join\(/i.test(expr))) return true;
    if (NUMBER_OR_ESCAPE.test(expr) || /\.(?:length|size|to_i|to_f|count)$/.test(expr)) return true;
    if (CONSTANT_NAME.test(expr) || DATE.test(expr) || ESCAPES_EACH.test(expr)) return true;
    if (depth > 3) return false;
    if (/^[\w$]{1,60}\(\s*[A-Z][A-Z0-9_]{0,60}\s*\)$/.test(expr)) return true;
    const either = /^[^?]{1,200}\?(?!\?|\.)\s*([^:?]{1,120}):\s*([^:?]{1,120})$/.exec(expr);
    if (either) return this.safe(either[1], depth + 1) && this.safe(either[2], depth + 1);
    const fallback = /^([^?|]{1,200})(?:\?\?|\|\|)\s*([^?|]{1,120})$/.exec(expr);
    if (fallback) return this.safe(fallback[1], depth + 1) && this.safe(fallback[2], depth + 1);
    const lookup = /^([A-Za-z_$][\w$]*)(?:\[[^\]\n]{1,80}\]|\.get\([^()\n]{1,80}\)|\.[\w$]{1,60})$/.exec(expr);
    if (lookup && this.isFixedList(lookup[1])) return true;
    if (FROM_REQUEST.test(expr)) return false;
    const last = /^\$?(?:[\w$]+(?:\??\.|->|::)){0,4}([A-Za-z_][\w$]*)$/.exec(expr);
    if (!last) return false;
    const name = last[1];
    if (/placeholder|question_?marks?$/i.test(name)) return true;
    if (last[0] !== name && last[0] !== `$${name}`) return IDENTIFIER_NAME.test(name);
    const cached = this.seen.get(name);
    if (cached !== undefined) return cached;
    this.seen.set(name, false);
    const n = escapeRe(name);
    const values = this.values(name, last[0].startsWith("$"));
    const checked = new RegExp(`\\b(?:includes|has|indexOf|in_array|contains|isAllowed\\w*|switch|assertAllowed\\w*|array_key_exists)\\s?\\(\\s*\\$?${n}\\b|(?<![\\w$])\\$?${n}\\s+(?:not\\s+in|in)\\s+[\\w([{]|(?:of|in)\\s+(?:[A-Z][A-Z0-9_]*|\\[\\s*["'])[^\\n]{0,200}\\b${n}\\b|(?:const|let|for)\\s+${n}\\s+(?:of|in)\\s+(?:[A-Z][A-Z0-9_]*\\b|[[(]\\s*["'])`).test(this.text);
    const answer = checked || (values.length > 0 ? values.every((v) => this.safe(v, depth + 1)) : false)
      || (IDENTIFIER_NAME.test(name) && !values.some((v) => FROM_REQUEST.test(v)));
    this.seen.set(name, answer);
    return answer;
  }
}

// ── SQL ──────────────────────────────────────────────────────────────────────

const STATEMENT = /\bSELECT\b[\s\S]{0,600}?\bFROM\b|\bINSERT\s{1,20}INTO\b|\bDELETE\s{1,20}FROM\b|\bUPDATE\b[\s\S]{0,200}?\bSET\b|\bVALUES\s{0,20}\(/i;
/** Where a value goes in a statement, just before the gap. */
/** One of those that is unmistakably a value, rather than a column list, a table or a fragment. */
const DATA_POINT = /(?:=\s{0,20}['"`]?|['"`]%?|\bIN\s{0,20}\(\s{0,20}|\bLIKE\s{0,20}['"`]?%?|\bVALUES\s{0,20}\([^()]{0,300})$/i;
const VALUE_POINT = /(?:=\s{0,20}['"`]?|\(\s{0,20}['"`]?|,\s{0,20}['"`]?|\bFROM\s{1,20}|\bINTO\s{1,20}|\bIN\s{0,20}\(\s{0,20}|\bLIKE\s{0,20}['"`]?%?|\bVALUES\s{0,20}\(\s{0,20}['"`]?)$/i;

interface Template { tag: string | null; literals: string[]; holes: string[] }

/**
 * Every template literal, with its tag. A tag (`sql`, `Prisma.sql`, `$queryRaw<User[]>`) sends
 * each `${…}` as a bound value; `return`, `await` and `=>` before a backtick are not tags.
 */
export function templateLiterals(text: string): Template[] {
  const out: Template[] = [];
  const closed = text.lastIndexOf("`");
  let unclosed = 0;
  const read = (at: number): number => {
    const literals: string[] = [];
    const holes: string[] = [];
    let part = "";
    const limit = Math.min(text.length, at + 6_000);
    let i = at + 1;
    for (; i < limit; i++) {
      if (text[i] === "\\") { part += text.slice(i, i + 2); i++; continue; }
      if (text[i] === "`") {
        literals.push(part);
        out.push({ tag: tagBefore(text, at), literals, holes });
        return i;
      }
      if (text[i] === "$" && text[i + 1] === "{") {
        let depth = 1;
        const from = i + 2;
        for (i = from; i < limit && depth > 0; i++) {
          if (text[i] === "{") depth++;
          else if (text[i] === "}") depth--;
          else if (text[i] === "'" || text[i] === '"') { const q = text.indexOf(text[i], i + 1); if (q > 0 && q < i + 200) i = q; }
          else if (text[i] === "`") { const inner = text.indexOf("`", i + 1); if (inner > 0 && inner < limit) i = inner; }
        }
        literals.push(part);
        part = "";
        holes.push(text.slice(from, i - 1));
        i--;
        continue;
      }
      part += text[i];
    }
    return at; // Not closed nearby: an apostrophe of another kind, not a template.
  };
  for (let i = 0; i < closed && out.length < 5_000; i++) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === "/") { const nl = text.indexOf("\n", i); if (nl < 0) break; i = nl; }
    else if (ch === "/" && text[i + 1] === "*") { const end = text.indexOf("*/", i + 2); if (end < 0) break; i = end + 1; }
    else if (ch === '"' || ch === "'") {
      for (let j = i + 1; j < text.length; j++) {
        if (text[j] === "\\") { j++; continue; }
        if (text[j] === "\n") break;
        if (text[j] === ch) { i = j; break; }
      }
    } else if (ch === "`") {
      const end = read(i);
      // Backticks that open nothing, hundreds of times over, is not a source file.
      if (end === i && ++unclosed > 300) break;
      i = end;
    }
  }
  return out;
}

function tagBefore(text: string, at: number): string | null {
  let end = at;
  while (end > 0 && /\s/.test(text[end - 1])) end--;
  if (text[end - 1] === ">") {
    if (text[end - 2] === "=") return null;
    // `$queryRaw<{ id: string; at: Date }[]>`: back over the type to the name.
    let depth = 0;
    let i = end - 1;
    for (; i > Math.max(0, end - 2_000); i--) {
      if (text[i] === ">" && text[i - 1] !== "=") depth++;
      else if (text[i] === "<" && --depth === 0) break;
    }
    end = i;
  }
  const m = /([\w$.]{1,80}|[)\]])$/.exec(text.slice(Math.max(0, end - 80), end));
  if (!m || /^(?:return|await|yield|case|typeof|in|of|default|else|throw|new|void)$/.test(m[1])) return null;
  return m[1];
}

/** Written as SQL is: keywords in capitals, or a text that opens with one. "Now delete from …" does neither. */
const SQL_STYLE = /\b(?:SELECT|INSERT|DELETE|UPDATE|VALUES)\b/;
const SQL_OPENING = /^[\s(;]{0,200}(?:--[^\n]{0,200}\s{0,40})?(?:select|insert|update|delete|with|merge|replace|explain|create|values|union|from|where|and|or|set|begin)\b/;
const looksLikeSql = (text: string) => STATEMENT.test(text) && !PROSE.test(text) && (SQL_STYLE.test(text) || SQL_OPENING.test(text));

/** "Select a file from …" is a sentence. */
const PROSE = /\b(?:select|delete|update|insert)\s{1,4}(?:an?|the|your|this|that|some|any|one|which|what|my|our)\b/i;

/** How SQL is put together from values in this file, or null. */
export function sqlFromValues(path: string, raw: string): string | null {
  if (DEV_TOOL.test(path)) return null;
  const facts = new FileFacts(raw);
  if (JS_LIKE.test(path) && raw.includes("`")) {
    for (const t of templateLiterals(raw)) {
      if (t.holes.length === 0) continue;
      if (t.tag) {
        // Tagged, so the values are bound, except one marked as raw text and taken from the request.
        if (t.holes.some((h) => /^\s*(?:Prisma\.raw|sql\.(?:raw|unsafe)|knex\.raw)\s*\(/.test(h) && FROM_REQUEST.test(h))) return "a raw fragment of a tagged template";
        continue;
      }
      let sofar = "";
      const whole = t.literals.join(" ? ").slice(0, 6_000);
      if (!looksLikeSql(whole)) continue;
      for (let i = 0; i < t.holes.length; i++) {
        sofar += t.literals[i];
        const before = sofar.slice(-320);
        const hole = t.holes[i].trim();
        const written = !/['"`]%?$/.test(before) && (FRAGMENT.test(hole) || OWN_FUNCTION.test(hole)) && !FROM_REQUEST.test(hole);
        if (!written && VALUE_POINT.test(before) && STATEMENT.test(sofar.slice(0, 6_000)) && !facts.safe(t.holes[i])
          // A column list, a table or a sub-query is SQL the code wrote, unless the request wrote it.
          && (DATA_POINT.test(before) || facts.fromRequest(t.holes[i]))) return "template literal";
        sofar += "?";
      }
    }
  }
  const text = stripCStyleComments(raw);
  for (const { re, name, args } of STRING_SQL) {
    re.lastIndex = 0;
    let looked = 0;
    for (let m = re.exec(text); m && looked++ < 200; m = re.exec(text)) {
      const at = m.index + m[0].length;
      if (PROSE.test(m[0])) continue;
      if (args) {
        const inside = callArguments(text, at);
        if (inside.length > 0 && inside.every((a) => facts.safe(a.replace(/^\w+\s*=\s*/, "")))) continue;
      } else if (facts.safe(expressionAt(text, at, true).replace(/["']{1,3}$/, ""))) continue;
      return name;
    }
  }
  if (/\.php$/i.test(path)) return phpSql(text, facts);
  if (/\.rb$/i.test(path)) return rubySql(text, facts);
  return null;
}

/** The arguments of a call whose bracket has just been opened. */
function callArguments(text: string, from: number): string[] {
  const out: string[] = [];
  let at = from;
  while (out.length < 20) {
    const e = expressionAt(text, at);
    if (e !== "") out.push(e);
    const next = text.indexOf(e, at) + e.length;
    const comma = /^\s{0,40},/.exec(text.slice(next, next + 60));
    if (!comma || e === "") break;
    at = next + comma[0].length;
    while (/\s/.test(text[at] ?? "")) at++;
  }
  return out;
}

const STRING_SQL: { re: RegExp; name: string; args?: boolean }[] = ['"', "'"].flatMap((q) => {
  const c = `[^${q}\\n]`;
  // One keyword is not SQL (`where`, `from` and `select` are ordinary words), so a statement's shape
  // is asked for, and the gap has to be where a value goes: prose breaks mid-sentence.
  const shape = `(?:\\bSELECT\\b${c}{0,200}?\\bFROM\\b|\\bINSERT\\s{1,20}INTO\\b|\\bDELETE\\s{1,20}FROM\\b|\\bUPDATE\\b${c}{0,200}?\\bSET\\b|\\bVALUES\\s{0,20}\\()`;
  const point = "(?:=\\s{0,20}['\"`]?|\\(\\s{0,20}['\"`]?|,\\s{0,20}['\"`]?|\\bFROM\\s{1,20}|\\bINTO\\s{1,20}|\\bIN\\s{0,20}\\(\\s{0,20}|\\bLIKE\\s{0,20}['\"`]?%?|\\bVALUES\\s{0,20}\\(\\s{0,20}['\"`]?)";
  const hole = "(?:%[sdif]|\\{\\d*\\}|\\{\\w+\\})";
  return [
    { re: new RegExp(`(?:^|[^A-Za-z0-9_])f${q}${c}{0,200}?${shape}${c}{0,200}?${point}\\{`, "gi"), name: "Python f-string" },
    { re: new RegExp(`${q}${c}{0,200}?${shape}${c}{0,200}?${hole}${c}{0,200}?${q}\\s*\\.\\s*format\\s*\\(`, "gi"), name: "str.format()", args: true },
    { re: new RegExp(`${q}${c}{0,200}?${shape}${c}{0,200}?${point}${q}\\s*\\+\\s*(?=\\w)`, "gi"), name: "string concatenation" },
    { re: new RegExp(`${q}${c}{0,200}?${shape}${c}{0,200}?${hole}${c}{0,200}?${q}\\s*%\\s*\\(?(?=\\w)`, "gi"), name: "%-formatting" },
  ];
});

const PHP_REQUEST = String.raw`\$_(?:GET|POST|REQUEST|COOKIE)\b|\$request->(?:input|get|query|post|all)?\b`;
/** The calls that send a string to the database as SQL. */
const PHP_CALL = /(?:\bDB::(?:select|selectOne|statement|insert|update|delete|unprepared|raw)|(?:->|::)(?:whereRaw|orWhereRaw|havingRaw|orderByRaw|selectRaw|groupByRaw|query|exec|unprepared)|\b(?:mysqli_query|mysqli_multi_query|pg_query)\s{0,4}\(\s{0,10}\$\w{1,40},|\bmysql_query)\s{0,4}\(?\s{0,40}(?="|')/g;

function phpSql(text: string, facts: FileFacts): string | null {
  // A statement joined to, or holding, something straight from the request.
  for (const q of ['"', "'"]) {
    const c = `[^${q}\\n]`;
    const joined = new RegExp(`${q}${c}{0,200}?(?:\\bSELECT\\b${c}{0,200}?\\bFROM\\b|\\bINSERT\\s{1,20}INTO\\b|\\bDELETE\\s{1,20}FROM\\b|\\bUPDATE\\b${c}{0,200}?\\bSET\\b)${c}{0,300}${q}\\s{0,20}\\.\\s{0,20}(?:${PHP_REQUEST})`, "i");
    if (joined.test(text)) return "string concatenation";
  }
  if (new RegExp(`"[^"\\n]{0,200}?(?:\\bSELECT\\b[^"\\n]{0,200}?\\bFROM\\b|\\bINSERT\\s{1,20}INTO\\b|\\bDELETE\\s{1,20}FROM\\b|\\bUPDATE\\b[^"\\n]{0,200}?\\bSET\\b)[^"\\n]{0,300}?\\{?(?:${PHP_REQUEST})`, "i").test(text)) return "a variable inside the string";
  PHP_CALL.lastIndex = 0;
  let looked = 0;
  for (let m = PHP_CALL.exec(text); m && looked++ < 200; m = PHP_CALL.exec(text)) {
    const at = m.index + m[0].length;
    const q = text[at];
    const end = text.indexOf(q, at + 1);
    if (end < 0 || end - at > 2_000) continue;
    const sql = text.slice(at + 1, end);
    if (q === '"') {
      for (const v of sql.matchAll(/\{?(\$\w{1,60}(?:->\w{1,60}|\[[^\]\n]{1,60}\])?)\}?/g)) {
        if (VALUE_POINT.test(sql.slice(Math.max(0, v.index - 80), v.index)) && !facts.safe(v[1])) return "a variable inside the string";
      }
    }
    // `whereRaw('email = ' . $email)`
    const after = /^\s{0,20}\.\s{0,20}(?=\$)/.exec(text.slice(end + 1, end + 60));
    if (after && VALUE_POINT.test(sql.slice(-80))) {
      const v = /^\$\w{1,60}(?:->\w{1,60}|\[[^\]\n]{1,60}\])?/.exec(text.slice(end + 1 + after[0].length, end + 200))?.[0];
      if (v && !facts.safe(v)) return "string concatenation";
    }
  }
  return null;
}

const RUBY_CALL = /\b(?:where|find_by_sql|having|order|reorder|pluck|joins|group|exists\?|delete_all|update_all|execute|exec_query|select_all|select_value|count_by_sql)\s{0,4}\(?\s{0,20}"([^"\n]{1,600})"/g;

function rubySql(text: string, facts: FileFacts): string | null {
  for (const m of text.matchAll(RUBY_CALL)) {
    for (const h of m[1].matchAll(/#\{([^{}]{1,200})\}/g)) {
      if (facts.safe(h[1]) || /\.(?:to_i|to_f|quoted_table_name|table_name)\b|\bquote\w*\(|sanitize_sql/.test(h[1])) continue;
      const before = m[1].slice(Math.max(0, h.index - 80), h.index);
      // Straight from the request anywhere, or any text put between quotes as a value.
      if (/\b(?:params|cookies)\[|\brequest\./.test(h[1]) || /(?:=|LIKE|IN\s?\()\s{0,10}'%?$/i.test(before)) return "a variable inside the string";
    }
  }
  return null;
}

// ── Redirects and server-side requests ───────────────────────────────────────

const REQ = "(?:req|request|ctx\\.req|ctx\\.request|c\\.req)";
/** One value a visitor chose, written out in full. Not the request's own address. */
const INPUT_VALUE = `(?:${REQ}\\.(?:query|body|params|cookies)\\b|request\\.(?:GET|POST|args|form|values|query_params|data)\\b|${REQ}\\.nextUrl\\.searchParams\\b|new URL\\(\\s*${REQ}\\.url\\s*\\)\\.searchParams\\b|(?<![\\w.$])params\\[|\\$_(?:GET|POST|REQUEST)\\[|\\$request->(?:input|query|get)\\()`;
/** The rest of an expression that only picks, defaults or casts that value. */
const PICK = String.raw`(?:\??\.(?:get|getAll|toString|trim)\([^()\n]{0,80}\)|\??\.[\w$]{1,60}|\??\[[^\]\n]{1,60}\]|\([^()\n]{0,60}\)|["'][^"'\n]{0,60}["']\s{0,4}(?:\]|\))|!|\s{0,4}(?:\?\?|\|\||\bor\b)\s{0,4}["'\x60][^"'\x60\n$]{0,80}["'\x60]|\s{1,4}as\s{1,4}\w{1,20}){0,8}`;

export type Sink = "redirect" | "request";
const SINK: Record<Sink, string> = {
  redirect: String.raw`(?:(?:redirect|location)\s{0,4}\(\s{0,40}(?:30\d\s{0,4},\s{0,4})?(?:new\s{1,4}URL\(\s{0,40})?|\bheader\(\s{0,4}["']Location:\s{0,4}["']\s{0,4}\.\s{0,4})`,
  // `repo.fetch(id)` and `queue.request(body)` are methods of the project's own.
  request: String.raw`(?:(?:(?<![\w$.])|\b(?:globalThis|window|self)\.)fetch|\baxios(?:\.(?:get|post|put|patch|delete|head|request))?|(?<![\w$.])got(?:\.(?:get|post))?|\brequests\.(?:get|post|put|patch|delete|head)|\bhttpx\.(?:get|post|stream)|\burlopen|\bfile_get_contents)\s{0,4}\(\s{0,40}(?:new\s{1,4}URL\(\s{0,40})?`,
};
/** `requests.request(...)` and Node's old `request(...)`: only for a value written straight in. */
const LOOSE_REQUEST = String.raw`(?:(?<![\w$.])|\brequests\.)request\s{0,4}\(\s{0,40}`;

/** Does anything between here and there look at the value, beyond asking whether it is set? */
function lookedAt(between: string, name: string): boolean {
  const n = escapeRe(name);
  const plain = new RegExp(`typeof\\s+${n}(?![\\w$])|(?:if|while)\\s*\\(\\s*!?${n}\\s*\\)|\\bif\\s+(?:not\\s+)?${n}\\s*:|![ ]?${n}(?![\\w$.([?])|\\b(?:console\\.\\w+|logger\\.\\w+|print)\\([^()\\n]{0,120}\\)`, "g");
  return new RegExp(`(?<![\\w$])${n}(?![\\w$])`).test(between.replace(plain, " "));
}

/** From a line to the end of the block it is in: the first line set further left. */
function restOfBlock(text: string, at: number): string {
  const lineStart = text.lastIndexOf("\n", at) + 1;
  const indent = /^[ \t]*/.exec(text.slice(lineStart, lineStart + 200))![0].length;
  const end = Math.min(text.length, at + 3_000);
  for (let i = text.indexOf("\n", at); i >= 0 && i < end; i = text.indexOf("\n", i + 1)) {
    const line = /^([ \t]*)(\S?)/.exec(text.slice(i + 1, i + 200))!;
    if (line[2] !== "" && line[1].length < indent) return text.slice(at, i);
  }
  return text.slice(at, end);
}

/**
 * Does a value the visitor chose become the target of a redirect or a server-side request here?
 * Straight in, or through one variable in the same block with nothing checking it on the way.
 */
export function inputReaches(raw: string, sink: Sink): boolean {
  const text = stripCStyleComments(raw);
  const flags = sink === "redirect" ? "gi" : "g";
  // `const { searchParams } = new URL(request.url)`, or `const url = new URL(req.url)`: the same values by another name.
  const own = new RegExp(`(?:\\{[^{}\\n]{0,80}\\bsearchParams\\b[^{}\\n]{0,80}\\}|\\b(\\w{1,40}))\\s{0,4}=\\s{0,4}(?:new URL\\(\\s{0,4}${REQ}\\.url\\b|${REQ}\\.nextUrl\\b)`, "g");
  const names = new Set<string>();
  for (const m of text.matchAll(own)) names.add(m[1] === undefined ? "searchParams" : m[1] === "searchParams" ? "searchParams" : `${m[1]}.searchParams`);
  const input = names.size > 0 ? `(?:${INPUT_VALUE}|(?<![\\w.$])(?:${[...names].slice(0, 5).map(escapeRe).join("|")})\\.get(?=\\())` : INPUT_VALUE;

  const sinks = sink === "request" ? `(?:${SINK.request}|${LOOSE_REQUEST})` : SINK.redirect;
  // Headers and the like are a target too when they are the whole of it.
  const extra = sink === "request" ? `|${REQ}\\.(?:headers\\.get\\b|json\\b)` : "";
  for (const m of text.matchAll(new RegExp(`${sinks}(${input}${extra})(${PICK})`, flags))) {
    const value = `${m[1]}${m[2]}`.replace(/\s*(?:\?\?|\|\||\bor\b).*$/, "").replace(/!$/, "");
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 80);
    // `redirect(params['next'].startsWith("/") ? … : …)`, or a value turned into something else.
    if (/^\s{0,10}(?:\?(?![?.])|===?|\.(?:startsWith|replace|match|test)|\+)/.test(after)) continue;
    if (!lookedAt(text.slice(Math.max(0, m.index - 600), m.index), value)) return true;
  }

  const assigned = new RegExp(`(?:(?:const|let|var)\\s{1,4})?(?:(?<![\\w$.])(\\$?[A-Za-z_]\\w{0,60})(?:\\s{0,4}:\\s{0,4}[\\w |]{1,40})?|\\{([^{}]{1,200})\\})\\s{0,4}=\\s{0,4}(?:await\\s{1,4})?(?:${input}|${REQ}\\.json\\(\\)|request\\.get_json\\(\\))(${PICK})[ \\t]{0,10}(?=[;\\n)]|$)`, "g");
  let looked = 0;
  for (const m of text.matchAll(assigned)) {
    if (looked++ > 100) break;
    const from = m.index + m[0].length;
    const block = restOfBlock(text, m.index).slice(m[0].length);
    const vars = m[1] ? [m[1]] : m[2].split(",").map((v) => /^\s*(?:\w+\s*:\s*)?([A-Za-z_]\w*)\s*(?:=[^=]*)?$/.exec(v)?.[1]).filter((v): v is string => Boolean(v));
    for (const name of vars.slice(0, 10)) {
      // A whole object (`const body = await req.json()`) reaches a sink by one of its fields.
      const field = m[1] ? "(?:\\??\\.\\w{1,40})?" : "";
      const hit = new RegExp(`${SINK[sink]}(?:String\\(\\s{0,4})?${escapeRe(name)}(${field})!?(?:\\s{1,4}as\\s{1,4}string)?\\s{0,20}[),;]`, flags === "gi" ? "i" : "").exec(block);
      if (hit && !lookedAt(text.slice(from, from + hit.index), name)) return true;
    }
  }
  return false;
}

// ── Tokens nobody checked ────────────────────────────────────────────────────

const DECODE = /(?:(?:const|let|var)\s{1,4}(\w{1,60}|\{[^{}\n]{1,160}\})(?:\s{0,4}:\s{0,4}[^=\n]{1,60})?\s{0,4}=\s{0,4}|(\b(?:req|request|ctx|c|res\.locals)\.user)\s{0,4}=\s{0,4})\(?\s{0,4}(?:(?:jwt|JWT|jsonwebtoken|jose)\.decode|jwtDecode|jwt_decode|decodeJwt|jose\.decodeJwt)(?:<[^<>\n]{1,60}>)?\(\s{0,4}([^\n;]{1,120})/g;
const VERIFIES = /\b(?:jwt|JWT|jsonwebtoken)\.verify\s*\(|\bjwtVerify\s*\(|\bverifyIdToken\s*\(|\bverifyJwt\w*\s*\(|\bverifyToken\s*\(|\bcompactVerify\s*\(|\bverifyAsync\s*\(|\bexpressjwt\s*\(/i;
const WHO = "(?:sub|userId|user_id|uid|id|email|role|roles|isAdmin|is_admin|user|username|tenantId|orgId)";

/**
 * `jwt.decode` in JavaScript reads a token without checking its signature. That is fine for an
 * expiry date or a key id; it is a way in when the result says who somebody is. An `id_token`
 * straight from the provider's own answer is left alone.
 */
export function trustsUncheckedToken(path: string, raw: string): boolean {
  if (!JS_LIKE.test(path) || !/decode/i.test(raw)) return false;
  const text = stripCStyleComments(raw);
  if (VERIFIES.test(text) || !/authorization|cookies?\b|headers\b|\breq(?:uest)?\b/i.test(text)) return false;
  // In the browser it only decides what to show.
  if (/^\s*["']use client["']/m.test(text.slice(0, 2_000)) || /\b(?:localStorage|sessionStorage|document\.cookie|useState|useEffect)\b/.test(text)) return false;
  for (const m of text.matchAll(DECODE)) {
    if (/id_?token|complete\s*:\s*true/i.test(m[3])) continue;
    if (m[2]) return true;
    const block = restOfBlock(text, m.index);
    if (m[1].startsWith("{")) { if (new RegExp(`\\b${WHO}\\b`).test(m[1])) return true; continue; }
    const n = escapeRe(m[1]);
    if (new RegExp(`\\b(?:req|request|ctx|c)\\.user\\s*=\\s*${n}\\b|\\b${n}(?:\\s+as\\s+\\w+\\))?[?!]?\\.${WHO}\\b|\\{[^{}\\n]{0,120}\\b${WHO}\\b[^{}\\n]{0,120}\\}\\s*=\\s*${n}\\b`).test(block)) return true;
  }
  return false;
}

// ── Vue ──────────────────────────────────────────────────────────────────────

/** Each `v-html`, and whether what it shows can only be the project's own text. */
export function vueHtmlSites(raw: string): { safe: number; unsafe: number } {
  const out = { safe: 0, unsafe: 0 };
  if (!raw.includes("v-html")) return out;
  const text = raw.replace(/<!--(?:[^-]|-(?!->))*-->/g, " ");
  for (const m of text.matchAll(/\sv-html\s{0,4}=\s{0,4}(?:"([^"]{1,400})"|'([^']{1,400})')/g)) {
    const value = (m[1] ?? m[2]).trim();
    const name = /^([A-Za-z_$][\w$]*)(?:\(.*\))?$/.exec(value)?.[1];
    const given = name ? declared(text, name) : null;
    const clean = LITERAL.test(value) || /sanitiz|purify|escapeHtml|^\$?t\(\s*["']/i.test(value) || (given !== null && (LITERAL.test(given) || /sanitiz|purify|escapeHtml/i.test(given)));
    if (clean) out.safe++;
    else out.unsafe++;
  }
  return out;
}

/** What a name in the component's script is: a const, a computed, or a method. */
function declared(text: string, name: string): string | null {
  const m = new RegExp(`(?:const|let|var|function)\\s+${escapeRe(name)}\\b\\s*(?:=\\s*)?|^\\s*${escapeRe(name)}\\s*(?=\\([^()\\n]{0,80}\\)\\s*\\{)`, "m").exec(text);
  return m ? expressionAt(text, m.index + m[0].length) : null;
}
