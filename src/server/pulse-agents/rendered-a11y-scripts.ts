// In-page scripts for the rendered-page accessibility collector.
//
// ⚠️ These are plain-JavaScript STRINGS, not functions. page.evaluate(fn) serialises
// fn.toString(), and whatever the build pipeline injected into it (esbuild's __name
// helper under keepNames, SWC's helpers) is not defined in the page. A string is
// what runs, character for character, in every environment.
//
// They only COLLECT. Every judgement lives in pulse-checks/rendered-a11y.ts.

const HELPERS = String.raw`
const W = window;
function deepActive() {
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  return a;
}
function deepFromPoint(x, y) {
  let e = document.elementFromPoint(x, y);
  while (e && e.shadowRoot) { const inner = e.shadowRoot.elementFromPoint(x, y); if (!inner || inner === e) break; e = inner; }
  return e;
}
function allEls(root, out) {
  for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) allEls(el.shadowRoot, out); }
  return out;
}
function shown(el) {
  if (!el.isConnected) return false;
  if (el.closest && el.closest('[inert]')) return false;
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  const cs = getComputedStyle(el);
  return cs.visibility === 'visible' && cs.display !== 'none';
}
// The middle of it lies outside a box that hides what overflows: a closed accordion or tab panel.
// It has a size, but nobody can see or tap it (stripe.com's folded customer stories).
function foldedAway(el) {
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p), b = p.getBoundingClientRect();
    if (/^(hidden|clip)$/.test(cs.overflowX) && (x < b.left || x > b.right)) return true;
    if (/^(hidden|clip)$/.test(cs.overflowY) && (y < b.top || y > b.bottom)) return true;
  }
  return false;
}
function label(el) {
  const t = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('alt') || el.getAttribute('title')
    || el.getAttribute('value') || el.getAttribute('placeholder') || el.textContent || '').replace(/\s+/g, ' ').trim();
  return t.slice(0, 60);
}
function sel(el) {
  const parts = []; let n = el;
  for (let k = 0; n && n.nodeType === 1 && k < 3; k++) {
    let s = n.tagName.toLowerCase();
    if (n.id) { parts.unshift(s + '#' + CSS.escape(n.id)); break; }
    const c = Array.from(n.classList).filter((x) => x.length < 30).slice(0, 2);
    if (c.length) s += '.' + c.map((x) => CSS.escape(x)).join('.');
    parts.unshift(s);
    n = n.parentElement;
  }
  return parts.join(' > ').slice(0, 140);
}
function ref(el) { return { selector: sel(el), text: label(el), tag: el.tagName.toLowerCase() }; }
function vis(cs) {
  const o = (cs.outlineStyle === 'none' || parseFloat(cs.outlineWidth) === 0) ? 'none' : cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor + ' ' + cs.outlineOffset;
  const b = ['Top', 'Right', 'Bottom', 'Left'].map((s) => {
    const w = cs['border' + s + 'Width'], st = cs['border' + s + 'Style'];
    return (st === 'none' || st === 'hidden' || parseFloat(w) === 0) ? '-' : w + ' ' + st + ' ' + cs['border' + s + 'Color'];
  }).join('|');
  const td = cs.textDecorationLine === 'none' ? 'none' : cs.textDecorationLine + ' ' + cs.textDecorationColor + ' ' + cs.textDecorationThickness;
  return [o, cs.boxShadow, b, cs.backgroundColor, cs.backgroundImage, cs.color, td, cs.opacity, cs.transform, cs.fill, cs.stroke].join(' ; ');
}
function pseudo(el, which) {
  const p = getComputedStyle(el, which);
  return (p.content === 'none' || p.content === 'normal') ? '-' : vis(p) + ' ; ' + p.content + ' ' + p.width + ' ' + p.height;
}
function signature(el) {
  const s = { self: vis(getComputedStyle(el)), before: pseudo(el, '::before'), after: pseudo(el, '::after') };
  let p = el.parentElement;
  for (let k = 1; k <= 2 && p; k++, p = p.parentElement) s['p' + k] = vis(getComputedStyle(p));
  const kids = el.querySelectorAll('*');
  for (let k = 0; k < Math.min(4, kids.length); k++) s['c' + k] = vis(getComputedStyle(kids[k]));
  return s;
}
// oklch(), lab(), color(display-p3 …): modern stylesheets compute to these, and only the browser
// can say what they are in the sRGB a contrast ratio is defined on. Painted once and read back.
const RGB_CACHE = new Map(); let RGB_CTX = null;
function toRgb(c) {
  if (!c || c === 'transparent') return 'rgba(0, 0, 0, 0)';
  if (/^rgba?\(/.test(c)) return c;
  if (RGB_CACHE.has(c)) return RGB_CACHE.get(c);
  let out = c;
  try {
    if (!RGB_CTX) { const cv = document.createElement('canvas'); cv.width = cv.height = 1; RGB_CTX = cv.getContext('2d', { willReadFrequently: true }); }
    RGB_CTX.clearRect(0, 0, 1, 1); RGB_CTX.fillStyle = '#000'; RGB_CTX.fillStyle = c; RGB_CTX.fillRect(0, 0, 1, 1);
    const d = RGB_CTX.getImageData(0, 0, 1, 1).data;
    out = d[3] === 255 ? 'rgb(' + d[0] + ', ' + d[1] + ', ' + d[2] + ')' : 'rgba(' + d[0] + ', ' + d[1] + ', ' + d[2] + ', ' + (d[3] / 255).toFixed(3) + ')';
  } catch (e) { /* left as it was: the verdict cannot parse it and counts it as not measured */ }
  RGB_CACHE.set(c, out);
  return out;
}
const CLEAR = (c) => /rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(c);
// One number per element for the life of the page, so the same element is one finding at every width.
function eid(el) {
  if (!W.__pe) W.__pe = { n: 0, m: new WeakMap() };
  let id = W.__pe.m.get(el);
  if (!id) { id = ++W.__pe.n; W.__pe.m.set(el, id); }
  return id;
}
function box(r) { return { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) }; }
// Hold the page still without redrawing it. Transitions go straight to their end; an animation
// that ends is taken to its end; one that repeats is paused where it is. An animation driven by
// scrolling is left alone: forcing its duration to nothing used to jump it to its last frame, which
// hid the bar at the top of linear.app and then reported that bar as covered.
function freeze() {
  if (!document.getElementById('__pa_freeze')) {
    const st = document.createElement('style');
    st.id = '__pa_freeze';
    st.textContent = '*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;scroll-behavior:auto!important;caret-color:transparent!important}';
    (document.head || document.documentElement).appendChild(st);
  }
  for (const a of (document.getAnimations ? document.getAnimations() : [])) {
    try {
      if (a.timeline && !(a.timeline instanceof DocumentTimeline)) continue;
      const end = a.effect && a.effect.getComputedTiming().endTime;
      if (typeof end === 'number' && isFinite(end)) a.finish(); else a.pause();
    } catch (e) { /* one that cannot be moved is left running */ }
  }
}
function opaque(e) {
  if (/^(IMG|VIDEO|CANVAS|PICTURE|SVG|IFRAME|OBJECT|EMBED)$/i.test(e.tagName)) return true;
  const cs = getComputedStyle(e);
  if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
  const m = toRgb(cs.backgroundColor).match(/rgba?\(([^)]+)\)/);
  if (!m) return false;
  const parts = m[1].split(/[\s,\/]+/).filter(Boolean);
  return parts.length < 4 || parseFloat(parts[3]) > 0;
}
`;

