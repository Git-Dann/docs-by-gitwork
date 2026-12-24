/**
 * What runs inside the page. Strings, not functions, so no build step can rewrite them (a
 * bundler's helper names do not exist in the page) and they run as-is in any frame.
 *
 * Every script starts with LIB: how a person would name a thing, whether they can see it, and
 * how alike two names are.
 */

/** A value written into a script: JSON, with what could end a tag or a line escaped too. */
const js = (value: unknown) => JSON.stringify(value).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const LIB = String.raw`
  const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/[‘’‛]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').replace(/^[\s*:]+|[\s*:…]+$/g, '').trim();
  const squash = (s) => norm(s).replace(/[\s\-_.'"!?,&+]/g, '');
  const roots = () => {
    const out = [document];
    for (let r = 0; r < out.length && r < 80; r++) for (const el of out[r].querySelectorAll('*')) if (el.shadowRoot) out.push(el.shadowRoot);
    return out;
  };
  const all = (sel) => { const out = []; for (const r of roots()) { try { out.push(...r.querySelectorAll(sel)); } catch (e) { return null; } } return out; };
  const parentOf = (el) => el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const b = el.getBoundingClientRect();
    if (b.width < 2 || b.height < 2) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.visibility === 'collapse' || s.display === 'none') return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    // Parked off the left or top edge, the usual way to hide something from sight only.
    return b.right + window.scrollX > 0 && b.bottom + window.scrollY > 0;
  };
  const byId = (el, id) => { const r = el.getRootNode(); return (r.getElementById && r.getElementById(id)) || document.getElementById(id); };
  const textOf = (el) => (el.innerText != null && el.innerText !== '' ? el.innerText : (visible(el) ? '' : el.textContent)) || '';
  const altOf = (el) => [...el.querySelectorAll('img[alt], svg title')].map((x) => x.getAttribute && x.getAttribute('alt') || x.textContent || '').join(' ');
  const isField = (el) => /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable;
  // [name, kind of name]. "weak" names (an id, a name attribute) are the last resort.
  const namesOf = (el) => {
    const out = [];
    const add = (v, how) => { const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); if (t && t.length <= 200) out.push([t, how]); };
    const lb = el.getAttribute('aria-labelledby');
    if (lb) add(lb.split(/\s+/).map((id) => { const x = byId(el, id); return x ? x.textContent : ''; }).join(' '), 'label');
    add(el.getAttribute('aria-label'), 'label');
    if (isField(el)) {
      for (const l of el.labels || []) add(textOf(l) || l.textContent, 'label');
      add(el.getAttribute('placeholder'), 'placeholder');
      add(el.getAttribute('title'), 'title');
      if (/^(submit|button|reset|image)$/i.test(el.type || '')) add(el.value || el.alt || (el.type === 'submit' ? 'Submit' : ''), 'text');
      if (!out.length) {
        // No real label: the words just before the box are what a person reads as its name.
        let p = el; for (let i = 0; i < 3 && p; i++) { const prev = p.previousElementSibling; if (prev && !isField(prev) && !prev.querySelector('input,select,textarea')) { const t = textOf(prev); if (t && t.trim().length <= 60) { add(t, 'nearby'); break; } } p = p.parentElement; }
      }
      add(el.getAttribute('name'), 'weak'); add(el.id, 'weak');
    } else {
      add(textOf(el), 'text');
      if (!out.some((n) => n[1] === 'text')) add(altOf(el), 'text');
      add(el.getAttribute('alt'), 'text');
      add(el.getAttribute('title'), 'title');
    }
    return out;
  };
  const best = (el) => { const n = namesOf(el); return n.length ? n[0][0] : ''; };
  const score = (name, how, want) => {
    const n = norm(name), w = norm(want); if (!n || !w) return 0;
    let s = 0;
    if (n === w) s = 100;
    else if (squash(n) && squash(n) === squash(w)) s = 95;
    else {
      const at = n.indexOf(w);
      if (at !== -1) {
        const before = at === 0 || /[^a-z0-9]/.test(n[at - 1]); const end = at + w.length; const after = end === n.length || /[^a-z0-9]/.test(n[end]);
        // "Sign in" is not in "Design inspiration", and a whole card that mentions it is a poor match.
        if (before && after) s = (at === 0 ? 80 : 70) - Math.min(35, Math.round((n.length - w.length) / 4));
      }
    }
    if (how === 'weak') s = s >= 95 ? 60 : s ? 30 : 0;
    if (how === 'nearby' || how === 'title') s = Math.max(0, s - 5);
    return s;
  };
  const alike = (a, b) => {
    a = norm(a); b = norm(b); if (!a || !b) return 0;
    const ta = new Set(a.split(' ')), tb = new Set(b.split(' ')); let shared = 0; for (const t of ta) if (tb.has(t)) shared++;
    const words = (2 * shared) / (ta.size + tb.size);
    const s = a.slice(0, 60), t = b.slice(0, 60); let row = Array.from({ length: t.length + 1 }, (_, i) => i);
    for (let i = 1; i <= s.length; i++) { let prev = row[0]; row[0] = i; for (let j = 1; j <= t.length; j++) { const keep = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (s[i - 1] === t[j - 1] ? 0 : 1)); prev = keep; } }
    return Math.max(words, 1 - row[t.length] / Math.max(s.length, t.length));
  };
  const CLICK = 'a[href], button, input[type=submit], input[type=button], input[type=image], input[type=reset], input[type=checkbox], input[type=radio], summary, label, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemradio], [role=option], [role=checkbox], [role=radio], [role=switch], [onclick], [tabindex="0"]';
  const TYPE = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=file]), textarea, [contenteditable=""], [contenteditable=true], [role=textbox], [role=searchbox]';
  const CHOOSE = 'select, [role=combobox], [role=listbox], [aria-haspopup=listbox]';
  const TICK = 'input[type=checkbox], input[type=radio], [role=checkbox], [role=radio], [role=switch]';
  const ROLE = {
    button: 'button, input[type=submit], input[type=button], input[type=image], [role=button], summary', link: 'a[href], [role=link]', textbox: TYPE,
    checkbox: 'input[type=checkbox], [role=checkbox], [role=switch]', radio: 'input[type=radio], [role=radio]', combobox: CHOOSE,
    heading: 'h1, h2, h3, h4, h5, h6, [role=heading]', tab: '[role=tab]', menuitem: '[role=menuitem], [role=menuitemradio]', dialog: 'dialog[open], [role=dialog], [role=alertdialog]', image: 'img, [role=img]',
  };
  const nounOf = (el) => {
    const r = el.getAttribute('role'); const t = (el.type || '').toLowerCase();
    if (/^(INPUT)$/.test(el.tagName) && /^(checkbox|radio)$/.test(t) || /^(checkbox|switch|radio)$/.test(r || '')) return 'tick box';
    if (el.tagName === 'SELECT' || r === 'combobox') return 'drop-down';
    if (el.tagName === 'A' || r === 'link') return 'link';
    if (el.tagName === 'BUTTON' || r === 'button' || /^(submit|button|image)$/.test(t)) return 'button';
    if (isField(el)) return 'box';
    if (/^H[1-6]$/.test(el.tagName)) return 'heading';
    return 'element';
  };
  const disabled = (el) => el.disabled === true || el.getAttribute('aria-disabled') === 'true' || !!(el.matches && el.matches(':disabled'));
`;

