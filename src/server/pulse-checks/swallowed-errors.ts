/**
 * A save that can fail without anyone finding out: `try { await db.order.create(…) } catch {}`,
 * and the page says "Saved". PURE.
 *
 * Only an empty catch around something that matters is reported. A comment in it, or a word such as
 * "best effort" above it, means somebody decided it, and tidying up, counting and logging are
 * allowed to fail quietly.
 */
import { lexSource } from "@/server/code-health/structure";
import { closing } from "@/server/pulse-map/source-index";
import type { PulseScanCheckInput } from "@/types/pulse";
import { CATEGORIES } from "./categories";

const BASE = { category: CATEGORIES.CODE_QUALITY, checkKey: "save_errors_swallowed", label: "A save that fails is noticed" } as const;

type What = "save" | "payment" | "email";
export interface Swallowed { file: string; line: number; what: What }

const MAX_CODE = 400_000;
const SAID = "__said__;";
/** A comment as the first thing in the handler, or one just above that says it is on purpose. */
const markSaid = (source: string) => source
  .replace(/(\bcatch\b[^\n{]{0,80}\{|=>\s{0,5}\{)(\s{0,200}\/[/*])/g, `$1${SAID}$2`)
  .replace(/((?:best[- ]effort|non[- ]?(?:fatal|critical|blocking)|ignore|optional|fire[- ]and[- ]forget|don['’]?t (?:fail|block|care)|never (?:fail|block|throw)|not (?:fatal|critical|essential)|okay? (?:to|if))[^\n]{0,200}\n\s{0,80})(try\b)/gi, `$1${SAID}$2`);

const PAYMENT = /\bstripe\s*(?:\.\s*\w+\s*){1,4}\.\s*(?:create|update|cancel|capture|confirm|pay|finalizeInvoice)\s*\(|\b(?:paypal|braintree|square|gocardless)\w*\s*(?:\.\s*\w+\s*){1,4}\(/i;
const EMAIL = /\b(?:resend|sgMail|sendgrid|postmark|mailgun|transporter|mailer|ses)\w*\s*(?:\.\s*\w+\s*){0,3}\.\s*send\w*\s*\(|\bsendMail\s*\(/i;
const SAVE = /\b(?:prisma|db|tx|trx|database|knex|supabase\w*|client)\s*(?:\.\s*\w+\s*(?:\(\s*[\w$.\u0001\u0002]{0,60}\s*\)\s*)?){1,3}\.\s*(?:create|createMany|insert|insertMany|insertOne|update|updateMany|updateOne|upsert|save)\s*\(|\b(?:db|tx|trx|database)\s*\.\s*(?:insert|update)\s*\(|\bawait\s+[\w$]{1,60}\.save\s*\(\s*\)/;
/** Written on a promise, `.catch(() => {})` is always somebody's choice, and on an update it is nearly always a stamp. */
const ADDS = /\.\s*(?:create|createMany|insert|insertMany|insertOne)\s*\(/;
const STAMP = /\b\w+(?:At|_at)\s*:\s*(?:new\s+Date|now\b|null)/;
const POST = /\bfetch\s*\([^;]{0,400}\bmethod\s*:\s*\u0001(\d+)\u0002/;
/** Work that is allowed to fail without a word. */
const MINOR = /log(?:s|ger|ging)?\b|\blog|analytic|track|audit|metric|telemetry|cache|session|presence|last_?(?:seen|used|active|login|access|viewed)|views?\b|count|heartbeat|clean|expire|activity|history|event|usage|ping|beacon|revalidate|prefetch|draft|preference|theme|locale|recent|progress|typing|read_?at|seen|dismiss|lock|status|error|fail/i;

function matters(block: string, strings: string[]): What | null {
  if (PAYMENT.test(block)) return "payment";
  const text = block.replace(/\u0001(\d+)\u0002/g, (_, n) => ` ${strings[Number(n)]?.slice(0, 80) ?? ""} `);
  if (MINOR.test(text) || STAMP.test(block)) return null;
  if (EMAIL.test(block)) return "email";
  if (SAVE.test(block)) return "save";
  const post = POST.exec(block);
  return post && /^(?:post|put|patch)$/i.test(strings[Number(post[1])] ?? "") ? "save" : null;
}

const lineAt = (text: string, at: number) => { let n = 1; for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) n++; return n; };

function inJavaScript(file: string, source: string): Swallowed[] {
  if (!/\bcatch\b/.test(source)) return [];
  const { masked: code, strings } = lexSource(markSaid(source), /\.[cm]?tsx?$/.test(file) ? "typescript" : "javascript");
  const out: Swallowed[] = [];
  // The lexer drops comments, so the line is found again in the source by which `catch` it is.
  const places = [...source.matchAll(/\bcatch\b/g)].map((m) => m.index);
  const words = [...code.matchAll(/\bcatch\b/g)].map((m) => m.index);
  const line = (at: number) => { const n = words.indexOf(at); return places.length === words.length && n >= 0 ? lineAt(source, places[n]) : 0; };

  for (const m of code.matchAll(/\btry\s*\{/g)) {
    if (code.slice(Math.max(0, m.index - 20), m.index).includes(SAID)) continue;
    const end = closing(code, m.index + m[0].length - 1);
    if (end < 0) continue;
    const handler = /^\s*catch\s*(?:\(\s*[\w$]*\s*(?::\s*\w+\s*)?\)\s*)?\{[\s;]*\}/.exec(code.slice(end, end + 200));
    if (!handler) continue;
    const block = code.slice(m.index + m[0].length, end - 1);
    // Leaving on success, or noting it in a variable, means the code after it knows about the failure.
    if (/\b(?:return|break|continue)\b/.test(block) || /(?:^|[;\n])\s*[\w$.]+\s*=\s*[^=][^;]*;?\s*$/.test(block)) continue;
    const what = matters(block, strings);
    if (what) out.push({ file, line: line(end + handler[0].indexOf("catch")), what });
  }
  for (const m of code.matchAll(/\.\s*catch\s*\(\s*(?:async\s+)?(?:\(\s*[\w$]*\s*\)|[\w$]+)\s*=>\s*(?:\{[\s;]*\}|null|undefined)\s*\)/g)) {
    // Back to the start of the statement: the first `;`, or a bracket that this call sits inside.
    let depth = 0;
    let from = m.index;
    while (from > 0 && m.index - from < 3_000) {
      const c = code[from - 1];
      if (c === ")" || c === "]" || c === "}") { if (depth === 0 && c === "}") break; depth++; }
      else if (c === "(" || c === "[" || c === "{") { if (depth === 0) break; depth--; }
      else if (depth === 0 && c === ";") break;
      from--;
    }
    const before = code.slice(from, m.index);
    const start = before.search(/\bawait\s/);
    // The value is kept (`const x = await …catch(() => null)`), so an empty one is seen later.
    if (start < 0 || /[=:?(,]\s*$|\breturn\s*$|=>\s*$/.test(before.slice(0, start)) || /^[^;]{0,3}[)\]?.]/.test(code.slice(m.index + m[0].length))) continue;
    const what = matters(before.slice(start), strings);
    if (what === "save" && SAVE.test(before) && !ADDS.test(before)) continue;
    if (what) out.push({ file, line: line(m.index + m[0].indexOf("catch")), what });
  }
  return out;
}

const PY = { payment: /\bstripe\.\w+(?:\.\w+){0,3}\.(?:create|modify|cancel|capture|confirm)\(/, email: /\bsend_mail\(|\bEmailMessage\(|\.send_message\(|\bsendmail\(/, save: /\b\w+\.save\(\s*\)|\bobjects\.(?:create|bulk_create|update_or_create)\(|\bsession\.(?:add|commit|execute)\(|\brequests\.(?:post|put|patch)\(/ };

function inPython(file: string, source: string): Swallowed[] {
  const lines = source.split("\n");
  const out: Swallowed[] = [];
  const indent = (l: string) => l.length - l.trimStart().length;
  for (let i = 1; i < lines.length - 1; i++) {
    if (!/^\s*except(?:\s+(?:Exception|BaseException)(?:\s+as\s+\w+)?)?\s*:\s*$/.test(lines[i]) || !/^\s*pass\s*$/.test(lines[i + 1])) continue;
    let from = i - 1;
    while (from >= 0 && i - from < 200 && !(indent(lines[from]) === indent(lines[i]) && lines[from].trim() === "try:")) from--;
    const block = lines.slice(from + 1, i).join("\n");
    if (from < 0 || i - from >= 200 || /\b(?:return|break|continue)\b/.test(block)) continue;
    const what: What | null = PY.payment.test(block) ? "payment" : MINOR.test(block) ? null : PY.email.test(block) ? "email" : PY.save.test(block) ? "save" : null;
    if (what) out.push({ file, line: i + 1, what });
  }
  return out;
}

const SKIP = /(?:^|\/)(?:tests?|__tests__|e2e|cypress|playwright|scripts?|examples?|fixtures?|seeds?|migrations|stories|vendor|node_modules)\/|(?:^|[/._-])(?:test|spec|stories|seed)\.\w+$|\.min\.|\.d\.ts$/i;

/** How many files hold a save at all, so a clean answer can say what it is about. */
export function findSwallowed(files: ReadonlyMap<string, string>): { found: Swallowed[]; looked: number } {
  const found: Swallowed[] = [];
  let looked = 0;
  for (const [file, source] of files) {
    if (SKIP.test(file) || source.length > MAX_CODE) continue;
    const js = /\.[cm]?[jt]sx?$/.test(file);
    if (!js && !file.endsWith(".py")) continue;
    if (js ? /\.(?:create|insert|update|upsert|save|send\w*)\w*\s*\(|\bmethod\s*:/.test(source) : Object.values(PY).some((re) => re.test(source))) looked++;
    found.push(...(js ? inJavaScript(file, source) : inPython(file, source)));
  }
  return { found, looked };
}

const SAYS: Record<What, [string, string]> = { payment: ["a payment", "payments"], save: ["a save", "saves"], email: ["an email", "emails"] };

export function swallowedErrorsCheck(files: ReadonlyMap<string, string>, whole: boolean): PulseScanCheckInput | null {
  const { found, looked } = findSwallowed(files);
  if (found.length === 0) {
    if (looked === 0) return null;
    return whole ? { ...BASE, status: "PASS", confidence: "MEDIUM", detail: `No save, payment or email was found inside an empty \`catch\`, in the ${looked} file${looked === 1 ? "" : "s"} that make${looked === 1 ? "s" : ""} one.` }
      : { ...BASE, status: "INCONCLUSIVE", confidence: "LOW", detail: "None was found in the part of the code Pulse read, but the repository is too large to read all of it." };
  }
  // Worst first, which is the order of the table.
  const order = Object.keys(SAYS) as What[];
  found.sort((a, b) => order.indexOf(a.what) - order.indexOf(b.what));
  const parts = order.flatMap((w) => { const n = found.filter((f) => f.what === w).length; return n ? [n === 1 ? SAYS[w][0] : `${n} ${SAYS[w][1]}`] : []; });
  const said = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  return { ...BASE, status: "WARN", confidence: "MEDIUM", confidenceReason: "Found by reading the code. A failure noticed some other way, such as by checking the record afterwards, would not be seen.",
    detail: `${said[0].toUpperCase()}${said.slice(1)} can fail with nobody told: the error is caught and thrown away, and the code carries on as if it had worked.`,
    evidence: found.slice(0, 8).map((f) => `${f.file}${f.line ? `:${f.line}` : ""} (${f.what})`).join(" · ") + (found.length > 8 ? ` · and ${found.length - 8} more` : "") };
}