/** Hold the page still again: a new width can start new animations. */
export const FREEZE_SCRIPT = String.raw`(() => {
${HELPERS}
freeze();
return true;
})()`;

/** Freeze transitions/animations at their end state, inventory the controls, take baselines. */
export const SETUP_SCRIPT = String.raw`(() => {
${HELPERS}
freeze();
const FOCUSABLE = 'a[href],area[href],button,input:not([type=hidden]),select,textarea,summary,iframe,[tabindex],[contenteditable=""],[contenteditable=true]';
const els = allEls(document, []);
const inventory = []; const nodes = [];
for (const el of els) {
  if (!el.matches(FOCUSABLE)) continue;
  const ti = el.getAttribute('tabindex');
  if (ti !== null && parseInt(ti, 10) < 0) continue;
  if (el.matches(':disabled')) continue;
  if (el.tagName === 'SUMMARY' && el.parentElement && el.parentElement.querySelector('summary') !== el) continue;
  if (!shown(el)) continue;
  const i = nodes.length;
  el.__paIdx = i;
  nodes.push(el);
  const radio = el.tagName === 'INPUT' && el.type === 'radio' && el.name ? 'radio:' + (el.form ? (el.form.id || 'f') : '') + ':' + el.name : null;
  inventory.push({ i, ref: ref(el), positiveTabindex: ti !== null && parseInt(ti, 10) > 0, radioGroup: radio });
}
const inv = new Set(nodes);
const ROLES = /^(button|link|checkbox|switch|slider|spinbutton)$/;
const mouseOnly = []; const mouseNodes = [];
for (const el of els) {
  if (inv.has(el) || mouseOnly.length >= 40) continue;
  const role = (el.getAttribute('role') || '').trim().toLowerCase();
  const clicky = ROLES.test(role) || (el.hasAttribute('onclick') && !role && /^(DIV|SPAN|LI|TD|IMG|P)$/.test(el.tagName));
  if (!clicky) continue;
  if (el.hasAttribute('tabindex')) continue;
  if (el.getAttribute('aria-disabled') === 'true') continue;
  if (el.matches('a[href],area[href],button,input,select,textarea,summary')) continue;
  if (el.parentElement && el.parentElement.closest('a[href],button,[tabindex]:not([tabindex^="-"])')) continue;
  if (el.querySelector('a[href],button,input,select,textarea,[tabindex]:not([tabindex^="-"])')) continue;
  if (!shown(el)) continue;
  const r = el.getBoundingClientRect();
  if (el.hasAttribute('onclick') && !role && (r.width > 600 || r.height > 300)) continue;
  mouseOnly.push(ref(el)); mouseNodes.push(el);
}
W.__pa = { nodes, mouseNodes, base: {} };
for (let k = 0; k < Math.min(nodes.length, 150); k++) W.__pa.base[k] = signature(nodes[k]);
const words = (document.body ? document.body.innerText : '').split(/\s+/).filter(Boolean).length;
if (document.activeElement && document.activeElement !== document.body && document.activeElement.blur) document.activeElement.blur();
window.scrollTo(0, 0);
return { inventory, mouseOnly, words };
})()`;

