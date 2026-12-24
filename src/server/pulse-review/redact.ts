/**
 * Secrets never leave Foundry in a review prompt. PURE.
 *
 * Two layers: files that exist to hold secrets are never opened (`isSecretPath`), and every other
 * file has credentials replaced before it is sent, stored or quoted (`redactSecrets`). The line
 * count never changes, so a finding's line number is still right.
 *
 * Unlike the secret scanner, this does not care whether a match is a placeholder or public by
 * design: a wrong redaction costs little, a missed one sends a client's key to a third party.
 */

import { SECRET_FORMATS } from "@/server/pulse-checks/secret-formats";

const SECRET_PATH =
  /(^|\/)(\.env(\.[^/]*)?|\.envrc|\.npmrc|\.yarnrc(\.yml)?|\.netrc|\.pgpass|\.htpasswd|\.dockercfg|kubeconfig|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json|\.ya?ml)?|service[-_]?account[^/]*\.json|google-services\.json|GoogleService-Info\.plist|secrets?\.(json|ya?ml|toml|env))$|\.(env|pem|key|p8|p12|pfx|jks|keystore|ppk|tfstate|tfvars|kdbx|asc|crt|cer)$/i;

/** A file whose purpose is to hold credentials. Never read. */
export function isSecretPath(path: string): boolean {
  return SECRET_PATH.test(path);
}

const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g;
/** The password in `scheme://user:password@host`. */
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'`$]{1,80}:)([^\s@"'`$]{3,200})(@)/gi;
/** What sits between a name and its value: a closing quote or bracket, a type (`: string`, `: str`), then `=`, `:`, `=>`, `||`. */
const ASSIGNED = String.raw`["'\x60\]]?\s{0,8}(?::\s{0,4}[A-Za-z_][\w<>|\[\]. ]{0,40}=(?!=)|:|=>|===?|!==?|=|\|\||\?\?)\s{0,8}`;
/** `password = "…"`, `apiSecret: '…'`: a literal beside a name that says it is a credential. Repeats are bounded, so a hostile file can't make this slow. */
const NAMED_LITERAL = new RegExp(
  String.raw`((?:secret|passw(?:or)?d|pwd|passphrase|credential|token|api[_-]?key|access[_-]?key|private[_-]?key|signing[_-]?key|encryption[_-]?key|bearer|(?<![A-Za-z])pass|_pass)[A-Za-z0-9_]{0,40}${ASSIGNED})(["'\x60])([^"'\x60\s$\{}]{6,2000})\2`,
  "gi",
);
/** `ALTER ROLE app WITH PASSWORD '…'`, `IDENTIFIED BY '…'`. */
const SQL_PASSWORD = /(\b(?:password|identified\s{1,4}by)\s{1,4})'([^'\n]{3,200})'/gi;
/** A quoted run of random-looking characters is a credential whatever it is called. */
const RANDOM_LITERAL = /(["'`])([A-Fa-f0-9]{32,512}|[A-Za-z0-9+/_-]{32,512}={0,2})\1/g;

function looksRandom(value: string): boolean {
  if (/^[A-Fa-f0-9]+$/.test(value)) return /[0-9]/.test(value) && /[A-Fa-f]/.test(value);
  // A path or a slug has words in it; random base64 mixes both cases and digits throughout.
  if (value.includes("/") && !/[+=]/.test(value)) return false;
  return /[0-9]/.test(value) && /[A-Z]/.test(value) && /[a-z]/.test(value) && !/[a-z]{9,}/.test(value);
}

function jwtRole(payload: string): string | null {
  try {
    const role = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { role?: unknown }).role;
    return typeof role === "string" && /^[a-z_]{3,30}$/i.test(role) ? role : null;
  } catch {
    return null;
  }
}

/** A path, a URL or a short run of words (`invalid-password-error`) is code, not a credential. */
function looksLikeCredential(value: string): boolean {
  if (/^(https?:|\/|\.\.?\/|@\/|#|--)/.test(value)) return false;
  return /[0-9]/.test(value) || /[^A-Za-z0-9_.\-/: ]/.test(value) || (value.length >= 24 && !/^[a-z]+([-_.][a-z]+)+$/i.test(value));
}

const FORMATS = SECRET_FORMATS.filter((f) => f.kind !== "Private key block").map((f) => ({
  kind: f.kind,
  accept: f.accept,
  re: new RegExp(f.re.source, f.re.flags.includes("g") ? f.re.flags : `${f.re.flags}g`),
}));

export function redactSecrets(text: string): { text: string; count: number } {
  let count = 0;
  const mark = (kind: string) => {
    count++;
    return `[REDACTED ${kind}]`;
  };
  // Keep the block's newlines, so every line below it keeps its number.
  let out = text.replace(PRIVATE_KEY_BLOCK, (m) => mark("private key") + "\n".repeat(m.split("\n").length - 1));
  for (const f of FORMATS) out = out.replace(f.re, (m) => (f.accept && !f.accept(m) ? m : mark(f.kind)));
  // The role is the useful part: a hard-coded service_role key is a problem, an anon key is not.
  out = out.replace(JWT, (_m, payload: string) => {
    const role = jwtRole(payload);
    return mark(role ? `JWT with role ${role}` : "JWT");
  });
  out = out.replace(URL_PASSWORD, (m, before: string, password: string, after: string) =>
    /^(\[REDACTED|password$|postgres$|user$)/i.test(password) ? m : `${before}${mark("password")}${after}`,
  );
  out = out.replace(NAMED_LITERAL, (m, before: string, quote: string, value: string) =>
    value.startsWith("[REDACTED") || !looksLikeCredential(value) ? m : `${before}${quote}${mark("hard-coded value")}${quote}`,
  );
  out = out.replace(SQL_PASSWORD, (m, before: string, value: string) => (value.startsWith("[REDACTED") ? m : `${before}'${mark("password")}'`));
  out = out.replace(RANDOM_LITERAL, (m, quote: string, value: string) => (looksRandom(value) ? `${quote}${mark("random value")}${quote}` : m));
  return { text: out, count };
}