export interface FindQuery {
  want: "click" | "type" | "choose" | "tick" | "see";
  by: "auto" | "text" | "label" | "placeholder" | "role" | "css";
  target: string;
  role?: string;
}

export interface FindResult {
  /** 0 when nothing matched. */
  score: number;
  /** The matched element's own name and what it is. */
  name: string;
  noun: string;
  count: number;
  disabled: boolean;
  /** A match exists in the page but nobody can see it. */
  hidden: string | null;
  /** Nearest names when nothing matched, best first, with how alike they are (0 to 1). */
  near: { name: string; noun: string; like: number }[];
  /** Everything of the right sort on the page, for "what there is instead". */
  others: string[];
  badSelector: boolean;
}

/** Finds one thing the way a person describes it, and leaves it on window.__pulseFound. */
export function findScript(q: FindQuery): string {
  return `(() => { ${LIB}
  const q = ${js(q)};
  window.__pulseFound = null;
  const out = { score: 0, name: '', noun: '', count: 0, disabled: false, hidden: null, near: [], others: [], badSelector: false };
  const seeText = () => {
    // Any element whose own words match: the smallest one holding them.
    const hits = [];
    for (const r of roots()) {
      const base = r === document ? document.body : r; if (!base) continue;
      const w = document.createTreeWalker(base, NodeFilter.SHOW_ELEMENT);
      let n; let seen = 0;
      while ((n = w.nextNode()) && seen++ < 20000) {
        if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD)$/.test(n.tagName)) continue;
        if (n.childElementCount > 6) continue;
        const t = n.textContent; if (!t || t.length > 400) continue;
        if (score(t, 'text', q.target)) hits.push(n);
      }
    }
    return hits.filter((h) => !hits.some((o) => o !== h && h.contains(o)));
  };
  let pool;
  if (q.by === 'css') { pool = all(q.target); if (pool === null) { out.badSelector = true; return out; } }
  else if (q.by === 'role') pool = all(ROLE[q.role] || CLICK);
  else if (q.want === 'type') pool = all(TYPE);
  else if (q.want === 'choose') pool = all(CHOOSE);
  else if (q.want === 'tick') pool = all(TICK);
  else if (q.want === 'click') pool = all(CLICK);
  else pool = all(CLICK + ', ' + TYPE + ', ' + CHOOSE + ', h1, h2, h3, h4, h5, h6, img[alt]');
  const allowed = { text: ['text'], label: ['label', 'nearby'], placeholder: ['placeholder'] }[q.by] || null;
  const seenAs = (el) => (visible(el) ? el : (q.want === 'tick' || q.want === 'click') && el.labels ? [...el.labels].find(visible) || null : null);
  const hits = [];
  pool.forEach((el, i) => {
    let s = 0, name = '';
    if (q.by === 'css') { s = 100; name = best(el); }
    else for (const [n, how] of namesOf(el)) { if (allowed && !allowed.includes(how)) continue; const x = score(n, how, q.target); if (x > s) { s = x; name = n; } }
    if (s) hits.push({ el, s, name, i });
  });
  if (!hits.length && q.by !== 'css' && q.by !== 'role' && (q.want === 'see' || q.want === 'click') && q.by !== 'placeholder' && q.by !== 'label')
    seeText().forEach((el, i) => { if (q.want === 'see' || getComputedStyle(el).cursor === 'pointer') hits.push({ el, s: 55, name: textOf(el).replace(/\\s+/g, ' ').trim().slice(0, 120), i }); });
  const shown = hits.map((h) => ({ ...h, on: seenAs(h.el) })).filter((h) => h.on);
  if (!shown.length && hits.length) out.hidden = hits[0].name || q.target;
  for (const h of shown) {
    h.rank = h.s;
    const b = h.on.getBoundingClientRect();
    if (b.top < innerHeight && b.bottom > 0) h.rank += 2;
    if (h.el.closest('dialog[open], [aria-modal=true], [role=dialog]')) h.rank += 4;
    // Two things say "Sign in": the link in the header and the button under the boxes just filled in.
    const form = h.el.form || h.el.closest('form');
    if (form && q.want === 'click' && [...form.elements].some((x) => x.__pulseTyped)) h.rank += 6;
    if (h.el.tagName === 'LABEL') h.rank -= 3;
    if (disabled(h.el)) h.rank -= 1;
  }
  shown.sort((a, b) => b.rank - a.rank || a.i - b.i);
  if (shown.length) {
    const h = shown[0];
    window.__pulseFound = h.on;
    out.score = h.rank; out.name = (h.name || best(h.el)).slice(0, 120); out.noun = nounOf(h.el); out.disabled = disabled(h.el);
    out.count = shown.filter((x) => x.s === h.s).length;
    return out;
  }
  const names = []; const seen = new Set();
  for (const el of pool) { if (!seenAs(el)) continue; const list = namesOf(el).filter((n) => n[1] !== 'weak'); const nm = (list[0] || [''])[0]; if (!nm || nm.length > 80 || seen.has(norm(nm))) continue; seen.add(norm(nm)); names.push({ name: nm, noun: nounOf(el), like: Math.max(...list.map((n) => alike(n[0], q.target))) }); }
  out.near = names.filter((n) => n.like >= 0.45).sort((a, b) => b.like - a.like).slice(0, 3);
  out.others = names.slice(0, 8).map((n) => n.name);
  return out;
})()`;
}