/** After a Tab press: which control has focus, and (optionally) how it looks and whether it is covered. */
export function activeScript(capture: boolean): string {
  return String.raw`(() => {
${HELPERS}
const a = deepActive();
if (!a || a === document.body || a === document.documentElement) return { i: -1 };
const i = typeof a.__paIdx === 'number' ? a.__paIdx : -2;
const out = { i };
if (i === -2) out.ref = ref(a);
if (${capture ? "true" : "false"} && i >= 0) {
  out.after = signature(a);
  out.before = (W.__pa && W.__pa.base[i]) || null;
  // A blinking caret in a text field shows where focus is (WCAG's own reading of 2.4.7), and no
  // style changes when it appears.
  if (out.before && !a.readOnly && (a.tagName === 'TEXTAREA' || a.isContentEditable || (a.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/.test(a.type)))) {
    out.before = Object.assign({}, out.before, { caret: 'no' });
    out.after.caret = 'yes';
  }
  out.inDialog = !!a.closest('[role=dialog],[role=alertdialog],dialog,[aria-modal=true]');
  const r = a.getBoundingClientRect();
  const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]]
    .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
  if (pts.length === 0 || r.width < 2 || r.height < 2) out.obscured = null;
  else out.obscured = pts.every(([x, y]) => {
    const e = deepFromPoint(x, y);
    if (!e || e === a || a.contains(e) || e.contains(a)) return false;
    return opaque(e);
  });
}
return out;
})()`;
}

/** Is focus inside a dialog right now — for the trap test. */
export const IN_DIALOG_SCRIPT = String.raw`(() => {
${HELPERS}
const a = deepActive();
return !!(a && a.closest && a.closest('[role=dialog],[role=alertdialog],dialog,[aria-modal=true]'));
})()`;

