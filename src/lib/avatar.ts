/**
 * Shared helpers for resolving a user's profile avatar.
 *
 * The avatar the user sees is one of three things, in priority order:
 *   1. A custom image they uploaded (a data: URL) or an explicit remote URL.
 *   2. Their Google Workspace photo (from the OAuth session).
 *   3. Their initials, drawn on a brand tile.
 *
 * `avatarUrl` on the User row carries the custom choice. The sentinel
 * `AVATAR_INITIALS` means "force initials even if a Google photo exists" — it lets a
 * user deliberately opt out of any photo. An empty/undefined value means "no custom
 * choice", so we fall back to the Google photo (then initials).
 *
 * `avatarPosition` is a CSS object-position string (e.g. "50% 30%") applied to the
 * cover-fit image so faces aren't cropped out.
 */

/** Sentinel stored in `User.avatarUrl` to force the initials tile. */
export const AVATAR_INITIALS = "__initials__";

/** Default object-position when none is set — centred. */
export const AVATAR_POSITION_DEFAULT = "50% 50%";

export interface ResolvedAvatar {
  /** The image URL to render, or "" when initials should be shown. */
  src: string;
  /** True when no image applies and the caller should draw initials. */
  isInitials: boolean;
}

/**
 * Resolve which avatar image (if any) to display, given the user's custom choice and
 * their Google photo.
 */
export function resolveAvatar(customAvatarUrl?: string | null, googleImage?: string | null): ResolvedAvatar {
  const custom = (customAvatarUrl ?? "").trim();
  if (custom === AVATAR_INITIALS) return { src: "", isInitials: true };
  if (custom) return { src: custom, isInitials: false };
  const google = (googleImage ?? "").trim();
  if (google) return { src: google, isInitials: false };
  return { src: "", isInitials: true };
}

/** Two-letter initials from a display name (falls back to "?"). */
export function initialsFrom(name: string): string {
  return (
    name
      .split(" ")
      .map((w) => w[0] ?? "")
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}

/** Normalise a stored position to a usable CSS object-position value. */
export function avatarPosition(position?: string | null): string {
  const p = (position ?? "").trim();
  return p || AVATAR_POSITION_DEFAULT;
}

/**
 * A stored position as a focus point, 0–1 on each axis. Percentages ("50% 0%") and the CSS
 * keywords (left/center/right, top/center/bottom) are read; anything else is the centre.
 */
export function focusPoint(position?: string | null): { x: number; y: number } {
  const words = avatarPosition(position).toLowerCase().split(/\s+/).filter(Boolean);
  const read = (w: string | undefined, axis: "x" | "y"): number => {
    if (!w) return 0.5;
    const pct = /^(-?\d+(?:\.\d+)?)%$/.exec(w);
    if (pct) return Math.min(1, Math.max(0, Number(pct[1]) / 100));
    if (w === (axis === "x" ? "left" : "top")) return 0;
    if (w === (axis === "x" ? "right" : "bottom")) return 1;
    return 0.5;
  };
  // A lone vertical keyword ("top") means centre-horizontally, top-vertically.
  if (words.length === 1 && (words[0] === "top" || words[0] === "bottom")) return { x: 0.5, y: read(words[0], "y") };
  return { x: read(words[0], "x"), y: read(words[1], "y") };
}

/** The largest square in a w×h image, placed on the focus point: what a round avatar shows. */
export function squareCrop(width: number, height: number, focus: { x: number; y: number }): { left: number; top: number; size: number } {
  const size = Math.min(width, height);
  return { size, left: Math.round((width - size) * focus.x), top: Math.round((height - size) * focus.y) };
}

// ── Blob-safe storage (the invariant that keeps API payloads small) ──────────
//
// `User.avatarUrl` must NEVER hold a base64 `data:` URL — those blobs (up to
// ~8MB) get inlined per-row into every list that selects avatarUrl (task board,
// portal, standup, backstage…), which is what ballooned a response to 156MB.
// Instead the blob lives privately in `User.avatarImage` and is streamed by
// GET /api/avatars/[id]; avatarUrl carries the short served path. Any consumer
// selecting avatarUrl therefore gets a ~30-char string, not a blob.

/** The public, embeddable path that serves a user's stored avatar image. */
export function avatarServePath(userId: string): string {
  return `/api/avatars/${userId}`;
}

/** The person's own stored photo, sent back unchanged: "keep what I have", not a new address. */
export function isOwnServedAvatar(value: string, userId: string): boolean {
  return value.trim().split("?")[0] === avatarServePath(userId);
}

/** Google serves a 96px photo by default (`…=s96-c`), which is blurry on a profile page. */
export function largerGooglePhoto(url: string): string {
  return /^https:\/\/[^/]+\.googleusercontent\.com\//i.test(url) ? url.replace(/=s\d+(-c)?$/i, "=s512-c") : url;
}

/** True when a value is a base64/data URL (a blob), not a normal URL/path. */
export function isDataUrl(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith("data:");
}

/**
 * The image types an avatar may be. Anything else served from Foundry's own origin could run
 * as a page (a `data:text/html` or SVG "avatar" was stored XSS), so it is refused on the way
 * in and never served on the way out.
 */
export const SAFE_AVATAR_MIME = /^image\/(png|jpe?g|webp|gif|avif|heic|heif)$/i;

/** The MIME type a `data:` URL declares, lower-cased, or null. */
export function dataUrlMime(value: string): string | null {
  const m = /^data:([^;,]+)/i.exec(value);
  return m ? m[1].trim().toLowerCase() : null;
}

/**
 * Normalise an incoming avatar value into what we persist:
 *  - a `data:` URL  → store the blob in `avatarImage`, put a served path
 *    (cache-busted by `version`) in `avatarUrl`
 *  - anything else (http(s) URL, the AVATAR_INITIALS sentinel) → store it
 *    directly in `avatarUrl`, clear `avatarImage`
 *  - empty string   → clear both
 */
export function splitAvatarInput(
  raw: string,
  userId: string,
  version: number,
): { avatarUrl: string | null; avatarImage: string | null } {
  const value = raw.trim();
  if (!value) return { avatarUrl: null, avatarImage: null };
  if (isDataUrl(value)) {
    if (!SAFE_AVATAR_MIME.test(dataUrlMime(value) ?? "")) {
      throw Object.assign(new Error("A profile photo must be a PNG, JPEG, WebP, GIF, AVIF or HEIC image."), { status: 400 });
    }
    return { avatarUrl: `${avatarServePath(userId)}?v=${version}`, avatarImage: value };
  }
  return { avatarUrl: value, avatarImage: null };
}