export interface PressCheck {
  /** Would pressing this send a form, or do something that can't be taken back? */
  sends: boolean;
  what: string;
  basket: boolean;
}

/**
 * Would acting on this send something? Asked BEFORE the press, about window.__pulseFound or, for
 * a key, about whatever has the focus.
 */
export function pressCheckScript(of: "found" | "focus"): string {
  return `(() => { ${LIB}
  let el = ${of === "found" ? "window.__pulseFound" : "document.activeElement"};
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  if (!el || el === document.body) return { sends: false, what: '', basket: false };
  if (el.tagName === 'LABEL' && el.control) el = el.control;
  const act = el.closest('button, a, input, select, textarea, [role=button], summary') || el;
  const name = best(act).slice(0, 80);
  const text = norm(name);
  const typing = ${of === "focus" ? "/^(INPUT|TEXTAREA)$/.test(act.tagName) && !/^(submit|button|image|reset|checkbox|radio)$/i.test(act.type || '')" : "false"};
  if (typing && act.tagName === 'TEXTAREA') return { sends: false, what: name, basket: false };
  const method = (act.getAttribute('data-method') || act.getAttribute('data-turbo-method') || '').toLowerCase();
  if (act.tagName === 'A' && act.getAttribute('href') && !/^(#|javascript:)/i.test(act.getAttribute('href').trim()) && !act.hasAttribute('onclick')) return { sends: Boolean(method && method !== 'get'), what: name, basket: false };
  const form = act.form || act.closest('form');
  const type = (act.getAttribute('type') || (act.tagName === 'BUTTON' ? 'submit' : '')).toLowerCase();
  const submits = Boolean(form) && (typing || (act.tagName === 'BUTTON' && type === 'submit') || (act.tagName === 'INPUT' && /^(submit|image)$/.test(type)));
  const fields = form ? [...form.elements].filter((x) => !/^(hidden|submit|button|image|reset|fieldset)$/i.test(x.type || '') && x.tagName !== 'BUTTON') : [];
  const hint = (x) => norm([x.name, x.id, x.placeholder, x.getAttribute('aria-label'), x.type, x.autocomplete].join(' '));
  const personal = fields.some((x) => x.tagName === 'TEXTAREA' || /password|email|e-mail|card|cvv|cvc|phone|address|surname|first.?name/.test(hint(x)) && visible(x));
  const search = !personal && (typing && !form || Boolean(form) && (form.getAttribute('role') === 'search' || !!form.closest('search, [role=search]') || fields.some((x) => x.type === 'search' || /^(q|s|query|search|keyword|keywords|term|k)$/i.test(x.name || '') || /search/.test(hint(x)))));
  const FINAL = /^(place|submit|send|confirm|complete)( (my|your|the|this))? (order|payment|purchase|booking|reservation|message|enquiry|inquiry|request|form|application)|^pay\\b|\\bpay now\\b|^buy (it )?now|^order now|^send\\b|^submit$|^subscribe|^donate|^delete|^remove (my )?account|^(apple|google|g|shop) ?pay|^book (and|&) pay|^publish/;
  if (FINAL.test(text)) return { sends: true, what: name, basket: false };
  const basket = !personal && /\\b(bag|basket|cart|trolley|check ?out)\\b/.test(text);
  if (submits && !search && !basket) return { sends: true, what: typing ? (best(form.querySelector('button, input[type=submit]') || act) || name) : name, basket: false };
  return { sends: Boolean(method && method !== 'get' && !basket), what: name, basket };
})()`;
}