/** Find a skip link among the given inventory indices. */
export function skipLinkFindScript(indices: number[]): string {
  return String.raw`(() => {
const nodes = (window.__pa && window.__pa.nodes) || [];
for (const i of ${JSON.stringify(indices)}) {
  const el = nodes[i];
  if (!el || el.tagName !== 'A') continue;
  const href = el.getAttribute('href') || '';
  if (!/^#[^\/!]/.test(href)) continue;
  const text = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
  if (!/\bskip\b|jump to|main content|zum inhalt|aller au contenu|saltar al contenido|vai al contenuto|naar de inhoud/i.test(text)) continue;
  const id = decodeURIComponent(href.slice(1));
  const target = document.getElementById(id) || document.getElementsByName(id)[0] || null;
  return { i, id, text: text.slice(0, 60), selector: el.tagName.toLowerCase() + (el.id ? '#' + el.id : ''), targetExists: !!target };
}
return null;
})()`;
}

export function skipLinkFocusScript(i: number): string {
  return String.raw`(() => {
const el = window.__pa.nodes[${i}];
window.scrollTo(0, 0);
el.focus();
window.__paHref = location.pathname + location.search;
return document.activeElement === el;
})()`;
}

/** After Enter then Tab on the skip link: did focus land in or after the target? */
export function skipLinkResultScript(id: string): string {
  return String.raw`(() => {
${HELPERS}
if (location.pathname + location.search !== window.__paHref) return null;
const target = document.getElementById(${JSON.stringify(id)}) || document.getElementsByName(${JSON.stringify(id)})[0];
const a = deepActive();
if (!target || !a || a === document.body) return null;
if (target === a || target.contains(a)) return true;
return !!(target.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING);
})()`;
}

/**
 * Text colour + the background layers beneath it, for a sample of the page's text.
 * Anything the colours alone cannot describe (images, gradients, translucency, shadows,
 * blend modes, text covered by another element) is counted as unmeasurable, not guessed.
 */
