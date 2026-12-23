/**
 * Is this SVG inert: pictures only, nothing that can run? (§435)
 *
 * The Studio image proxy refuses an SVG that fails this rather than trying to clean it. Rewriting
 * markup with regexes can always be outflanked (split tags, entity-encoded URLs, tags a browser
 * reads but a pattern doesn't), and a brand logo never needs script, embedded HTML, event handlers
 * or a javascript: link. Defence in depth only: the proxy's CSP sandbox is what stops script.
 */
const ACTIVE_SVG = new RegExp(
  [
    String.raw`<\s*(?:script|foreignObject|iframe|embed|object|handler)\b`, // elements that run or embed
    String.raw`\son[a-z]+\s*=`, // onload=, onclick=, …
    String.raw`javascript\s*:`, // a javascript: URL, written plainly
    String.raw`href\s*=\s*["'][^"']*&#`, // …or entity-encoded inside a link
  ].join("|"),
  "i",
);

export function isPassiveSvg(svg: string): boolean {
  return !ACTIVE_SVG.test(svg);
}