/** Is something on top of it? Names the thing in the way. */
export const COVERED_SCRIPT = `(() => { ${LIB}
  const el = window.__pulseFound; if (!el || !el.isConnected) return { gone: true, by: null };
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const b = el.getBoundingClientRect();
  const x = Math.min(innerWidth - 1, Math.max(0, b.left + b.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, b.top + b.height / 2));
  let top = document.elementFromPoint(x, y);
  while (top && top.shadowRoot && top.shadowRoot.elementFromPoint(x, y) && top.shadowRoot.elementFromPoint(x, y) !== top) top = top.shadowRoot.elementFromPoint(x, y);
  if (!top) return { gone: false, by: null };
  for (let n = top; n; n = parentOf(n)) if (n === el) return { gone: false, by: null };
  for (let n = el; n; n = parentOf(n)) if (n === top) return { gone: false, by: null };
  if (el.tagName === 'INPUT' && el.labels && [...el.labels].some((l) => l.contains(top))) return { gone: false, by: null };
  let layer = top; for (let n = top; n && n !== document.body; n = parentOf(n)) { const p = getComputedStyle(n).position; if (p === 'fixed' || p === 'sticky' || p === 'absolute') layer = n; }
  return { gone: false, by: (textOf(layer) || layer.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 90) || (layer.tagName === 'IFRAME' ? 'an embedded window' : 'another part of the page') };
})()`;

