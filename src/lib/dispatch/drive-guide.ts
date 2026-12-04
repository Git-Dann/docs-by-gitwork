/**
 * A client's Drive guide (§219): the `_INDEX.md` and `AGENTS.md` at the top of their Google
 * Drive folder, written for an agent to read first. `_INDEX.md` maps the folder (what's where,
 * which document is current); `AGENTS.md` says how to work on the client (conventions, who to
 * ask, what not to touch). Dispatch's `client_guide` reads them. Pure, for tests.
 */

/** The guides, in reading order. A Google Doc of the same name (no extension) counts too. */
export const GUIDE_NAMES = ["_INDEX", "AGENTS"] as const;
export type GuideName = (typeof GUIDE_NAMES)[number];

/** Longest guide passed on whole; past this it's cut, and the reply says so. */
export const GUIDE_MAX_CHARS = 24_000;

/** Which guide a file name is, if any: `_INDEX.md`, `agents.md`, `AGENTS` (a Google Doc), `_INDEX.txt`. */
export function guideNameOf(fileName: string | null | undefined): GuideName | null {
  const m = /^(.+?)(\.(md|markdown|txt))?$/i.exec((fileName ?? "").trim());
  if (!m) return null;
  const base = m[1].toUpperCase();
  return (GUIDE_NAMES as readonly string[]).includes(base) ? (base as GuideName) : null;
}

/** Drive's `q` for the guides directly in one folder (not its subfolders). */
export function guideQuery(folderId: string): string {
  const id = folderId.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const names = GUIDE_NAMES.flatMap((n) => [`name contains '${n}'`, `name contains '${n.toLowerCase()}'`]);
  return `'${id}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder' and (${names.join(" or ")})`;
}

interface DriveListed {
  id?: string | null;
  name?: string | null;
  mimeType?: string | null;
  modifiedTime?: string | null;
}

/**
 * One file per guide, in reading order. Two files for one guide (an upload and a Google Doc, or
 * a stale copy) → the most recently edited, since that's the one someone is keeping up.
 */
export function pickGuides<F extends DriveListed>(files: readonly F[]): { guide: GuideName; file: F }[] {
  const best = new Map<GuideName, F>();
  for (const f of files) {
    const g = guideNameOf(f.name);
    if (!g || !f.id) continue;
    const had = best.get(g);
    if (!had || (f.modifiedTime ?? "") > (had.modifiedTime ?? "")) best.set(g, f);
  }
  return GUIDE_NAMES.filter((g) => best.has(g)).map((g) => ({ guide: g, file: best.get(g)! }));
}

/**
 * Can a Drive file be read as plain text by downloading it? By type, or by its extension: Drive
 * often stores an uploaded `.md` as `application/octet-stream`, which the type alone refuses.
 */
export function downloadableAsText(mimeType: string | null | undefined, fileName: string | null | undefined): boolean {
  if (/^text\/|json|markdown|csv|xml|yaml/.test(mimeType ?? "")) return true;
  return /\.(md|markdown|txt|csv|json|ya?ml)$/i.test((fileName ?? "").trim());
}

/** A guide's text, cut to GUIDE_MAX_CHARS with a note when it was longer. */
export function clipGuide(text: string, max = GUIDE_MAX_CHARS): string {
  const t = text.replace(/\r\n/g, "\n").trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max)}\n\n[… cut: the guide is ${t.length.toLocaleString("en-GB")} characters; open it in Drive for the rest]`;
}
