import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { CATEGORIES } from "@/server/pulse-checks/categories";
import { isVendoredPath } from "@/server/pulse-checks/native-mobile";
import { findSecrets } from "@/server/pulse-checks/secret-formats";
import { DANGEROUS_CODE_KEYS, dangerousCodeChecks, isShippedSource, MAYBE_DANGEROUS } from "@/server/pulse-checks/web-repo-source";
import type { PulseScanCheckInput } from "@/types/pulse";
import { importUses, type FileImports } from "./package-imports";

/**
 * One read of every text file in the checkout, for the questions a sample can't answer.
 *
 * Reading through GitHub's API, the secret scan opens 18 files and the source rules 80, so
 * "no exposed credentials" could pass with a live key in file 19. With the whole repository
 * on disk there is no reason to guess: every tracked text file is opened once, and the
 * credential formats, the one-line dangerous-code rules and the package imports are read from it.
 *
 * ⚠️ A credential's value never leaves this file: what is kept is the kind, the path and the line.
 */

const MAX_BYTES = 2 * 1024 * 1024;
const TIME_BUDGET_MS = 60_000;
const TOTAL_BYTES = 600 * 1024 * 1024;
const MAX_DANGER_BYTES = 40 * 1024 * 1024;
const CONCURRENCY = 8;

const BINARY = /\.(?:png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|psd|ai|sketch|fig|heic|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|aar|war|apk|aab|ipa|dmg|exe|dll|so|dylib|a|o|obj|class|pyc|wasm|node|woff2?|ttf|otf|eot|mp[34]|m4[av]|mov|avi|webm|wav|ogg|flac|glb|gltf|bin|dat|db|sqlite3?|parquet|onnx|pt|docx?|xlsx?|pptx?|keystore|jks|p12|pfx|der|car|nib|xcuserstate)$/i;

/** Tests, examples and documentation hold made-up credentials on purpose. */
const PRACTICE = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|cypress|playwright|fixtures?|__fixtures__|examples?|samples?|demos?|mocks?|__mocks__|testdata|test[-_]data|testing|docs?|documentation|stories|cassettes|__snapshots__)\/|[._-](?:test|tests|spec|specs|stories|mock|fixture|snap)\.\w+$|(?:^|\/)test_[^/]+\.py$|\.(?:example|sample|template|dist)$/i;
/** A key made for one developer's own computer. */
const LOCAL_CERT = /(?:localhost|127\.0\.0\.1|self[-_]?signed|snakeoil|(?:^|[/._-])(?:dev|development|local|test|dummy|fake)(?:[/._-]))/i;

/** Where a credential could start. Kept in step with SECRET_FORMATS by a test. */
export const COULD_BE_SECRET =
  /(?<![A-Za-z0-9_-])(?:(?:sk|rk|pk)_live_|AKIA|ASIA|AIza|gh[opusr]_|github_pat_|xox[abprs]-|sk-|SK[0-9a-f]{8}|SG\.|sb_secret_|gsk_|xai-|pplx-|r8_|hf_|eyJ)|-----BEGIN [A-Z ]{0,20}PRIVATE KEY/g;
const MAX_CANDIDATES = 50_000;

export interface SecretSite { path: string; line: number; kind: string }

export interface EveryFile {
  /** Text files there are, and how many were read. */
  textFiles: number;
  read: number;
  /** Not read, with the reason a person needs. */
  tooLarge: string[];
  /** Every text file under the size limit was read. */
  complete: boolean;
  secrets: SecretSite[];
  /** The same formats in tests, examples and local certificates: noted, never a finding. */
  practice: SecretSite[];
  publicKeys: SecretSite[];
  /** Null when there was too much code to run the rules over. */
  danger: PulseScanCheckInput[] | null;
  imports: FileImports[];
  /** Short text files that name packages without importing them: config, styles, templates. */
  config: Map<string, string>;
}