export const FIELD_SCRIPT = `(() => { const el = window.__pulseFound; if (!el) return null;
  return { type: (el.type || '').toLowerCase(), readOnly: el.readOnly === true, value: ${"typeof el.value === 'string' ? el.value.length : (el.textContent || '').length"} }; })()`;

/** Marks a box as filled in by the journey (and, for a secret, as never to be photographed). */
export const markScript = (secret: boolean) => `(() => { const el = window.__pulseFound; if (el) { el.__pulseTyped = true; ${secret ? "el.__pulseSecret = true;" : ""} } })()`;

export const CLEAR_SCRIPT = `(() => { const el = window.__pulseFound; if (!el) return; el.focus(); if (el.select) el.select(); else { const s = getSelection(); s.selectAllChildren(el); } })()`;

export function chooseScript(option: string): string {
  return `(() => { ${LIB}
  const el = window.__pulseFound; if (!el || el.tagName !== 'SELECT') return { native: false };
  const opts = [...el.options].filter((o) => !o.disabled);
  let hit = null, top = 0; for (const o of opts) { const s = Math.max(score(o.text, 'text', ${js(option)}), norm(o.value) === norm(${js(option)}) ? 90 : 0); if (s > top) { top = s; hit = o; } }
  return { native: true, value: hit ? hit.value : null, options: opts.map((o) => o.text.trim()).filter(Boolean).slice(0, 12) };
})()`;
}

export function findOptionScript(option: string): string {
  return `(() => { ${LIB}
  const pool = (all('[role=option], [role=listbox] li, [role=menuitemradio], [role=menu] li, .select__option') || []).filter(visible);
  let hit = null, top = 0; for (const o of pool) { const s = score(textOf(o), 'text', ${js(option)}); if (s > top) { top = s; hit = o; } }
  window.__pulseFound = hit;
  return { found: Boolean(hit), options: pool.map((o) => textOf(o).replace(/\\s+/g, ' ').trim()).filter(Boolean).slice(0, 12) };
})()`;
}

export const TICKED_SCRIPT = `(() => { let el = window.__pulseFound; if (!el) return null; if (el.tagName === 'LABEL' && el.control) el = el.control;
  if ('checked' in el) return el.checked; const a = el.getAttribute('aria-checked') || el.getAttribute('aria-pressed'); return a == null ? null : a === 'true'; })()`;

/** Every word a person can see in this frame, and the nearest line to what was wanted. */
export function textScript(want: string): string {
  return `(() => { ${LIB}
  let text = document.body ? document.body.innerText : '';
  for (const r of roots().slice(1)) for (const c of r.children) if (visible(c)) text += '\\n' + (c.innerText || '');
  for (const i of (all('input[type=submit], input[type=button], input[type=text], input[type=search], input:not([type]), textarea') || [])) if (visible(i) && i.value && !i.__pulseSecret && !i.__pulseTyped) text += '\\n' + i.value;
  const flat = norm(text), w = norm(${js(want)});
  let near = '', like = 0;
  if (!flat.includes(w)) for (const line of text.split('\\n').slice(0, 1500)) { const l = line.trim(); if (!l || l.length > 160) continue; const a = alike(l, w); if (a > like) { like = a; near = l; } }
  return { has: Boolean(w) && flat.includes(w), near: like >= 0.5 ? near.slice(0, 120) : '', words: flat ? flat.split(' ').length : 0, ready: document.readyState };
})()`;
}

