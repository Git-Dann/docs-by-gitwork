/**
 * Fetch a link for Dispatch's library (§303), through the same SSRF guard as Pulse
 * (src/server/pulse-lite/url-guard.ts): http(s) only, no private or internal addresses, every
 * redirect hop re-checked and the connection pinned to the address that was checked.
 *
 * No cookies or credentials are ever sent, so a page behind a sign-in comes back as its sign-in
 * page, or a 401/403, and is refused with a reason rather than stored as the source.
 */

import { detectKind, type LibraryKind } from "@/lib/dispatch/library";
import { kindForResponse, pageTitle, WEB_MAX_BYTES } from "@/lib/dispatch/web-page";
import { assertScannableUrl, fetchScannableUrl, UrlNotScannableError } from "@/server/pulse-lite/url-guard";

export interface FetchedSource {
  /** The address as checked (normalised), which is what's stored and shown. */
  url: string;
  kind: LibraryKind;
  mime: string;
  bytes: Buffer;
  /** The page's own title, for a web page. */
  title: string | null;
}

export class SourceFetchError extends Error {}

const TIMEOUT_MS = 20_000;

/** Read a body up to `max` bytes; more than that is refused rather than cut. */
async function readCapped(res: Response, max: number): Promise<Buffer> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new SourceFetchError("That page is over 5 MB, too big to keep as a source.");
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new SourceFetchError("That page is over 5 MB, too big to keep as a source.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Fetch a link and say what it is. Throws SourceFetchError (or UrlNotScannableError) with a reason a person can act on. */
export async function fetchSource(raw: string): Promise<FetchedSource> {
  let url: string;
  try {
    url = (await assertScannableUrl(raw)).url;
  } catch (err) {
    if (err instanceof UrlNotScannableError) throw new SourceFetchError(err.message.replace(/scanned/g, "added"));
    throw err;
  }
  let res: Response;
  try {
    res = await fetchScannableUrl(url, {
      headers: {
        Accept: "text/html,application/xhtml+xml,text/plain,text/markdown,application/pdf;q=0.9,*/*;q=0.5",
        "User-Agent": "FoundryDispatch/1.0 (+https://foundry.gitwork.co.uk)",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof UrlNotScannableError) throw new SourceFetchError(err.message.replace(/scanned/g, "added"));
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) throw new SourceFetchError("The page took more than 20 seconds to answer.");
    throw new SourceFetchError("The page couldn't be reached.");
  }
  if (res.status === 401 || res.status === 403) {
    await res.body?.cancel().catch(() => undefined);
    throw new SourceFetchError("That page needs a sign-in. Dispatch can only read public pages; for a client's Drive files it reads their Drive already.");
  }
  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel().catch(() => undefined);
    throw new SourceFetchError("That page doesn't exist (the site answered 404).");
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new SourceFetchError(`The site answered ${res.status}, so there was nothing to read.`);
  }

  const path = new URL(url).pathname;
  const what = kindForResponse(res.headers.get("content-type"), path);
  if ("error" in what) {
    await res.body?.cancel().catch(() => undefined);
    throw new SourceFetchError(what.error);
  }
  const bytes = await readCapped(res, WEB_MAX_BYTES);
  if (!bytes.length) throw new SourceFetchError("The page came back empty.");

  if ("kind" in what && what.kind === "web") {
    return { url, kind: "web", mime: what.mime, bytes, title: pageTitle(bytes.toString("utf8", 0, Math.min(bytes.length, 200_000))) };
  }
  // Anything else is checked by its own bytes, exactly as an upload is.
  const name = path.split("/").pop() || "file";
  const fileName = "kind" in what && !/\.[a-z0-9]+$/i.test(name) ? `${name}.${what.kind === "pdf" ? "pdf" : what.kind === "csv" ? "csv" : "txt"}` : name;
  const detected = detectKind(fileName, bytes);
  if ("error" in detected) throw new SourceFetchError(detected.error);
  if (detected.kind === "image") throw new SourceFetchError("That link is a picture. Upload it as a file instead, so Dispatch reads it once.");
  return { url, kind: detected.kind, mime: detected.mime, bytes, title: null };
}