export const CONTRAST_SCRIPT = String.raw`(() => {
${HELPERS}
const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TITLE)$/;
const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
const seen = new Set(); const cands = [];
let n;
while ((n = walker.nextNode()) && cands.length < 800) {
  const t = n.nodeValue.replace(/\s+/g, ' ').trim();
  if (t.length < 2 || !/[\p{L}\p{N}]/u.test(t)) continue;
  const el = n.parentElement;
  if (!el || seen.has(el) || SKIP.test(el.tagName)) continue;
  seen.add(el); cands.push([el, n]);
}
// Where each piece of text is drawn, read before the loop below scrolls anything: a sticky
// header's box taken half way down the page is not where the picture shows it.
window.scrollTo(0, 0);
const textRect = (node) => { const r = document.createRange(); r.selectNodeContents(node); return r; };
const boxes = cands.map(([el]) => {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const kid of el.childNodes) {
    if (kid.nodeType !== 3 || !kid.nodeValue.trim()) continue;
    const q = textRect(kid).getBoundingClientRect();
    if (q.width < 1 || q.height < 1) continue;
    l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom);
  }
  return r > l ? box({ left: l, top: t, width: r - l, height: b - t }) : null;
});
// The first line of its first piece of text: only letters of this colour, for checking the
// colours against the picture.
const lines = cands.map(([, node]) => { const q = textRect(node).getClientRects()[0]; return q ? box(q) : null; });
const stride = Math.max(1, Math.floor(cands.length / 150));
const samples = []; let unmeasurable = 0;
for (let k = 0; k < cands.length && samples.length < 150; k += stride) {
  const [el, node] = cands[k];
  if (!shown(el)) continue;
  if (el.closest(':disabled,[aria-disabled=true],[aria-hidden=true]')) continue;
  const range = document.createRange(); range.selectNodeContents(node);
  let rect = range.getClientRects()[0];
  if (!rect || rect.width < 4 || rect.height < 4) continue;
  if (rect.top < 0 || rect.bottom > innerHeight) {
    window.scrollTo(0, Math.max(0, rect.top + scrollY - innerHeight / 2));
    rect = range.getClientRects()[0];
    if (!rect || rect.top < 0 || rect.bottom > innerHeight) { unmeasurable++; continue; }
  }
  const cs = getComputedStyle(el);
  const fill = toRgb(cs.webkitTextFillColor || cs.color);
  let bad = cs.textShadow !== 'none' || cs.webkitBackgroundClip === 'text' || cs.backgroundClip === 'text'
    || CLEAR(fill);
  for (let p = el; p && p.nodeType === 1 && !bad; p = p.parentElement) {
    const pc = getComputedStyle(p);
    if (parseFloat(pc.opacity) < 0.99 || pc.filter !== 'none' || pc.mixBlendMode !== 'normal') bad = true;
  }
  if (bad) { unmeasurable++; continue; }
  const x = Math.min(Math.max(rect.left + rect.width / 2, 0), innerWidth - 1), y = Math.min(Math.max(rect.top + rect.height / 2, 0), innerHeight - 1);
  const stack = document.elementsFromPoint(x, y);
  const at = stack.findIndex((e) => e === el || el.contains(e));
  if (at < 0 || stack.slice(0, at).some((e) => !el.contains(e) && opaque(e))) { unmeasurable++; continue; }
  const layers = []; let done = false;
  for (let s = at; s < stack.length && !done; s++) {
    const e = stack[s];
    if (s > at && el.contains(e)) continue;
    if (/^(IMG|VIDEO|CANVAS|PICTURE|IFRAME|OBJECT|EMBED)$/i.test(e.tagName) || (e.tagName.toLowerCase() === 'svg' && e !== el && !el.contains(e))) { bad = true; break; }
    const ec = getComputedStyle(e);
    if (ec.backgroundImage && ec.backgroundImage !== 'none') { bad = true; break; }
    for (const w of ['::before', '::after']) {
      const p = getComputedStyle(e, w);
      if (p.content !== 'none' && p.content !== 'normal' && p.position !== 'static' && (p.backgroundImage !== 'none' || !CLEAR(toRgb(p.backgroundColor)))) bad = true;
    }
    if (bad) break;
    if (e === document.documentElement || e === document.body) continue;
    const bg = toRgb(ec.backgroundColor);
    layers.push(bg);
    if (/^rgb\(/.test(bg)) done = true;
  }
  if (bad) { unmeasurable++; continue; }
  if (!done) {
    // The root background paints the canvas; body's propagates when html has none.
    const hb = toRgb(getComputedStyle(document.documentElement).backgroundColor);
    const bb = document.body ? toRgb(getComputedStyle(document.body).backgroundColor) : 'rgba(0, 0, 0, 0)';
    const transparent = CLEAR;
    if (document.body && getComputedStyle(document.body).backgroundImage !== 'none') { unmeasurable++; continue; }
    if (getComputedStyle(document.documentElement).backgroundImage !== 'none') { unmeasurable++; continue; }
    if (!transparent(bb) && !transparent(hb)) layers.push(bb, hb);
    else if (!transparent(hb)) layers.push(hb);
    else if (!transparent(bb)) layers.push(bb);
  }
  samples.push({ ref: ref(el), id: eid(el), box: boxes[k] || undefined, line: lines[k] || undefined, fg: fill, layers, fontSizePx: parseFloat(cs.fontSize), fontWeight: parseInt(cs.fontWeight, 10) || 400 });
}
window.scrollTo(0, 0);
return { samples, unmeasurable };
})()`;

