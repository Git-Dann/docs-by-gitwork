/** Sizes, times and file names as the report writes them. Shared with the browser. */

/** How the evidence on a check the speed lab measured begins. */
export const SPEED_LAB_EVIDENCE = "Pulse speed lab: ";

export function sayBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} bytes`;
}

export function saySeconds(ms: number): string {
  if (ms < 950) return `${Math.round(ms / 10) * 10} ms`;
  const s = (ms / 1000).toFixed(1);
  return `${s} second${s === "1.0" ? "" : "s"}`;
}

/** "main-4f2.js" from a URL, or its host when the path has no name. Never the query, which can hold ids. */
export function fileName(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    let last = parts[parts.length - 1];
    if (!last) return u.hostname;
    // Image resizers keep the real name elsewhere: /_next/image?url=…, /<id>/f=auto,fit=….
    const inner = u.searchParams.get("url");
    if (inner && last === "image") return fileName(new URL(inner, u).href);
    if (last.includes("=") && parts.length > 1) last = parts[parts.length - 2];
    // "gtag/js" says more than "js".
    if (last.length <= 3 && parts.length > 1) last = `${parts[parts.length - 2]}/${last}`;
    try { last = decodeURIComponent(last); } catch { /* not valid encoding: show it as it is */ }
    return last.length > 60 ? `${last.slice(0, 28)}…${last.slice(-28)}` : last;
  } catch {
    return url.slice(0, 60);
  }
}

/** "a.js", "a.js and b.js", "a.js, b.js and 3 more". */
export function nameList(names: string[], max = 3): string {
  const unique = [...new Set(names)];
  if (unique.length <= 1) return unique[0] ?? "";
  if (unique.length <= max) return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
  return `${unique.slice(0, max).join(", ")} and ${unique.length - max} more`;
}
