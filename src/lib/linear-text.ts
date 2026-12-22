/**
 * Small text helpers that run in linear time (§434).
 *
 * `s.replace(/^-+|-+$/g, "")` and `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` read naturally but backtrack
 * quadratically on a long run of the repeated character (`"-".repeat(50_000) + "x"`). These do
 * exactly the same job in one pass, so a caller can swap one in without changing its answer.
 */

/** `s` without any of `chars` at its start or end: `trimChars("--a-b--", "-")` → `"a-b"`. */
export function trimChars(s: string, chars: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && chars.includes(s[start])) start++;
  while (end > start && chars.includes(s[end - 1])) end--;
  return s.slice(start, end);
}

/** `s` without any of `chars` at its end: `trimCharsEnd("a/b//", "/")` → `"a/b"`. */
export function trimCharsEnd(s: string, chars: string): string {
  let end = s.length;
  while (end > 0 && chars.includes(s[end - 1])) end--;
  return s.slice(0, end);
}

/**
 * The same answer as `/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)`: no white space, exactly one `@` with
 * something before it, and a `.` in the part after it with something on both sides of that dot.
 * A loose shape check, not validation.
 */
export function isLooseEmail(s: string): boolean {
  if (/\s/.test(s)) return false;
  const at = s.indexOf("@");
  if (at <= 0 || s.indexOf("@", at + 1) !== -1) return false;
  const domain = s.slice(at + 1);
  // A dot with at least one character before and after it, inside the domain.
  return domain.length >= 3 && domain.slice(1, -1).includes(".");
}

/**
 * Is `hostname` the domain itself or one of its subdomains? `isHostOrSubdomain("m.youtube.com",
 * "youtube.com")` is true; `"youtube.com.evil.net"` and `"notyoutube.com"` are not, which a
 * substring test (`includes` / `endsWith` without the dot) let through (§434).
 */
export function isHostOrSubdomain(hostname: string, domain: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  const d = domain.toLowerCase();
  return h === d || h.endsWith(`.${d}`);
}