/** A private key's header with a key after it. Code that adds or strips the header has none. */
function hasKeyBody(text: string, at: number): boolean {
  const start = text.indexOf("KEY", at);
  const body = text.slice(start, start + 1_200)
    .replace(/^KEY(?: BLOCK)?-{5}/, "")
    .replace(/\\[nr]/g, "\n")
    .replace(/^[ \t]*[A-Za-z][A-Za-z-]{1,20}: .*$/gm, "")
    .replace(/[\s"'`+,\\]/g, "");
  const key = /^[A-Za-z0-9+/=]{100,}/.exec(body)?.[0];
  return key !== undefined && new Set(key).size >= 24;
}

/** A Supabase key signed for the role that ignores every row-level rule. The CLI's own demo key is public. */
function isServiceRoleJwt(text: string, at: number): boolean {
  const m = /^eyJ[A-Za-z0-9_-]{8,500}\.(eyJ[A-Za-z0-9_-]{8,2000})\.[A-Za-z0-9_-]{20,}/.exec(text.slice(at, at + 3_000));
  if (!m) return false;
  try {
    const claims = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")) as { role?: unknown; iss?: unknown };
    return claims.role === "service_role" && claims.iss !== "supabase-demo";
  } catch {
    return false;
  }
}

/** Every credential in one file's text, by kind, with the line it is first on. Pure. */
export function secretSites(path: string, text: string): { secrets: SecretSite[]; publicKeys: SecretSite[] } {
  const secrets = new Map<string, SecretSite>();
  const publicKeys = new Map<string, SecretSite>();
  let line = 1;
  let counted = 0;
  let seen = 0;
  for (const m of text.matchAll(COULD_BE_SECRET)) {
    if (++seen > MAX_CANDIDATES) break;
    const at = m.index;
    for (let i = text.indexOf("\n", counted); i !== -1 && i < at; i = text.indexOf("\n", i + 1)) { line++; counted = i + 1; }
    const add = (map: Map<string, SecretSite>, kind: string) => { if (!map.has(kind)) map.set(kind, { path, line, kind }); };
    // A minified file is one line, so only what sits beside the key speaks for it.
    const from = Math.max(text.lastIndexOf("\n", at) + 1, at - 300);
    const nl = text.indexOf("\n", at);
    const around = text.slice(from, Math.min(nl === -1 ? text.length : nl, at + 500));
    if (m[0].startsWith("-----")) {
      if (hasKeyBody(text, at)) add(secrets, "Private key");
    } else if (m[0] === "eyJ") {
      if (isServiceRoleJwt(text, at)) add(secrets, "Supabase service_role key");
    } else {
      for (const f of findSecrets(around)) if (f.kind !== "Private key block") add(f.publicByDesign ? publicKeys : secrets, f.kind);
    }
  }
  return { secrets: [...secrets.values()], publicKeys: [...publicKeys.values()] };
}

const JS_LIKE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx)$/i;
const CONFIG_LIKE = /(?:^|\/)(?:\.[\w-]+rc(?:\.\w+)?|[\w.-]*config[\w.-]*\.\w+|\.storybook\/[^/]+|(?:project|nx|turbo|angular|deno|components|app|metro)\.jsonc?)$|\.(?:css|scss|less|sass|html)$/i;
const LOCKFILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Gemfile\.lock|poetry\.lock|uv\.lock|Cargo\.lock|go\.sum|Podfile\.lock|pubspec\.lock|deno\.lock|bun\.lock)$/;

export async function readEveryFile(input: { dir: string; files: readonly string[]; now?: () => number }): Promise<EveryFile> {
  const now = input.now ?? Date.now;
  const started = now();
  const out: EveryFile = { textFiles: 0, read: 0, tooLarge: [], complete: true, secrets: [], practice: [], publicKeys: [], danger: null, imports: [], config: new Map() };
  const danger = new Map<string, string>();
  let dangerBytes = 0;
  let bytes = 0;
  let next = 0;
  const paths = input.files.filter((p) => !isVendoredPath(p) && !BINARY.test(p));

  const one = async (path: string) => {
    const at = join(input.dir, path);
    const st = await lstat(at).catch(() => null);
    if (!st) { out.textFiles++; out.complete = false; return; }
    if (!st.isFile()) return; // a link or a submodule: its contents are not in this repository
    if (st.size > MAX_BYTES) {
      // Lockfiles are read by the library audit; anything else this big is named in the answer.
      if (!LOCKFILE.test(path)) { out.textFiles++; out.tooLarge.push(path); }
      return;
    }
    const buf = await readFile(at).catch(() => null);
    if (buf && buf.subarray(0, 8_192).includes(0)) return; // binary, whatever its name says
    out.textFiles++;
    if (!buf) { out.complete = false; return; }
    out.read++;
    bytes += st.size;
    const text = buf.toString("utf8");
    const found = secretSites(path, text);
    for (const s of found.secrets) (PRACTICE.test(path) || (s.kind === "Private key" && LOCAL_CERT.test(path)) ? out.practice : out.secrets).push(s);
    out.publicKeys.push(...found.publicKeys);
    if (LOCKFILE.test(path)) return;
    if (isShippedSource(path) && MAYBE_DANGEROUS.test(text)) { danger.set(path, text); dangerBytes += text.length; }
    if (JS_LIKE.test(path) && text.length <= 600_000 && !/\.min\.\w+$/i.test(path)) out.imports.push({ path, ...importUses(path, text) });
    if (CONFIG_LIKE.test(path) && text.length <= 100_000) out.config.set(path, text);
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < paths.length) {
      if (now() - started > TIME_BUDGET_MS || bytes > TOTAL_BYTES) { out.complete = false; out.textFiles += paths.length - next; next = paths.length; return; }
      await one(paths[next++]);
    }
  }));

  const order = (a: SecretSite, b: SecretSite) => a.path.localeCompare(b.path) || a.line - b.line;
  out.secrets.sort(order); out.practice.sort(order); out.publicKeys.sort(order);
  if (dangerBytes <= MAX_DANGER_BYTES) out.danger = dangerousCodeChecks(new Map([...danger].sort((a, b) => a[0].localeCompare(b[0]))));
  return out;
}

