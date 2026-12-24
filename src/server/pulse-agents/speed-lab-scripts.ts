/**
 * The speed lab's in-page code, as strings: a bundler that renames helpers would break
 * functions passed to the page (see rendered-a11y-scripts.ts).
 */

/** Names an element briefly enough to find it in the page's source. */
const HELPERS = `
  function hasSize(el) {
    if (el.hasAttribute('width') && el.hasAttribute('height')) return true;
    var cs = getComputedStyle(el);
    return (cs.aspectRatio && cs.aspectRatio !== 'auto') || cs.position === 'absolute' || cs.position === 'fixed';
  }
  function part(el) {
    if (el.id && /^[A-Za-z][\\w-]{0,40}$/.test(el.id)) return el.tagName.toLowerCase() + '#' + el.id;
    var cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter(function (c) { return /^[A-Za-z_-][\\w-]{0,30}$/.test(c); }).slice(0, 2) : [];
    return el.tagName.toLowerCase() + (cls.length ? '.' + cls.join('.') : '');
  }
  function describe(node) {
    var el = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!el || !el.tagName) return { selector: '', tag: '', text: '' };
    var path = [part(el)], up = el.parentElement;
    while (up && up !== document.body && path.length < 3 && path[0].indexOf('#') < 0) { path.unshift(part(up)); up = up.parentElement; }
    var text = (el.getAttribute('alt') || (el.innerText || '')).replace(/\\s+/g, ' ').trim().slice(0, 60);
    return { selector: path.join(' > ').slice(0, 140), tag: el.tagName.toLowerCase(), text: text };
  }
`;

/** Listens from before the first byte: paints, shifts, long jobs, and what loaded just before a shift. */
export const OBSERVE_SCRIPT = `(function () {
  if (window.top !== window) return;
  ${HELPERS}
  var S = { fcp: null, lcp: null, shifts: [], longTasks: [], imageLoads: [], fontLoads: [], lastTaskEnd: 0 };
  Object.defineProperty(window, '__pulseSpeed', { value: S, enumerable: false });
  function watch(type, fn) {
    try { new PerformanceObserver(function (list) { list.getEntries().forEach(function (e) { try { fn(e); } catch (_) {} }); }).observe({ type: type, buffered: true }); } catch (_) {}
  }
  watch('paint', function (e) { if (e.name === 'first-contentful-paint') S.fcp = e.startTime; });
  watch('largest-contentful-paint', function (e) {
    var el = e.element, r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    S.lcp = {
      ms: e.renderTime || e.loadTime || e.startTime, url: e.url || null, element: el ? describe(el) : null,
      width: r ? Math.round(r.width) : null, height: r ? Math.round(r.height) : null,
      lazy: !!el && el.getAttribute && el.getAttribute('loading') === 'lazy',
      priorityHigh: !!el && el.getAttribute && (el.getAttribute('fetchpriority') || '').toLowerCase() === 'high'
    };
    if (S.lcp.url && !S.lcp.priorityHigh) {
      document.querySelectorAll('link[rel~=preload][as=image]').forEach(function (l) {
        if (l.href === S.lcp.url || (l.getAttribute('imagesrcset') || '').length > 0) S.lcp.priorityHigh = true;
      });
    }
  });
  watch('layout-shift', function (e) {
    S.shifts.push({ score: e.value, atMs: e.startTime, recentInput: e.hadRecentInput, sources: (e.sources || []).slice(0, 5).map(function (s) {
      var a = s.previousRect, b = s.currentRect;
      return { element: describe(s.node), movedPx: Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)), area: Math.max(a.width * a.height, b.width * b.height) };
    }) });
    if (S.shifts.length > 200) S.shifts.shift();
  });
  watch('longtask', function (e) { S.longTasks.push({ startMs: e.startTime, durationMs: e.duration }); S.lastTaskEnd = e.startTime + e.duration; });
  document.addEventListener('load', function (ev) {
    var t = ev.target;
    if (!t || t.tagName !== 'IMG' || S.imageLoads.length > 300) return;
    S.imageLoads.push({ url: t.currentSrc || t.src, atMs: performance.now(), hasSize: hasSize(t), height: t.getBoundingClientRect().height });
  }, true);
  try {
    document.fonts.addEventListener('loadingdone', function (ev) {
      (ev.fontfaces || []).forEach(function (f) { S.fontLoads.push({ family: f.family.replace(/["']/g, ''), atMs: performance.now() }); });
    });
  } catch (_) {}
})()`;

