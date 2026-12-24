/** Reads what a page has stored in the browser: names, addresses and lifetimes, never a value. */
import type { Page } from "puppeteer-core";

export interface StoredRaw {
  kind: "cookie" | "local-storage";
  name: string;
  domain: string;
  /** Seconds. 0: ends with the browser. Null: not known. */
  life: number | null;
  /** The script that set it, "server" for a Set-Cookie header, or null when nobody was seen. */
  setBy: string | null;
}

interface SeenSetting { kind: StoredRaw["kind"]; name: string; script: string | null; life: number | null }
type HeaderCookies = Map<string, number | null>;

const MAX_ITEMS = 200;

/** Lifetimes as the server asked for them. Chrome shortens anything over 400 days, so its own record is not enough. */
export function setCookieLife(header: string, now = Date.now()): { name: string; life: number | null } | null {
  const [pair, ...attributes] = header.split(";");
  const name = pair.split("=")[0].trim().slice(0, 200);
  if (!name) return null;
  const find = (key: string) => attributes.map((a) => a.trim()).find((a) => a.toLowerCase().startsWith(`${key}=`))?.slice(key.length + 1);
  const age = find("max-age");
  if (age !== undefined && /^-?\d{1,12}$/.test(age)) return { name, life: Number(age) };
  const until = Date.parse(find("expires") ?? "");
  return { name, life: Number.isNaN(until) ? 0 : Math.round((until - now) / 1000) };
}

export function watchCookieHeaders(page: Page): HeaderCookies {
  const seen: HeaderCookies = new Map();
  page.on("response", (response) => {
    const header = response.headers()["set-cookie"];
    if (!header || seen.size > 500) return;
    for (const line of header.split("\n")) {
      const c = setCookieLife(line);
      if (c && (c.life === null || c.life >= 0)) seen.set(c.name, c.life);
    }
  });
  return seen;
}

export async function readStored(page: Page, headers: HeaderCookies): Promise<StoredRaw[]> {
  const out: StoredRaw[] = [];
  const settings: SeenSetting[] = [];
  // All at once: a page full of stuck frames must not add up.
  const frames = await Promise.all(page.frames().slice(0, 15).map(async (frame) => {
    let timer: NodeJS.Timeout | undefined;
    const read = await Promise.race([
      frame.evaluate(`({ host: location.hostname, seen: window.__pulseStored || [], keys: (() => { try { const s = window.localStorage, P = Storage.prototype, out = []; for (let i = 0; i < Math.min(s.length, 100); i++) out.push(String(P.key.call(s, i))); return out; } catch { return []; } })() })`).catch(() => null),
      new Promise<null>((r) => { timer = setTimeout(() => r(null), 1_500); }),
    ]) as { host: string; seen: SeenSetting[]; keys: string[] } | null;
    clearTimeout(timer);
    return read;
  }));
  for (const read of frames) {
    if (!read) continue;
    settings.push(...read.seen);
    if (read.host) for (const key of read.keys) out.push({ kind: "local-storage", name: key.slice(0, 200), domain: read.host, life: null, setBy: read.seen.find((s) => s.kind === "local-storage" && s.name === key)?.script ?? null });
  }
  const now = Date.now() / 1000;
  for (const c of await page.browserContext().cookies()) {
    const byScript = settings.find((s) => s.kind === "cookie" && s.name === c.name);
    const byServer = headers.get(c.name);
    const kept = c.session || c.expires < 0 ? 0 : Math.round(c.expires - now);
    const asked = byScript?.life ?? byServer ?? null;
    out.push({
      kind: "cookie", name: c.name.slice(0, 200), domain: c.domain.replace(/^\./, "").toLowerCase(),
      // What was asked for, where it was seen being asked for; otherwise what the browser kept.
      life: asked !== null && asked > kept ? asked : kept,
      setBy: byScript?.script ?? (byServer !== undefined ? "server" : null),
    });
  }
  return out.slice(0, MAX_ITEMS);
}