/** Every tappable control's box at the current (phone) viewport, with the exemptions observed. */
export const TARGETS_SCRIPT = String.raw`(() => {
${HELPERS}
if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
const Q = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[onclick]';
const els = allEls(document, []).filter((el) => el.matches(Q) && !el.matches(':disabled') && shown(el));
const vw = document.documentElement.clientWidth;
const items = [];
for (const el of els) {
  if (items.length >= 400) break;
  const r = el.getBoundingClientRect();
  if (r.right <= 0 || r.left >= vw) continue;
  // Visually hidden (the 1px "sr-only" pattern, e.g. a skip link until focused): not a tap target.
  if (r.width < 2 || r.height < 2) continue;
  const cs = getComputedStyle(el);
  // A control that ignores the pointer is not a target (a decorative product mock-up).
  if (cs.pointerEvents === 'none' || foldedAway(el)) continue;
  // Taken out of interaction by the author (tabindex=-1) or declared decorative (aria-hidden):
  // the mock-up UI in a product illustration. Skipping them can only under-report.
  const ti = el.getAttribute('tabindex');
  if ((ti !== null && parseInt(ti, 10) < 0) || el.closest('[aria-hidden=true]')) continue;
  let inline = false;
  if (el.tagName === 'A' && cs.display === 'inline' && el.parentElement) {
    const own = (el.textContent || '').trim().length;
    const around = (el.parentElement.textContent || '').trim().length;
    inline = around - own > 10;
  }
  const uaDefault = el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type) && cs.appearance === 'auto';
  items.push({ el, id: eid(el), ref: ref(el), x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, inline, uaDefault, hitAreaOk: false });
}
let probes = 0;
for (const it of items) {
  if ((it.w >= 24 && it.h >= 24) || it.inline || it.uaDefault || probes >= 80) continue;
  probes++;
  it.el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = it.el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const hits = [[cx - 11.5, cy], [cx + 11.5, cy], [cx, cy - 11.5], [cx, cy + 11.5]].every(([x, y]) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const e = deepFromPoint(x, y);
    return !!e && (e === it.el || it.el.contains(e));
  });
  it.hitAreaOk = hits;
}
window.scrollTo(0, 0);
return { viewportWidth: vw, items: items.map(({ el, ...rest }) => rest) };
})()`;

/**
 * Walk down the page and back once, so pictures that load on scroll and sections that fade in
 * on scroll are there to be photographed and measured. Bounded: `maxPx` down, then the top again.
 */
export function primeScript(maxPx: number): string {
  return String.raw`(async () => {
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const step = Math.max(400, innerHeight * 0.8);
const end = Math.min(${maxPx}, document.documentElement.scrollHeight);
// Straight there, whatever the page says about smooth scrolling, and hold until the browser has drawn
// twice: a section that appears when scrolled to only hears about it on a drawn frame. Without both,
// gitwork.co.uk's picture was mostly blank.
const drawn = () => Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), wait(400)]);
const go = (y) => window.scrollTo({ top: y, left: 0, behavior: 'instant' });
const until = Date.now() + 5000;
for (let y = 0; y < end && Date.now() < until; y += step) { go(y); await drawn(); await wait(40); }
go(0);
await wait(150);
return true;
})()`;
}

/** How tall the page is, its title, and whether it asks phones to use their own width. */
export const PAGE_SIZE_SCRIPT = String.raw`(() => {
window.scrollTo(0, 0);
const d = document.documentElement, b = document.body;
return { height: Math.max(d.scrollHeight, b && getComputedStyle(b).position !== 'fixed' ? b.scrollHeight : 0, innerHeight),
  title: (document.title || '').trim().slice(0, 140), words: (b ? b.innerText : '').split(/\s+/).filter(Boolean).length,
  viewportMeta: !!document.querySelector('meta[name=viewport][content]') };
})()`;

/** Where each inventoried control is drawn at this width: [index, x, y, w, h]. */
export const CONTROL_BOXES_SCRIPT = String.raw`(() => {
${HELPERS}
window.scrollTo(0, 0);
const pa = W.__pa || { nodes: [], mouseNodes: [] };
const read = (list) => list.map((el, i) => { if (!shown(el)) return null; const b = box(el.getBoundingClientRect()); return [i, b.x, b.y, b.w, b.h]; }).filter(Boolean).slice(0, 600);
return { nodes: read(pa.nodes), mouse: read(pa.mouseNodes) };
})()`;

/** The page's own links, for choosing which other pages to open. */
export const LINKS_SCRIPT = String.raw`(() => Array.from(document.querySelectorAll('a[href]')).slice(0, 1500).map((a) => a.href).filter((h) => /^https?:/.test(h)))()`;

/**
 * What the layout does wrong at the current width: sideways scroll and what causes it, text cut
 * off by its own box, controls that another control sits on, pictures that never appeared.
 */