/** Is the page finished? Asked every quarter of a second. */
export const STATE_SCRIPT = `(function () {
  var S = window.__pulseSpeed, nav = performance.getEntriesByType('navigation')[0];
  return { now: performance.now(), loadEnd: nav ? nav.loadEventEnd : 0, fcp: S ? S.fcp : null, lastTaskEnd: S ? S.lastTaskEnd : 0 };
})()`;

export const RESULT_SCRIPT = `(function () {
  var S = window.__pulseSpeed, nav = performance.getEntriesByType('navigation')[0];
  var blocking = performance.getEntriesByType('resource').filter(function (r) { return r.renderBlockingStatus === 'blocking'; }).map(function (r) { return r.name; });
  return {
    timeOrigin: performance.timeOrigin, url: location.href, blocking: blocking,
    page: { ttfbMs: nav && nav.responseStart > 0 ? nav.responseStart : null, fcpMs: S.fcp, lcp: S.lcp, shifts: S.shifts, longTasks: S.longTasks, imageLoads: S.imageLoads, fontLoads: S.fontLoads }
  };
})()`;

/** What the loaded page is made of: every image and its place, fonts, animations that never stop. */
export const INSPECT_SCRIPT = `(function () {
  ${HELPERS}
  var images = [];
  document.querySelectorAll('img').forEach(function (el) {
    var url = el.currentSrc || el.src;
    if (!/^https?:/.test(url) || !el.complete || !el.naturalWidth || images.length >= 200) return;
    var r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    images.push({ url: url, element: describe(el), shownW: r.width, shownH: r.height, top: r.top + scrollY, fit: cs.objectFit,
      lazy: el.loading === 'lazy', priorityHigh: el.fetchPriority === 'high', hasSize: hasSize(el) });
  });
  var fonts = [];
  try { document.fonts.forEach(function (f) { if (f.status === 'loaded') fonts.push({ family: f.family.replace(/["']/g, ''), display: f.display }); }); } catch (_) {}
  var animations = [], cheap = /^(transform|opacity|filter|backdropFilter|translate|scale|rotate|offset|computedOffset|easing|composite|offsetDistance)$/;
  try {
    document.getAnimations().forEach(function (a) {
      if (animations.length >= 10 || a.playState !== 'running' || !a.effect || a.effect.getTiming().iterations !== Infinity) return;
      var el = a.effect.target, r = el && el.getBoundingClientRect();
      if (!r || r.width * r.height < 100 || !el.checkVisibility || !el.checkVisibility()) return;
      var props = {};
      a.effect.getKeyframes().forEach(function (k) { Object.keys(k).forEach(function (p) { if (!cheap.test(p) && p.indexOf('--') !== 0) props[p] = 1; }); });
      var names = Object.keys(props).map(function (p) { return p.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }); });
      if (names.length) animations.push({ element: describe(el), properties: names.slice(0, 4) });
    });
  } catch (_) {}
  return { images: images, fonts: fonts, animations: animations, url: location.href };
})()`;

/** Runs in an empty page: the picture's true size, and what it comes to as WebP. */
export const convertScript = (base64: string, mime: string, width: number | null) => `(async function () {
  var bin = atob(${JSON.stringify(base64)}), bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  var bmp = await createImageBitmap(new Blob([bytes], { type: ${JSON.stringify(mime)} }));
  var out = { pixelW: bmp.width, pixelH: bmp.height, bytes: null };
  var w = ${width === null ? "bmp.width" : String(Math.max(1, Math.round(width)))}, h = Math.max(1, Math.round(bmp.height * w / bmp.width));
  if (w * h > 40e6) return out;
  var c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, w, h);
  var blob = await c.convertToBlob({ type: 'image/webp', quality: 0.8 });
  out.bytes = blob.type === 'image/webp' ? blob.size : null;
  return out;
})()`;

/** Work done in a fixed time, at full speed. Tells a busy server from a quiet one. */
export const HOST_SPEED_SCRIPT = `(function () {
  var end = performance.now() + 200, n = 0;
  while (performance.now() < end) { var s = ''; for (var i = 0; i < 1000; i++) s += String.fromCharCode(97 + (i * n) % 26); n += s.length ? 1 : 0; }
  return n;
})()`;
