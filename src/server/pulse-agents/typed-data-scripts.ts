/** Page scripts for typed-data-agent.ts. Text, so they run as they are in any frame. */

/**
 * Runs before the page's own code. Two jobs: remember what is sent down a web socket (the
 * browser's request events do not show it), and take away the two ways out that a proxy cannot
 * close, peer connections and WebTransport.
 */
export const SOCKET_WATCH_SCRIPT = `(() => {
  const sent = [];
  Object.defineProperty(window, '__pulseSockets', { value: sent, enumerable: false });
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) { try { delete window[name]; } catch {} try { Object.defineProperty(window, name, { value: undefined, configurable: false }); } catch {} }
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    try { if (sent.length < 400) sent.push({ url: String(this.url), data: typeof data === 'string' ? data.slice(0, 20000) : '' }); } catch {}
    return send.apply(this, arguments);
  };
})()`;

/**
 * Finds the visible email, phone and name fields, and which companies own a form here. Fields
 * are remembered in the page; the caller refers to them by number.
 */
export const FIND_FIELDS_SCRIPT = `(() => {
  const roots = [document];
  for (let r = 0; r < roots.length && r < 40; r++) for (const el of roots[r].querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
  const all = roots.flatMap((r) => [...r.querySelectorAll('input')]);
  const visible = (el) => {
    const b = el.getBoundingClientRect(); const s = getComputedStyle(el);
    if (b.width < 24 || b.height < 10 || s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) < 0.05) return false;
    if (b.right < 0 || b.left > innerWidth) return false;
    for (let n = el.parentElement; n; n = n.parentElement) { const p = getComputedStyle(n); if (Number(p.opacity) < 0.05 || n.getAttribute('aria-hidden') === 'true') return false; }
    return true;
  };
  const clean = (t) => (t || '').replace(/\\s+/g, ' ').replace(/[*:]+\\s*$/, '').replace(/^\\s*[*]+/, '').trim().slice(0, 60);
  const labelOf = (el) => clean((el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute('aria-label') || el.placeholder || el.name || el.id);
  const kindOf = (el, label) => {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (!['text', 'email', 'tel', ''].includes(type) || el.disabled || el.readOnly) return null;
    const auto = (el.autocomplete || '').toLowerCase();
    const words = [el.name, el.id, el.placeholder, label].join(' ').toLowerCase().slice(0, 300);
    if (/^cc-|one-time-code|password|street|address-|postal/.test(auto) || /card|cvc|cvv|expir|iban|sort.?code|account.?n|otp|passcode|post.?code|\\bzip|search|coupon|voucher|promo|company|organi[sz]ation|business.?name|user.?name|domain|honey|leave.*blank/.test(words)) return null;
    if (type === 'email' || auto.includes('email') || /e-?mail/.test(words)) return 'email';
    if (type === 'tel' || auto.startsWith('tel') || /\\b(phone|telephone|mobile)\\b|phone.?(no|number)/.test(words)) return 'phone';
    if (/^(name|given-name|family-name)$/.test(auto) || /\\b(first|last|full|your|sur|given|family|fore)[\\s_-]?name\\b|^name\\b/.test(words)) return 'name';
    return null;
  };
  const found = [];
  for (const el of all) {
    if (!visible(el)) continue;
    const label = labelOf(el); const kind = kindOf(el, label);
    if (kind) found.push({ el, kind, label: label || kind, form: el.form });
  }
  // The form with the most to fill in first: that is the page's own form, not the footer's newsletter.
  const size = (f) => found.filter((x) => x.form === f.form).length;
  found.sort((a, b) => size(b) - size(a));
  const limits = { email: 2, phone: 1, name: 2 };
  const chosen = found.filter((f) => limits[f.kind]-- > 0);
  Object.defineProperty(window, '__pulseFields', { value: chosen.map((f) => f.el), enumerable: false, configurable: true });
  const providers = new Set();
  for (const root of roots) {
    for (const form of root.querySelectorAll('form[action]')) { try { const u = new URL(form.getAttribute('action'), location.href); if (/^https?:$/.test(u.protocol) && u.host !== location.host) providers.add(u.hostname); } catch {} }
    const marks = [['.hs-form, .hs-form-frame, .hbspt-form, [data-hs-forms-root]', 'HubSpot'], ['[class*="klaviyo-form"], [data-testid*="klaviyo"]', 'Klaviyo'], ['#mc_embed_signup, .mc4wp-form', 'Mailchimp'], ['form[id^="mktoForm"]', 'Marketo'], ['.formkit-form', 'convertkit.com'], ['[class*="_form_"][class*="activecampaign"], ._form', 'activehosted.com'], ['.cl-rootBox, .cl-component', 'clerk.com']];
    for (const [selector, company] of marks) if (root.querySelector(selector)) providers.add(company);
  }
  const text = (document.title || '') + ' ' + (document.body ? document.body.innerText.slice(0, 3000) : '');
  return {
    fields: chosen.map(({ kind, label }) => ({ kind, label })),
    providers: [...providers].slice(0, 20),
    blocked: /access denied|just a moment|verify (that )?you(?: a|')re (a )?human|are you a robot|attention required|request unsuccessful|pardon our interruption|checking your browser/i.test(text),
  };
})()`;

/** Puts the cursor in a field without a click. False: the page would not give it the cursor. `over`: what is typed next replaces what it holds. */
export const focusScript = (n: number, over = false) => `(() => {
  const el = window.__pulseFields && window.__pulseFields[${n}];
  if (!el || !el.isConnected) return false;
  el.scrollIntoView({ block: 'center' }); el.focus();${over ? " el.select();" : ""}
  let a = document.activeElement; while (a && a.shadowRoot) a = a.shadowRoot.activeElement;
  return a === el;
})()`;

/** What the field holds, without leaving it. */
export const heldScript = (n: number) => `(() => {
  const el = window.__pulseFields && window.__pulseFields[${n}];
  return el ? String(el.value).slice(0, 200) : '';
})()`;

/** Leaves the field the way a person moving on would, and says what it holds. */
export const leaveScript = (n: number) => `(() => {
  const el = window.__pulseFields && window.__pulseFields[${n}];
  if (!el) return '';
  const held = el.value; el.blur(); return String(held).slice(0, 200);
})()`;
