/**
 * Who can call each address: for every API route, server action, tRPC procedure and Supabase edge
 * function, the check Pulse can see in front of it. Read from the code, never run, no AI.
 *
 * It follows the handler into the functions it calls, up to three steps, because a project's own
 * guard is a helper (`requireUser`) and the thing that makes it a guard is a step or two further in.
 * "No check seen" means exactly that. It is a list to read, not a verdict on any one line.
 */
import { escapeRegex } from "@/lib/escape-regex";
import type { MapGuard, MapRoute } from "@/types/pulse-map";
import { closing, SourceIndex, textsIn, type ParsedSource, type Ref } from "./source-index";
import { middlewareGuard, type MiddlewareAnswer } from "./middleware-guard";

type Found = Pick<MapGuard, "kind" | "by">;

// ── What counts as a check ────────────────────────────────────────────────────

/** Reading who is signed in, the way the common sign-in libraries do it. */
const READS_SESSION = [
  /\bgetServerSession\s*\(/, /\bunstable_getServerSession\s*\(/, /\bauth\s*\(\s*\)/, /\bauth\s*\.\s*(?:protect|api\s*\.\s*getSession|verifyIdToken|getUserIdentity)\b/,
  /\.\s*auth\s*\.\s*(?:getUser|getSession|getClaims|updateUser)\s*\(/, /\bcurrentUser\s*\(\s*\)/, /\bgetAuth\s*\(/, /\bgetToken\s*\(\s*\{/, /\bgetIronSession\b/, /\bgetKindeServerSession\b/,
  /\bjwt\s*\.\s*verify\s*\(/, /\bjwtVerify\s*(?:<[^<>()]{0,200}>)?\s*\(/, /\bverifyIdToken\s*\(/, /\bverifySessionCookie\s*\(/, /\bvalidateSession\w*\s*\(/, /\bpassport\s*\.\s*authenticate\s*\(/, /\bgetUserIdentity\s*\(/,
  /\breq(?:uest)?\s*\.\s*(?:isAuthenticated\s*\(|user\b|auth\b|session\b)/, /\b(?:ctx|context|c)\s*\.\s*(?:session|user|auth|userId)\b/, /\blocals\s*\.\s*(?:user|session|auth)\b/,
];
/** A name that says it checks who is asking, for a helper that comes from a library or could not be followed. */
const GUARD_NAME = new RegExp(
  "^(?:" +
    "(?:require|ensure|assert|enforce|must|check|verify|validate|with|is|has|can|get|protect|use)_?(?:Is|Has|Be|Api|Current|Valid|Server|Any|Super|Workspace|Org|Team|App|The|Page|Route|Active|Request|Effective|Mobile|Signed|Logged)*_?" +
      "(?:Auth(?:enticat\\w*|ori[sz]\\w*|ed\\w*|User|Session|Context|State)?|User|UserId|Session\\w*|Admin\\w*|SignedIn\\w*|SignIn|LoggedIn\\w*|Login|Logged|Permissions?|Roles?|Access|Owner\\w*|Member\\w*|Staff|Identity|Jwt|JWT|Authed\\w*|Authorized)(?:OrThrow|OrRedirect|Or401|FromRequest|FromHeaders)?" +
    "|auth(?:enticate\\w*|orize\\w*|Guard|Middleware|Required|Handler|ed|)|authenticated|loginRequired|login_required|requiresAuth|protected?Route|protect|getCurrentUser|get_current_\\w+|currentUserOrThrow|jwt|isLoggedInMiddleware" +
  ")$", "i");
/** Names the pattern above allows that say nothing about who is asking. */
const NOT_A_GUARD = /^(?:useSession|useAuth|useUser|useAuthed\w*|useLogin|hasAccess|getAccess|isUser|isMember|withUser|getUser|useAccess|useRoles?|usePermissions?|getRoles?|getPermissions?|getOwner|getMembers?|getSession|useStaff|getStaff|useAdmin|useMembers?)$/;

const CHECKS_SIGNATURE = /\bconstructEvent(?:Async)?\s*\(|\bverify\w*(?:Signature|Webhook|Hmac)\w*\s*\(|\bwebhooks?\s*\.\s*(?:verify|unwrap|construct\w*)\s*\(|\bnew\s+(?:\w+\s*\.\s*)?Webhook\s*\(|\b(?:validate|check|assert)\w*(?:Signature|Hmac)\w*\s*\(/i;
const HMAC = /\bcreateHmac\s*\(|\bsubtle\s*\.\s*(?:verify|sign|importKey)\s*\(/;
const READS_HEADER = /\bheaders?\s*(?:\(\s*\)\s*)?(?:\?\.|\.)?\s*(?:get\s*\(|\[)|\bheaders\s*\.\s*\w*(?:authorization|key|secret|token)|\bheader\s*\(/i;
const HEADER_NAME = /^(?:authorization|api[-_]?(?:key|secret|token)|x-[\w-]*(?:key|secret|token|auth)[\w-]*)$/i;
const COMPARES = /[!=]==?|\b(?:timingSafe\w*|safeCompare|constantTime\w*|safeEqual|compare\w*|includes|startsWith)\s*\(/;
const COOKIE_SESSION = /\bcookies\s*(?:\(\s*\))?\s*\)?\s*\.\s*get\s*\(\s*\u0001(\d+)\u0002/g;
const HUMAN_CHECK = /turnstile|captcha|honeypot/i;
const RATE_LIMIT = /rate_?limit/i;

/** Addresses that have to answer before anyone is signed in. */
const PUBLIC_WORDS = /^(?:auth|authenticate|login|log-in|logout|log-out|signin|sign-in|signout|sign-out|signup|sign-up|register|registration|session|sessions|password|passwords|forgot|forgot-password|reset|reset-password|magic-link|otp|verify|verify-email|verification|confirm|callback|oauth2?|sso|saml|openid|jwks\.json|jwks|token|refresh|refresh-token|well-known|\.well-known|health|healthz|healthcheck|health-check|heartbeat|livez|readyz|ping|status|ready|live|version|public|contact|contact-us|contact-form|newsletter|subscribe|unsubscribe|waitlist|wait-list|enquiry|enquiries|inquiry|lead|leads|csp-report|csp|report-uri|og|open-graph|robots\.txt|sitemap\.xml|feed|rss|embed|demo|nextauth)$/i;
/** The ones where somebody signs in, so reaching the session there is making one and not asking for one. */
const SIGN_IN_WORDS = /^(?:auth|authenticate|login|log-in|logout|log-out|signin|sign-in|signout|sign-out|signup|sign-up|register|password|forgot|forgot-password|reset|reset-password|magic-link|otp|verify-email|callback|oauth2?|sso|saml|nextauth)$/i;
const PUBLIC_ACTION = /^(?:sign_?(?:in|out|up)|log_?(?:in|out)|register|forgot|reset|requestPassword|sendMagic|verify(?:Email|Otp|Code|Password)|contact|submit(?:Contact|Enquiry|Inquiry|Feedback|Lead)|subscribe|unsubscribe|join(?:Waitlist|Newsletter)|create(?:Account|Lead|Enquiry)|authenticate|oauth)/i;
const HOOK_WORDS = /^(?:webhooks?|hooks?|[\w-]+-webhook)$/i;
const JOB_WORDS = /^(?:cron|crons|jobs?|tasks?-runner|scheduled|scheduler|workflows|qstash|inngest|trigger|workers?)$/i;
/** `/password-recovery`, `/verify-email-address`: the same words with others joined on. */
const PUBLIC_PART = /(?:^|[-_])(?:password|passcode|login|signup|signin|verify|unlock|recover|recovery|refresh-tokens?)(?:[-_]|$)/i;
/** A handler built by a service that signs what it sends, from that service's own library. */
const SENDER_LIBRARY = /^(?:@upstash\/(?:workflow|qstash)|inngest|svix|@trigger\.dev|standardwebhooks)(?:\/|$)/;
/** What it is given has to be a secret somebody was sent, or a password. */
const GIVEN_SECRET = /\{[^{}]{0,300}\b(?:token|password|passcode|inviteCode|accessCode|secret)\b[^{}]{0,300}\}\s*(?:=[^;\n>]{0,80}(?:\breq|body|json|input|parse|params|formData)|:\s*\{|\)\s*(?:=>|\{))/i;
const TOKEN_PARAM = /(?:^|\/):(?:\w*(?:token|secret|hash|signature)|key|code|shareId|share_id)(?=\/|$)/i;

const LOOKS_UP = /^(?:require|ensure|assert|resolve|check|verify|get|can|with)|access|viewer|writer|reader|user|session|auth|member/i;

const words = (path: string) => path.split("/").filter(Boolean);

// ── One handler ───────────────────────────────────────────────────────────────

export interface Handler {
  route: MapRoute;
  /** The method, or null when the file answers all of them. */
  method: string | null;
  /** Can change something. */
  writes: boolean;
  guard: Found;
  /** It has to be reachable without signing in, or somebody other than a person calls it. */
  exempt: boolean;
  /** `routes`, `actions` or `procedures`: a project guards each in its own way, so they are compared apart. */
  family: "routes" | "actions" | "procedures" | "functions";
  /** It reaches the database, another service or a person, so who calls it matters. */
  acts: boolean;
}

const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const READING_NAME = /^(?:get|fetch|list|load|search|find|read|check|is|has|count|query|preview|validate|export|download|calculate|estimate)(?=[A-Z_]|$)/;

/** A function's own name must not vouch for it, only what it does. */
const unnamed = (body: string, name: string) => body.replace(new RegExp(`(function\\s*\\*?\\s*|(?:const|let|var)\\s+)${escapeRegex(name)}(?![\\w$])`), "$1_");

class Reader {
  private memo = new Map<string, Found | null>();
  constructor(readonly index: SourceIndex) {}

  /** What this stretch of code itself checks. */
  direct(src: ParsedSource, code: string): Found | null {
    const strings = () => textsIn(src, code);
    for (const m of code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*(?:<[^<>()]{0,200}>)?\s*\(/g)) if (SENDER_LIBRARY.test(src.imported.get(m[1])?.spec ?? "")) return { kind: "signature", by: src.imported.get(m[1])!.spec };
    if (READS_SESSION.some((re) => re.test(code))) return { kind: "signin", by: null };
    for (const m of code.matchAll(COOKIE_SESSION)) if (/sess|auth|jwt|token|user/i.test(src.strings[Number(m[1])] ?? "")) return { kind: "signin", by: null };
    if (CHECKS_SIGNATURE.test(code) || (HMAC.test(code) && strings().some((s) => /signature/i.test(s)))) return { kind: "signature", by: null };
    // The secret is usually named inside a template: `Bearer ${process.env.CRON_SECRET}`.
    const named = `${code} ${strings().filter((t) => t.includes("${")).join(" ")}`;
    if (/\bCRON_\w*(?:SECRET|KEY|TOKEN)\b|\b\w*CRON_SECRET\b|\bcronSecret\b/.test(named) && COMPARES.test(code)) return { kind: "job", by: null };
    if (strings().some((s) => s === "x-vercel-cron" || s === "x-appengine-cron")) return { kind: "job", by: null };
    if (READS_HEADER.test(code) && COMPARES.test(code) && (strings().some((s) => HEADER_NAME.test(s)) || /headers\s*\.\s*authorization/i.test(code)) &&
      (/\b(?:env|config|settings)\b[\s\S]{0,60}(?:SECRET|KEY|TOKEN)/i.test(named) || /timingSafe|constantTime|safeEqual|safeCompare/.test(code))) return { kind: "key", by: null };
    return null;
  }

  /** Follow the functions a stretch of code calls or hands on, `steps` deep. */
  check(file: string, code: string, steps: number, open: Set<string> = new Set()): Found | null {
    const src = this.index.open(file);
    if (!src) return null;
    const own = this.direct(src, code);
    if (own) return own;
    let other: Found | null = null;
    const names = new Set<string>();
    for (const m of code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*(?:<[^<>()]{0,200}>)?\s*\(/g)) names.add(m[1]);
    for (const m of code.matchAll(/(?<=[(,[:=]\s*)([A-Za-z_$][\w$]*)(?=\s*(?:[,)\]};]|$))/g)) names.add(m[1]);
    for (const name of names) {
      if (/^(?:if|for|while|switch|return|function|async|await|catch|new|typeof|super|require|import|true|false|null|undefined)$/.test(name)) continue;
      const hit = this.byName(file, name, steps, open);
      if (hit?.kind === "signin") return { kind: "signin", by: name };
      if (hit && !other) other = { kind: hit.kind, by: name };
    }
    // `authService.requireUser(req)`: the method's name is all there is to go on.
    for (const m of code.matchAll(/([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
      if (GUARD_NAME.test(m[2]) && !NOT_A_GUARD.test(m[2]) && !/^(?:z|yup|validator|schema|console|Object|Array|JSON|res|response)$/.test(m[1])) return { kind: "signin", by: m[2] };
      if (src.imported.get(m[1])?.name === "*") {
        const target = this.index.exportOf(this.index.importedFile(file, src.imported.get(m[1])!.spec), m[2]);
        const hit = target && this.at(target, steps, open);
        if (hit?.kind === "signin") return { kind: "signin", by: m[2] };
        if (hit && !other) other = { kind: hit.kind, by: m[2] };
      }
    }
    return other;
  }

  private byName(file: string, name: string, steps: number, open: Set<string>): Found | null {
    const at = this.index.find(file, name);
    const hit = at ? this.at(at, steps, open) : null;
    if (hit) return hit;
    if (GUARD_NAME.test(name) && !NOT_A_GUARD.test(name)) return { kind: "signin", by: name };
    // A library's own checker, by name: `verifySignatureAppRouter` from Upstash, `Webhook` from svix.
    if (!at && /^verify\w*Signature\w*$/i.test(name)) return { kind: "signature", by: name };
    if (/cron/i.test(name) && /(?:auth|secret|verify|request|guard|check|assert|require)/i.test(name)) return { kind: "job", by: name };
    if (/^(?:require|validate|verify|check|assert|with|resolve|middleware)\w*(?:ApiKey|ApiSecret|SharedSecret|Bearer|IntakeToken|AccessToken|ShareToken)\w*$/i.test(name)) return { kind: "key", by: name };
    return null;
  }

  private at(ref: Ref, steps: number, open: Set<string>): Found | null {
    if (steps <= 0) return null;
    const key = `${steps}|${ref.file}|${ref.name}`;
    const had = this.memo.get(key);
    if (had !== undefined) return had;
    if (open.has(`${ref.file}|${ref.name}`)) return null;
    const body = this.index.open(ref.file)?.declared.get(ref.name);
    if (!body) return null;
    const inside = new Set(open).add(`${ref.file}|${ref.name}`);
    const hit = this.check(ref.file, unnamed(body, ref.name), steps - 1, inside);
    this.memo.set(key, hit);
    return hit;
  }
}

/** Without a sign-in check, what else says this address is meant to answer anyone? */
function meantFor(path: string, code: string, src: ParsedSource): { guard: Found; exempt: boolean } | null {
  const parts = words(path);
  if (parts.some((p) => HOOK_WORDS.test(p))) return { guard: { kind: "none", by: null }, exempt: true };
  if (parts.some((p) => JOB_WORDS.test(p))) return { guard: { kind: "none", by: null }, exempt: true };
  const param = TOKEN_PARAM.exec(path);
  if (param) return { guard: { kind: "key", by: `the ${param[0].replace(/^\//, "")} in its address` }, exempt: true };
  if (parts.some((p) => PUBLIC_WORDS.test(p) || PUBLIC_PART.test(p))) return { guard: { kind: "public", by: null }, exempt: true };
  if (HUMAN_CHECK.test(code) || textsIn(src, code).some((s) => s.length < 80 && HUMAN_CHECK.test(s))) return { guard: { kind: "public", by: "a form with a check against bots" }, exempt: true };
  if (GIVEN_SECRET.test(code)) return { guard: { kind: "key", by: "a token or password it is given" }, exempt: true };
  if (RATE_LIMIT.test(code)) return { guard: { kind: "none", by: null }, exempt: true };
  return null;
}

// ── Finding the handlers ──────────────────────────────────────────────────────

const METHOD_EXPORTS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const EDGE = /(?:^|\/)supabase\/functions\/([^/_.][^/]*)\/index\.[jt]s$/;
const CATCH_ALL = /\/(?:trpc|graphql)(?:\/|$)/i;

export interface RouteGuards {
  handlers: Handler[];
  /** Server actions, procedures and edge functions: callable, and not in the list of addresses. */
  extra: MapRoute[];
  /** Files with routes that could not be opened, so nothing is said about them. */
  unread: number;
}

export function readRouteGuards(api: MapRoute[], files: ReadonlyMap<string, string>, paths: readonly string[]): RouteGuards {
  const index = new SourceIndex(files, paths);
  const reader = new Reader(index);
  const gate = middlewareGuard(index, (file, code) => reader.check(file, code, 3)?.kind === "signin");
  const mounted = new Mounts(index, reader);
  const handlers: Handler[] = [];
  const extra: MapRoute[] = [];
  let unread = 0;

  const add = (route: MapRoute, method: string | null, writes: boolean, src: ParsedSource, body: string, covered?: MiddlewareAnswer, name = method) => {
    const code = name ? unnamed(body, name) : body;
    let found = reader.check(route.file, code, 3);
    let exempt = Boolean(found && found.kind !== "signin");
    if (!found && covered?.kind === "covered") found = { kind: "middleware", by: covered.file };
    if (!found && covered?.kind === "public") { found = { kind: "public", by: `listed as public in ${covered.file}` }; exempt = true; }
    const named = meantFor(route.path, code, src);
    // A link's own secret is what lets someone in. Work the handler sets off may meet a session far
    // inside it (a notification that asks who is signed in), and that is not a check on this caller.
    if (named?.guard.kind === "key" && found?.kind === "signin" && found.by && !GUARD_NAME.test(found.by) && !LOOKS_UP.test(found.by)) found = null;
    if (named && (!found || (found.kind === "public" && named.guard.kind === "key"))) { found = named.guard; exempt = true; }
    else if (found?.kind === "signin" && words(route.path).some((p) => SIGN_IN_WORDS.test(p))) {
      exempt = true;
      if (found.by && !GUARD_NAME.test(found.by)) found = { kind: "public", by: null };
    }
    // It hands over to code of the project's own that could not be found: say so, not "no check".
    const away = found ? undefined : [...code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]).find((n) => { const from = src.imported.get(n); return from && index.lost(route.file, from.spec); });
    if (away) found = { kind: "unclear", by: `${away}, which Pulse could not follow` };
    if (!found && covered?.kind === "unclear") found = { kind: "unclear", by: covered.file };
    handlers.push({ route, method, writes, guard: found ?? { kind: "none", by: null }, exempt, family: "routes", acts: ACTS.test(code) });
  };

  for (const route of api) {
    const src = index.open(route.file);
    if (!src) { if (/\.[cm]?[jt]sx?$/.test(route.file)) unread++; else if (route.file.endsWith(".py")) python(route, files.get(route.file), handlers); else if (route.file.endsWith(".php")) laravel(route, files.get(route.file), handlers); continue; }
    if (CATCH_ALL.test(route.path)) { handlers.push({ route, method: null, writes: false, guard: { kind: "unclear", by: "each operation behind it decides for itself" }, exempt: true, family: "routes", acts: true }); continue; }
    const covered = gate(route);
    const named = METHOD_EXPORTS.filter((m) => src.exported.has(m) || src.declared.has(m) || (src.stars.length > 0 && index.exportOf(route.file, m) !== null));
    if (named.length > 0) {
      for (const m of named) {
        const at = index.exportOf(route.file, m);
        const body = at && index.open(at.file)!.declared.get(at.name);
        // `export const { GET, POST } = handlers` from a sign-in library, or something not followed.
        if (!at || !body) { add(route, m, WRITE.has(m), src, ""); continue; }
        if (at.file !== route.file) {
          const there = { ...route, file: at.file };
          add(there, m, WRITE.has(m), index.open(at.file)!, body, covered);
          handlers[handlers.length - 1].route = route;
        } else add(route, m, WRITE.has(m), src, body, covered);
      }
      continue;
    }
    const inCode = mounted.handlersOf(route, src);
    if (inCode.length > 0) {
      for (const h of inCode) {
        add(route, h.method, WRITE.has(h.method), src, h.code, covered);
        const last = handlers[handlers.length - 1];
        if (last.guard.kind === "none" && h.before) last.guard = { kind: "middleware", by: h.before };
        // The work is in a controller Pulse did not follow, so it cannot say there is no check.
        else if (last.guard.kind === "none" && h.elsewhere) last.guard = { kind: "unclear", by: h.elsewhere };
      }
      continue;
    }
    const main = src.exported.get("default");
    const body = main && "local" in main ? src.declared.get(main.local) : src.declared.get("action") ?? src.declared.get("loader");
    // One function that answers every method: what it does with the method says whether it writes.
    const says = body ? textsIn(src, body).some((s) => WRITE.has(s)) : false;
    const verb = route.methods?.length === 1 ? route.methods[0] : null;
    const code = body ?? src.code;
    // `export default withAuth(handler)`: the handler is another declaration.
    add(route, verb, verb ? WRITE.has(verb) : says || src.declared.has("action"), src, code, covered);
  }

  for (const path of paths) {
    if (/(?:^|\/)(?:__tests__|tests?|node_modules|e2e)\/|\.(?:test|spec|stories|d)\.[jt]sx?$/.test(path)) continue;
    const text = files.get(path);
    const edge = EDGE.exec(path);
    if (edge && text !== undefined) {
      const src = index.open(path)!;
      const route: MapRoute = { path: `/functions/v1/${edge[1]}`, file: path, methods: null };
      extra.push(route);
      add(route, null, true, src, src.code);
      const last = handlers[handlers.length - 1];
      last.family = "functions";
      if (last.guard.kind === "none" && !switchedOff(files, path, edge[1])) { last.guard = { kind: "unclear", by: "Supabase asks for a valid key, but the site's own public key passes" }; last.exempt = true; }
      continue;
    }
    if (text === undefined || !/\.[cm]?[jt]sx?$/.test(path)) continue;
    if (/^\s*(?:\/\*[\s\S]{0,2000}?\*\/\s*)?["']use server["']/.test(text)) {
      const src = index.open(path)!;
      for (const [name, to] of src.exported) {
        const body = "local" in to ? src.declared.get(to.local) : null;
        if (!body || (!/\basync\b/.test(body) && !/[aA]ction\w*\s*[.(]/.test(body))) continue;
        const route: MapRoute = { path: `${name}()`, file: path, methods: ["ACTION"] };
        extra.push(route);
        const wrapped = /=\s*(?:\w*(?:auth|protected|private|secure|admin|user)\w*(?:Client|Action)\w*)\b/i.exec(body);
        add({ ...route, path: "/" }, "ACTION", !READING_NAME.test(name) && CHANGES.test(unnamed(body, name)), src, body, undefined, name);
        const last = handlers[handlers.length - 1];
        last.route = route;
        last.family = "actions";
        if (last.guard.kind !== "signin" && wrapped) { last.guard = { kind: "signin", by: wrapped[0].replace(/^=\s*/, "") }; last.exempt = false; }
        if (last.guard.kind === "none" && PUBLIC_ACTION.test(name)) { last.guard = { kind: "public", by: null }; last.exempt = true; }
      }
    } else if (/[pP]rocedure\b/.test(text) && /\brouter\s*\(|[rR]outer\s*\(\s*\{/.test(text)) {
      const src = index.open(path)!;
      const all = [...src.code.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*((?:t\s*\.\s*)?[A-Za-z_$]*[pP]rocedure)\b/g)];
      const area = path.split("/").pop()!.replace(/\.\w+$/, "").replace(/[.-]?router$/i, "");
      for (const [i, m] of all.entries()) {
        const code = src.code.slice(m.index, Math.min(all[i + 1]?.index ?? Infinity, m.index + 6_000));
        const kind = /\.\s*(mutation|query|subscription)\s*\(/.exec(code)?.[1];
        if (!kind) continue;
        const route: MapRoute = { path: `${area && area !== "index" ? `${area}.` : ""}${m[1]}`, file: path, methods: [kind.toUpperCase()] };
        extra.push(route);
        const plain = /^(?:maybe|optional)|^(?:public|base|open|anon\w*|unauth\w*|t\.)?procedure$/i.test(m[2].replace(/\s/g, ""));
        const own = plain ? reader.check(path, code.slice(m[0].length), 2) : null;
        const at = index.find(path, m[2]);
        const inner = at && reader.check(at.file, index.open(at.file)!.declared.get(at.name) ?? "", 3);
        const guard: Found = own?.kind === "signin" ? own
          : !plain && (inner?.kind === "signin" || /auth|protect|admin|private|user|member|owner|staff|org|team|secure|signed|logged|permission|role|session|enforce/i.test(m[2])) ? { kind: "signin", by: m[2] }
          : plain ? (PUBLIC_ACTION.test(m[1]) || TOKEN_WORD.test(m[1]) ? { kind: "public", by: m[2] } : { kind: "none", by: null }) : { kind: "unclear", by: m[2] };
        // `publicProcedure` is somebody writing down that anyone may call it, so it is never the odd one out.
        handlers.push({ route, method: kind.toUpperCase(), writes: kind === "mutation", guard, exempt: guard.kind !== "signin", family: "procedures", acts: true });
      }
    }
  }
  return { handlers, extra, unread };
}

const TOKEN_WORD = /token|invit/i;
const ACTS = /\.\s*(?:from|create|insert\w*|update\w*|upsert|delete\w*|save|destroy|execute|query|rpc|send\w*)\s*\(|\bfetch\s*\(|\b(?:prisma|db|supabase|stripe|openai|resend)\b|\b(?:create|insert|update|upsert|delete|remove|save|send|cancel|invite|publish|assign|charge|refund)[A-Z]\w*\s*\(/;
const CHANGES = /\.\s*(?:create|createMany|insert|insertOne|insertMany|update|updateMany|updateOne|upsert|delete|deleteMany|deleteOne|destroy|save|remove|set|add|send|execute|rpc|\$executeRaw)\w*\s*\(|\b(?:create|insert|update|upsert|delete|remove|save|send|cancel|invite|publish|archive|assign|add|set|charge|refund)[A-Z]\w*\s*\(/;

/** `verify_jwt = false` for this function in supabase/config.toml, or in its deploy command. */
function switchedOff(files: ReadonlyMap<string, string>, path: string, name: string): boolean {
  const config = files.get(path.replace(/functions\/[^/]+\/index\.[jt]s$/, "config.toml")) ?? "";
  const at = config.indexOf(`[functions.${name}]`);
  if (at < 0) return false;
  const block = config.slice(at + 1).split(/^\s*\[/m)[0];
  return /^\s*verify_jwt\s*=\s*false/m.test(block);
}

// ── Express, Fastify, Hono, Koa ───────────────────────────────────────────────

class Mounts {
  /** File → the guard put in front of everything in it by whoever mounts it. */
  private front: Map<string, { by: string; prefix: string | null }[]> | null = null;
  constructor(private index: SourceIndex, private reader: Reader) {}

  handlersOf(route: MapRoute, src: ParsedSource): { method: string; code: string; before: string | null; elsewhere: string | null }[] {
    const out: { method: string; code: string; before: string | null; elsewhere: string | null }[] = [];
    for (const m of src.code.matchAll(/\.\s*(get|post|put|patch|delete)\s*(?:<[^<>()]{0,200}>)?\s*\(\s*\u0001(\d+)\u0002/g)) {
      const verb = m[1].toUpperCase();
      if (src.strings[Number(m[2])] !== route.path || (route.methods && !route.methods.includes(verb))) continue;
      const open = src.code.indexOf("(", m.index);
      const end = closing(src.code, open);
      const code = src.code.slice(open, end < 0 ? open + 4_000 : end);
      const away = /,\s*([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\s*\)$/.exec(code);
      // One address is answered once or twice; a file that repeats it for ever is not a product.
      if (out.length >= 20) break;
      out.push({ method: verb, code, before: this.inFront(route, m.index), elsewhere: away ? `${away[1]}.${away[2]}` : null });
    }
    return out;
  }

  private inFront(route: MapRoute, at: number): string | null {
    this.front ??= this.read();
    for (const f of this.front.get(route.file) ?? []) if (!f.prefix || route.path.startsWith(f.prefix) || f.prefix === "mount") return f.by;
    for (const u of this.uses(route.file)) if (u.at < at && u.guard && (!u.prefix || route.path.startsWith(u.prefix))) return u.guard;
    return null;
  }

  private uses(file: string): { at: number; guard: string | null; prefix: string | null; names: string[] }[] {
    const src = this.index.open(file);
    if (!src) return [];
    return [...src.code.matchAll(/\.\s*(?:use|register|route|addHook|onBeforeHandle)\s*\(/g)].slice(0, 200).map((m) => {
      const open = m.index + m[0].length - 1;
      const end = closing(src.code, open);
      const code = src.code.slice(open, end < 0 ? open + 2_000 : end);
      const first = /^\(\s*\u0001(\d+)\u0002/.exec(code);
      const at = first ? src.strings[Number(first[1])] : null;
      const prefix = at?.startsWith("/") ? at.replace(/\/?\*.*$/, "") || null : null;
      const hit = /csrf|\bcors\s*\(|passport\s*\.\s*(?:initialize|session)|\bsession\s*\(|clerkMiddleware|errorHandler/.test(code) ? null : this.reader.check(file, code, 2);
      return { at: m.index, guard: hit?.kind === "signin" && this.turnsAway(file, code, hit.by) ? hit.by ?? "a check in the router" : null, prefix, names: [...code.matchAll(/([A-Za-z_$][\w$]*)/g)].map((n) => n[1]) };
    });
  }

  /** Putting the person on the request for later is not turning anyone away. */
  private turnsAway(file: string, code: string, by: string | null): boolean {
    if (by && GUARD_NAME.test(by)) return true;
    const at = by && this.index.find(file, by);
    return /\b40[13]\b|\bthrow\b|unauthori[sz]ed|\bredirect\s*\(/i.test(at ? this.index.open(at.file)!.declared.get(at.name) ?? "" : code);
  }

  private read() {
    const out = new Map<string, { by: string; prefix: string | null }[]>();
    const put = (file: string | null, by: string) => { if (file) out.set(file, [...(out.get(file) ?? []), { by, prefix: "mount" }]); };
    for (const [path, text] of this.index.files) {
      if (!/\.[cm]?[jt]s$/.test(path) || !/\.(?:use|register|route)\s*\(/.test(text) || !/express|fastify|hono|koa|router/i.test(text)) continue;
      const src = this.index.open(path)!;
      const uses = this.uses(path);
      const everyone: { at: number; guard: string }[] = [];
      for (const u of uses) {
        const brought = u.names.flatMap((n) => { const from = src.imported.get(n); return from ? [this.index.importedFile(path, from.spec)] : []; });
        // Inline: `app.use("/api", require("./routes"))`.
        const guard = u.guard ?? everyone.find((e) => e.at < u.at)?.guard;
        if (guard) for (const f of brought) put(f, guard);
        if (u.guard && !u.prefix && brought.length < 2) everyone.push({ at: u.at, guard: u.guard });
      }
    }
    return out;
  }
}

// ── Python and Laravel, read simply ───────────────────────────────────────────

const PY_GUARD = /\b(?:Depends|Security)\(\s*([\w.]*(?:auth|user|admin|token|key|permission|role|session|verify|require)[\w.]*)|@(\w*(?:login_required|jwt_required|auth_required|requires_auth|token_required|admin_required|permission_required|roles_required|require_\w+|requires_\w+|authenticated))\b/i;

function python(route: MapRoute, text: string | undefined, out: Handler[]) {
  if (text === undefined || /urls\.py$/.test(route.file)) return; // Django's checks are on the views, which are not followed.
  const lines = text.split("\n");
  const wanted = route.path.replace(/^\//, "");
  lines.forEach((line, i) => {
    const m = /^\s*@\w+\.(get|post|put|patch|delete|route)\(\s*["']\/?([^"']*)["']/.exec(line);
    if (!m || m[2] !== wanted) return;
    let from = i;
    while (from > 0 && /^\s*@/.test(lines[from - 1])) from--;
    let to = i + 1;
    while (to < lines.length && to < i + 400 && !(/^(?:@|def |async def |class )/.test(lines[to]) && /^\s*(?:async\s+)?def\b/m.test(lines.slice(i + 1, to).join("\n")))) to++;
    const code = lines.slice(from, to).join("\n").replace(/#[^\n]*/g, "");
    const verb = m[1] === "route" ? (/methods\s*=\s*\[([^\]]{0,100})/.exec(line)?.[1] ?? "GET") : m[1].toUpperCase();
    const router = /(?:APIRouter|FastAPI|Blueprint)\([^)]{0,600}dependencies\s*=\s*\[([^\]]{0,300})/.exec(text)?.[1] ?? "";
    const hit = PY_GUARD.exec(code) ?? PY_GUARD.exec(router);
    const session = /\bcurrent_user\b|\bsession\[|\bget_jwt_identity\(|\brequest\.user\b/.test(code);
    const guard: Found = hit ? { kind: "signin", by: hit[1] ?? hit[2] } : session ? { kind: "signin", by: null } : { kind: "none", by: null };
    const parts = words(route.path);
    const open = parts.some((p) => PUBLIC_WORDS.test(p) || HOOK_WORDS.test(p) || JOB_WORDS.test(p));
    const headerCheck = guard.kind === "none" && /\bHeader\(|headers(?:\.get\(|\[)|before_request|add_middleware\(\s*\w*Auth/i.test(guard.kind === "none" ? code + (/before_request|add_middleware\(\s*\w*Auth/i.exec(text)?.[0] ?? "") : "");
    out.push({ route, family: "routes", acts: true, method: verb.replace(/["'\s]/g, "").split(",")[0], writes: /post|put|patch|delete/i.test(verb), exempt: open || headerCheck,
      guard: guard.kind !== "none" ? guard : headerCheck ? { kind: "unclear", by: "it reads a request header, or a check runs before every request" } : open && !parts.some((p) => HOOK_WORDS.test(p) || JOB_WORDS.test(p)) ? { kind: "public", by: null } : guard });
  });
}

function laravel(route: MapRoute, text: string | undefined, out: Handler[]) {
  if (text === undefined) return;
  const code = text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
  // Stretches of the file inside a group that asks for sign-in.
  const inside: [number, number][] = [];
  for (const m of code.matchAll(/middleware['"]?\s*(?:\(|=>)\s*\[?[^\])]{0,200}?['"](auth|can|role|permission)[^\])]{0,200}\]?\)?[\s\S]{0,200}?group\(/g)) {
    const open = m.index + m[0].length - 1;
    const end = closing(code, open);
    if (end > 0) inside.push([open, end]);
  }
  for (const m of code.matchAll(/\bRoute::(get|post|put|patch|delete)\(\s*["']([^"']+)["']/g)) {
    if (`/${m[2].replace(/^\//, "")}` !== route.path) continue;
    const end = code.indexOf(";", m.index);
    const own = code.slice(m.index, end < 0 ? m.index + 500 : end);
    const hit = /middleware\(\s*\[?\s*['"](auth|can:|role|permission)/.test(own) || inside.some(([a, b]) => m.index > a && m.index < b);
    const open = words(route.path).some((p) => PUBLIC_WORDS.test(p) || HOOK_WORDS.test(p));
    out.push({ route, family: "routes", acts: true, method: m[1].toUpperCase(), writes: m[1] !== "get", exempt: open || !hit,
      // A controller can ask for sign-in in its own constructor, which is not read here.
      guard: hit ? { kind: "signin", by: "the auth middleware" } : open ? { kind: "public", by: null } : { kind: "unclear", by: "its controller, which was not read" } });
  }
}

// ── For the map ───────────────────────────────────────────────────────────────

const WORST: MapGuard["kind"][] = ["none", "unclear", "public", "key", "signature", "job", "middleware", "signin"];

/** One answer per address: the weakest of its methods, saying which when they differ. */
export function guardOfRoute(handlers: Handler[]): MapGuard | undefined {
  if (handlers.length === 0) return undefined;
  const rank = (h: Handler) => WORST.indexOf(h.guard.kind) * 2 + (h.writes ? 0 : 1);
  const worst = [...handlers].sort((a, b) => rank(a) - rank(b))[0];
  const same = handlers.filter((h) => h.guard.kind === worst.guard.kind);
  return {
    kind: worst.guard.kind, by: worst.guard.by,
    ...(same.length < handlers.length && same.every((h) => h.method) ? { only: same.map((h) => h.method!) } : {}),
    ...(worst.guard.kind === "none" && !worst.exempt && same.some((h) => h.writes) ? { openWrite: true } : {}),
  };
}

export function withGuards(api: MapRoute[], found: RouteGuards): { api: MapRoute[]; extra: MapRoute[] } {
  const by = new Map<string, Handler[]>();
  const key = (r: MapRoute) => `${r.file}|${r.path}`;
  for (const h of found.handlers) by.set(key(h.route), [...(by.get(key(h.route)) ?? []), h]);
  const put = (r: MapRoute): MapRoute => { const guard = guardOfRoute(by.get(key(r)) ?? []); return guard ? { ...r, guard } : r; };
  return { api: api.map(put), extra: found.extra.map(put) };
}