/** Bot checks. Only things a person would be stopped by: not an invisible badge in the corner. */
export const HUMAN_CHECK_SCRIPT = `(() => { ${LIB}
  const t = norm((document.title || '') + ' ' + (document.body ? document.body.innerText.slice(0, 2500) : ''));
  const words = document.body ? document.body.innerText.split(/\\s+/).filter(Boolean).length : 0;
  if (words < 160 && /just a moment|verify (that )?you ?(a|')?re (a )?human|verifying you are human|are you a robot|attention required|pardon our interruption|checking your browser|enable javascript and cookies to continue|access denied|unusual traffic|press (&|and) hold|security check/.test(t)) return document.title.trim().slice(0, 80) || 'a security check';
  for (const f of document.querySelectorAll('iframe')) { const b = f.getBoundingClientRect(); if (/recaptcha\\/(api2|enterprise)\\/bframe|hcaptcha\\.com.*(challenge)|arkoselabs|funcaptcha/i.test(f.src || '') && visible(f) && b.width > 200 && b.height > 200 && b.top < innerHeight && b.bottom > 0) return 'a picture puzzle (CAPTCHA)'; }
  return null;
})()`;

/**
 * Blanks out saved secrets before a photograph: the boxes they were typed into, and the words
 * anywhere on the page that repeat them. Returns false when it can't promise that.
 */
export function maskScript(values: readonly string[]): string {
  return `(() => { ${LIB}
  const values = ${js(values)}.map((v) => v.toLowerCase()).filter(Boolean);
  const holds = (s) => { const l = String(s || '').toLowerCase(); return values.some((v) => l.includes(v)); };
  const cover = (el) => { el.style.setProperty('color', 'transparent', 'important'); el.style.setProperty('-webkit-text-fill-color', 'transparent', 'important'); el.style.setProperty('text-shadow', 'none', 'important'); el.style.setProperty('caret-color', 'transparent', 'important'); el.style.setProperty('background', '#cfcfcf', 'important'); el.style.setProperty('transition', 'none', 'important'); };
  for (const r of roots()) {
    for (const el of r.querySelectorAll('input, textarea, select, [contenteditable]')) if (el.__pulseSecret || (el.type === 'password' && el.value) || holds(el.value) || holds(el.placeholder)) cover(el);
    const base = r === document ? document.documentElement : r;
    const w = document.createTreeWalker(base, NodeFilter.SHOW_TEXT); const hit = []; let n;
    while ((n = w.nextNode())) if (holds(n.data)) hit.push(n);
    for (const t of hit) t.data = '[hidden]';
    // A value split across elements ("p<b>ass</b>word"): hide the smallest element holding it whole.
    for (const el of r.querySelectorAll('*')) if (el.childElementCount && el.childElementCount < 40 && !/^(HTML|BODY|SCRIPT|STYLE)$/.test(el.tagName) && holds(el.textContent) && ![...el.children].some((c) => holds(c.textContent))) el.textContent = '[hidden]';
  }
  return true;
})()`;
}

/** Keeps the journey in one tab: a link or form that opens a new window opens here instead. */
export const ONE_TAB_SCRIPT = `(() => {
  window.open = function (url) { if (url) { try { location.assign(new URL(url, location.href).href); } catch (e) {} } return null; };
  const here = (el) => { if (el && el.target && !/^_(self|parent|top)$/i.test(el.target) && !window.frames[el.target]) el.target = '_self'; };
  addEventListener('click', (e) => { const p = e.composedPath ? e.composedPath() : [e.target]; for (const n of p) if (n && n.tagName === 'A') here(n); }, true);
  addEventListener('submit', (e) => { here(e.target); if (e.submitter && e.submitter.formTarget) e.submitter.formTarget = '_self'; }, true);
  window.print = function () {};
})()`;