export const LAYOUT_SCRIPT = String.raw`(() => {
${HELPERS}
window.scrollTo(0, 0);
const de = document.documentElement, vw = de.clientWidth;
const els = allEls(document.body || de, []);
const item = (el, extra) => Object.assign({ id: eid(el), ref: ref(el), box: box(el.getBoundingClientRect()) }, extra);

// ── Sideways scroll. Asked of the browser, not worked out: scroll right and see if it moved.
// overflow-x hidden or clip on the page stops a visitor scrolling, though a script still can.
const pageOverflow = [de, document.body].filter(Boolean).map((e) => getComputedStyle(e).overflowX);
let sideways = 0; const wide = [];
if (!pageOverflow.some((o) => o === 'hidden' || o === 'clip')) {
  window.scrollTo({ left: 100000, top: 0, behavior: 'instant' });
  sideways = Math.round(scrollX);
  window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
}
if (sideways > 1) {
  const clippedByParent = (el) => { for (let p = el.parentElement; p && p !== document.body && p !== de; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o !== 'visible' && p.getBoundingClientRect().right <= vw + 1) return true; } return false; };
  const out = (el) => el.getBoundingClientRect().right > vw + 1;
  const cands = els.filter((el) => out(el) && shown(el) && !clippedByParent(el));
  const set = new Set(cands);
  // The outermost element that sticks out while its parent does not is the one to fix.
  for (const el of cands) {
    if (el === document.body || (el.parentElement && set.has(el.parentElement))) continue;
    wide.push(item(el, { by: Math.round(el.getBoundingClientRect().right - vw) }));
  }
  wide.sort((a, b) => b.by - a.by);
}

// ── Text cut off by its own box. Only a box that holds this text and nothing else, so a carousel
// or a ticker (whose next slide is cut on purpose) is not one; and not text cut with an ellipsis.
const cut = [];
const moving = (e) => { const c = getComputedStyle(e); return c.animationName !== 'none'; };
const walker = document.createTreeWalker(document.body || de, NodeFilter.SHOW_TEXT);
const seenCut = new Set(); let node, looked = 0;
while ((node = walker.nextNode()) && looked < 2500) {
  const t = node.nodeValue.trim();
  if (t.length < 3) continue;
  const el = node.parentElement;
  if (!el || seenCut.has(el) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TITLE)$/.test(el.tagName)) continue;
  looked++;
  let clip = null, stop = false;
  const own = (el.textContent || '').replace(/\s+/g, ' ').trim();
  for (let p = el, k = 0; p && p !== document.body && k < 4; p = p.parentElement, k++) {
    if ((p.textContent || '').replace(/\s+/g, ' ').trim() !== own) break;
    const pc = getComputedStyle(p);
    if (moving(p)) { stop = true; break; }
    if (/ellipsis/.test(pc.textOverflow) || (pc.webkitLineClamp && pc.webkitLineClamp !== 'none')) { stop = true; break; }
    if (/^(auto|scroll)$/.test(pc.overflowX) || /^(auto|scroll)$/.test(pc.overflowY)) { stop = true; break; }
    if (/^(hidden|clip)$/.test(pc.overflowX) || /^(hidden|clip)$/.test(pc.overflowY)) { clip = p; break; }
  }
  if (stop || !clip || !shown(el) || el.closest('[aria-hidden=true]')) continue;
  const cb = clip.getBoundingClientRect();
  if (cb.width < 8 || cb.height < 8) continue;
  const range = document.createRange(); range.selectNodeContents(node);
  const tr = range.getBoundingClientRect(), cc = getComputedStyle(clip), fs = parseFloat(getComputedStyle(el).fontSize) || 16;
  if (tr.right <= cb.left || tr.left >= cb.right || tr.bottom <= cb.top || tr.top >= cb.bottom) continue;
  if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true })) continue;
  const acrossOn = /^(hidden|clip)$/.test(cc.overflowX), downOn = /^(hidden|clip)$/.test(cc.overflowY);
  const across = acrossOn ? Math.max(tr.right - cb.right, cb.left - tr.left, 0) : 0;
  // A line's own box is taller than its letters, so a little of it may be cut with nothing lost.
  const down = downOn ? Math.max(tr.bottom - cb.bottom, cb.top - tr.top, 0) : 0;
  if (across < 3 && down < fs * 0.4) continue;
  // Mostly hidden is a choice (a label that slides out on hover, a closed panel); an end cut off
  // text that is otherwise there to be read is not.
  if (tr.width - across < tr.width * 0.35 || tr.height - down < Math.min(tr.height, fs * 1.2) * 0.4) continue;
  seenCut.add(el);
  cut.push(item(clip, { across: Math.round(across), down: down < fs * 0.4 ? 0 : Math.round(down) }));
  if (cut.length >= 30) break;
}

// ── A control another control sits on: its middle belongs to a different one.
const Q = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=switch],[role=tab],[role=menuitem]';
const seenThrough = (el) => !el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
const fixed = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === 'fixed' || pos === 'sticky') return p; } return null; };
const controls = els.filter((el) => el.matches(Q) && !el.matches(':disabled') && shown(el) && seenThrough(el) && getComputedStyle(el).pointerEvents !== 'none' && !el.closest('[aria-hidden=true]') && el.getAttribute('tabindex') !== '-1').slice(0, 400);
const covered = [];
for (const el of controls) {
  if (covered.length >= 20) break;
  let r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4 || r.right <= 0 || r.left >= vw) continue;
  if (el.tagName === 'INPUT' && parseFloat(getComputedStyle(el).opacity) < 0.05) continue;
  if (r.top < 0 || r.bottom > innerHeight) { el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); r = el.getBoundingClientRect(); }
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  if (cx < 0 || cy < 0 || cx >= innerWidth || cy >= innerHeight || foldedAway(el)) continue;
  // A link that wraps over two lines has a middle that is not inside it.
  if (el.getClientRects().length > 1) continue;
  const top = deepFromPoint(cx, cy);
  if (!top || top === el || el.contains(top) || top.contains(el)) continue;
  const other = top.closest && top.closest(Q);
  if (!other || other === el || el.contains(other) || other.contains(el)) continue;
  // A cookie notice, chat bubble or sticky header passes over everything; that is another check.
  if (fixed(other) && fixed(other) !== fixed(el)) continue;
  // The same destination twice (a card's link over its title's link) loses nothing.
  if (el.href && el.href === other.href) continue;
  if (other.tagName === 'LABEL' || (el.labels && Array.from(el.labels).includes(other))) continue;
  const o = other.getBoundingClientRect();
  covered.push({ el, by: ref(other), overlap: Math.round(Math.max(0, Math.min(r.right, o.right) - Math.max(r.left, o.left)) * Math.max(0, Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top)) / (r.width * r.height) * 100) });
}
window.scrollTo(0, 0);
const coveredOut = covered.map((c) => item(c.el, { by: c.by, overlap: c.overlap }));

// ── Pictures that finished loading with nothing to show. Why is settled from the network log.
const broken = [];
let images = 0;
for (const el of els) {
  if (el.tagName !== 'IMG') continue;
  const src = el.currentSrc || el.src || '';
  if (!/^https?:/.test(src)) continue;
  const r = el.getBoundingClientRect();
  if (!shown(el) && !(r.width === 0 || r.height === 0)) continue;
  if (el.closest('noscript,template') || getComputedStyle(el).display === 'none' || getComputedStyle(el).visibility === 'hidden') continue;
  images++;
  if (!el.complete || el.naturalWidth > 0 || broken.length >= 30) continue;
  broken.push(item(el, { src: src.slice(0, 300) }));
}
return { width: vw, sideways, wide: wide.slice(0, 12), cut, covered: coveredOut, controls: controls.length, broken, images, texts: looked };
})()`;

/** Controls that were in the Tab order when the page loaded and have been taken out of it since. */
export const MANAGED_TABINDEX_SCRIPT = `(() => {
  const nodes = (window.__pa && window.__pa.nodes) || [];
  const out = [];
  nodes.forEach((el, i) => { if (el && (!el.isConnected || el.tabIndex < 0)) out.push(i); });
  return out;
})()`;
