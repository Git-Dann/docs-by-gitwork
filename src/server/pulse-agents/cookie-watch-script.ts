/**
 * Runs before a page's own code and writes down which script sets each cookie and storage key,
 * and for how long. The name, the script and the lifetime only: a value is never kept.
 */
export const COOKIE_WATCH_SCRIPT = `(() => {
  if (window.__pulseStored) return;
  const seen = [];
  Object.defineProperty(window, '__pulseStored', { value: seen, enumerable: false });
  const from = () => {
    const urls = (new Error().stack || '').match(/https?:\\/\\/[^\\s)]+/g) || [];
    return urls.length ? urls[0].replace(/:\\d+(?::\\d+)?$/, '').slice(0, 400) : null;
  };
  const note = (entry) => { if (seen.length < 400) seen.push(entry); };
  try {
    const own = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
    Object.defineProperty(Document.prototype, 'cookie', { configurable: true, enumerable: own.enumerable, get() { return own.get.call(this); }, set(text) {
      try {
        const t = String(text); const name = t.split('=')[0].trim().slice(0, 200);
        const age = /;\\s*max-age\\s*=\\s*(-?\\d{1,12})/i.exec(t); const until = /;\\s*expires\\s*=\\s*([^;]{5,60})/i.exec(t);
        const life = age ? Number(age[1]) : until ? Math.round((Date.parse(until[1]) - Date.now()) / 1000) : 0;
        if (name && !(life < 0)) note({ kind: 'cookie', name, script: from(), life: Number.isFinite(life) ? life : null });
      } catch {}
      return own.set.call(this, text);
    } });
  } catch {}
  try {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      try { if (this === window.localStorage) note({ kind: 'local-storage', name: String(key).slice(0, 200), script: from(), life: null }); } catch {}
      return set.call(this, key, value);
    };
  } catch {}
})()`;