/** Everything the suggester needs from one page: its links, boxes and buttons, as a person reads them. */
export const INVENTORY_SCRIPT = `(() => { ${LIB}
  const own = (href) => { try { const u = new URL(href, location.href); return !/^https?:$/.test(u.protocol) ? null : u.host.replace(/^www\\./, '') === location.host.replace(/^www\\./, '') ? u.pathname + u.search : u.origin + u.pathname + u.search; } catch (e) { return null; } };
  const tidy = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const links = []; const seen = new Set();
  // Hidden links count too: on a phone, and on many desktops, "Sign in" is inside a menu.
  for (const a of all('a[href]') || []) { const p = own(a.getAttribute('href')); if (!p) continue; const t = tidy(textOf(a) || a.getAttribute('aria-label') || altOf(a)).slice(0, 80); const k = t + '|' + p; if (seen.has(k)) continue; seen.add(k); links.push({ text: t, path: p }); if (links.length >= 400) break; }
  const field = (el) => {
    const n = namesOf(el); const l = n.find((x) => x[1] === 'label' && x[0].length <= 60), p = n.find((x) => x[1] === 'placeholder' && x[0].length <= 60), near = n.find((x) => x[1] === 'nearby'), weak = n.find((x) => x[1] === 'weak');
    const pick = l ? ['label', l[0]] : p ? ['placeholder', p[0]] : near ? ['auto', near[0]] : weak ? ['auto', weak[0]] : null;
    return pick ? { name: tidy(pick[1]).replace(/[\\s*:]+$/, ''), how: pick[0], type: (el.tagName === 'TEXTAREA' ? 'textarea' : (el.type || 'text')).toLowerCase(), required: el.required === true || el.getAttribute('aria-required') === 'true' } : null;
  };
  const isSearch = (els, scope) => els.length <= 3 && (scope && (scope.getAttribute('role') === 'search' || !!scope.closest('search, [role=search]')) || els.some((x) => x.type === 'search' || /^(q|s|query|search|keyword|keywords|term)$/i.test(x.name || '') || /search/i.test([x.placeholder, x.getAttribute('aria-label')].join(' '))));
  const forms = []; const used = new Set();
  const add = (els, scope) => {
    const shown = els.filter((e) => visible(e)); shown.forEach((e) => used.add(e)); if (!shown.length) return;
    const btns = scope ? [...scope.querySelectorAll('button, input[type=submit], [role=button]')].filter((b) => visible(b) && b.getAttribute('type') !== 'button' ) : [];
    const oauth = /^(continue|sign ?in|log ?in|sign ?up) (with|using) /i;
    const sub = btns.find((b) => best(b) && !oauth.test(best(b)) && !/^(show|hide)\\b/i.test(best(b)));
    const fields = shown.map(field).filter(Boolean);
    if (fields.length) forms.push({ search: Boolean(isSearch(shown, scope)), password: shown.some((e) => e.type === 'password'), fields, submit: sub ? tidy(best(sub)).slice(0, 60) : null });
  };
  for (const f of all('form') || []) add([...f.querySelectorAll(TYPE)], f);
  const loose = (all(TYPE) || []).filter((e) => !used.has(e) && visible(e));
  if (loose.length) { let scope = loose[0]; while (scope && !loose.every((x) => scope.contains(x))) scope = scope.parentElement; while (scope && scope !== document.body && !scope.querySelector('button, input[type=submit]')) scope = scope.parentElement; add(loose, scope && scope !== document.body ? scope : null); }
  const buttons = []; for (const b of all('button, input[type=submit], [role=button]') || []) if (visible(b)) { const t = tidy(best(b)).slice(0, 80); if (t && !buttons.includes(t)) buttons.push(t); if (buttons.length >= 80) break; }
  const h = (all('h1') || []).find((x) => visible(x) && tidy(textOf(x))) || (all('h2') || []).find((x) => visible(x) && tidy(textOf(x)));
  return { path: location.pathname + location.search, title: tidy(document.title), heading: h ? tidy(textOf(h).split('\\n')[0]).slice(0, 120) : null, links, forms, buttons };
})()`;
