/**
 * Keeps saved secrets out of everything a run stores. Every string that leaves the runner goes
 * through one of these: messages, notes, console text, addresses.
 */
export type Scrub = (text: string) => string;

function variants(value: string): string[] {
  const out = new Set([value, encodeURIComponent(value), encodeURIComponent(value).replace(/%20/g, "+"), encodeURI(value)]);
  out.add(JSON.stringify(value).slice(1, -1));
  out.add(value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"));
  const b64 = Buffer.from(value, "utf8").toString("base64");
  out.add(b64).add(b64.replace(/=+$/, "")).add(Buffer.from(value, "utf8").toString("base64url"));
  return [...out].filter((v) => v.length >= 4);
}

export function makeScrub(secrets: Readonly<Record<string, string>>): Scrub {
  const labels = new Map<string, string>();
  for (const [name, value] of Object.entries(secrets)) for (const v of variants(value)) if (!labels.has(v.toLowerCase())) labels.set(v.toLowerCase(), `[${name}]`);
  if (labels.size === 0) return (t) => t;
  // One pass, longest first, so a replacement is never itself searched. Case-insensitively: a
  // page that shows an email back in capitals still shows it.
  const source = [...labels.keys()].sort((a, b) => b.length - a.length).map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return (text) => text.replace(new RegExp(source, "gi"), (m) => labels.get(m.toLowerCase()) ?? "[hidden]");
}

/** The same, over anything JSON-shaped. A last pass over the whole outcome before it is stored. */
export function scrubDeep<T>(value: T, scrub: Scrub): T {
  if (typeof value === "string") return scrub(value) as T;
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, scrub)) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubDeep(v, scrub)])) as T;
  }
  return value;
}