const n = (x: number) => x.toLocaleString("en-GB");
const at = (s: SecretSite) => `${s.kind} in ${s.path}:${s.line}`;
const some = (list: readonly string[], max = 3) => list.slice(0, max).join(", ") + (list.length > max ? ` and ${list.length - max} more` : "");

/** The credential answer from the whole repository. Null when too little was read to give one. */
export function everyFileSecretCheck(r: EveryFile): PulseScanCheckInput | null {
  const base = { category: CATEGORIES.SECRETS_KEYS, checkKey: "repo_secret_keys", label: "No exposed credentials in committed source" } as const;
  const notes: string[] = [];
  if (r.tooLarge.length > 0) notes.push(`${r.tooLarge.length} over 2 MB ${r.tooLarge.length === 1 ? "was" : "were"} not read: ${some(r.tooLarge)}.`);
  if (r.practice.length > 0) notes.push(`Left out because they are in tests, examples or local certificates: ${some(r.practice.map(at))}. Check that they were made up.`);
  if (r.publicKeys.length > 0) notes.push(`${some([...new Set(r.publicKeys.map((k) => k.kind))])} found in ${some([...new Set(r.publicKeys.map((k) => k.path))])}. Those are meant to be public; check that a Google key is limited to your own site or app.`);
  if (r.secrets.length > 0) {
    const files = new Set(r.secrets.map((s) => s.path)).size;
    return {
      ...base,
      status: "FAIL",
      severity: "CRITICAL",
      confidence: "HIGH",
      confidenceReason: "Matched to the provider's own published key format, on the line named.",
      detail: `${r.secrets.length === 1 ? "A credential that looks live is" : `${n(r.secrets.length)} credentials that look live are`} saved in ${files === 1 ? "one file" : `${files} files`}: ${some(r.secrets.map(at), 5)}. Replace ${r.secrets.length === 1 ? "it" : "them"} with a new one first, then take ${r.secrets.length === 1 ? "it" : "them"} out of the code. ${notes.join(" ")}`.trim(),
      evidence: r.secrets.slice(0, 10).map(at).join("; "),
    };
  }
  if (!r.complete || r.read === 0) return null;
  return {
    ...base,
    status: "PASS",
    confidence: r.tooLarge.length > 0 ? "MEDIUM" : "HIGH",
    confidenceReason: "Every text file in the latest version was read, against the key formats providers publish. A password with no recognisable format is not found this way.",
    detail: `Read ${r.tooLarge.length > 0 ? `${n(r.read)} of ${n(r.textFiles)}` : `all ${n(r.read)}`} text files in the repository and found no live API key, token or private key. ${notes.join(" ")}`.trim(),
    evidence: r.practice.length > 0 ? r.practice.slice(0, 5).map(at).join("; ") : undefined,
  };
}

/** The checks a full read answers, and the keys whose sampled answer it replaces. */
export function everyFileChecks(r: EveryFile): { checks: PulseScanCheckInput[]; answered: string[] } {
  const secret = everyFileSecretCheck(r);
  // A part read that found something still counts; one that found nothing settles nothing.
  const danger = r.danger && (r.complete || r.danger.length > 0) ? r.danger : null;
  const settled = r.danger && r.complete ? [...DANGEROUS_CODE_KEYS] : (danger ?? []).map((c) => c.checkKey);
  return { checks: [...(secret ? [secret] : []), ...(danger ?? [])], answered: [...(secret ? ["repo_secret_keys"] : []), ...settled] };
}
