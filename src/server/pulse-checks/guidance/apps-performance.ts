import type { GuidanceTable } from "./types";

/** Web performance: headers, markup, lab scores, real-user figures and source rules. */
export const APPS_PERFORMANCE_GUIDANCE: GuidanceTable = {
  // ── Server and delivery ──
  compression: {
    problem: "Pages are sent without compression",
    why: "Visitors download several times more text than they need, which is slowest on phones.",
    fix: "Switch on Brotli or gzip for HTML, CSS, JavaScript, JSON and SVG. Most CDNs do it with one setting. In nginx use `gzip on; gzip_types text/css application/javascript application/json image/svg+xml;`. In Express use the `compression` middleware. Check with `curl -s -o /dev/null -D - -H 'Accept-Encoding: br, gzip' https://yourdomain` and look for `content-encoding`.",
    effort: "S",
  },
  caching_headers: {
    problem: "The page gives browsers no caching instructions",
    why: "Browsers and CDNs have to guess. Visitors may re-download things for nothing, or see an old version after you publish.",
    fix: "Send `Cache-Control` on every response. For public HTML use `public, max-age=0, s-maxage=60`; for fingerprinted files `public, max-age=31536000, immutable`; for signed-in pages `private, no-store`. In Next.js set it in `next.config` `headers()` or the route's response. Never mark a page with personal data `public`.",
    effort: "S",
  },
  vary_header: {
    problem: "A shared cache could send the wrong compressed version of a page",
    why: "The compressed response does not say it varies. A CDN could hand it to a client that cannot read it, which would see garbled text. It is uncommon with modern browsers.",
    fix: "Add `Vary: Accept-Encoding` to every compressed response. In nginx, `gzip_vary on;` does it. Express's `compression` middleware does it for you, so check nothing removes the header. If you also change content by language, add `Accept-Language`. Avoid `Vary: *`, which stops caching.",
    effort: "S",
  },
  server_timing: {
    problem: "The server does not share its own timings with the browser",
    why: "Nice to have: when a page is slow, your developers cannot see from the browser whether the database or something else is to blame.",
    fix: "Time the main steps and send them, for example `Server-Timing: db;dur=53, cache;desc=\"hit\"`. They appear in the Network panel under Timing. Use general names, not table names or query text, since every visitor can read the header. You can limit it to staging or signed-in staff.",
    effort: "M",
  },
  http2_enabled: {
    problem: "The server does not offer HTTP/2",
    why: "Older connections fetch only a few files at a time. Pages with many images and scripts take longer, especially on mobile.",
    fix: "Put the site behind a CDN, which turns HTTP/2 on for you, or enable it on the server. In nginx 1.25.1 and later add `http2 on;` beside `listen 443 ssl;`. In Apache, enable `mod_http2` and set `Protocols h2 http/1.1`. Check with `curl -sI --http2 https://yourdomain`, which should print `HTTP/2`.",
    effort: "S",
  },
  http3_quic_support: {
    problem: "HTTP/3 is not advertised",
    why: "Nice to have: HTTP/3 copes better with a patchy mobile signal. HTTP/2 is fine for most sites.",
    fix: "On Cloudflare, Fastly or CloudFront it is a single setting. On your own nginx (1.25 or later, built with HTTP/3) add `listen 443 quic reuseport;`, `http3 on;` and `add_header Alt-Svc 'h3=\":443\"; ma=86400' always;`, and open UDP port 443 in the firewall. Reload twice and check the Protocol column shows `h3`.",
    effort: "S",
  },
  early_hints_support: {
    problem: "The server does not send early hints",
    why: "Nice to have: early hints let the browser start fetching styles while the server is still preparing the page. It helps most when your server is slow to answer.",
    fix: "On Cloudflare, switch on Early Hints and send `Link: </styles.css>; rel=preload; as=style` headers from your pages for it to learn from. Limit it to one or two files every page needs. Compare Largest Contentful Paint before and after, and turn it off if nothing improves.",
    effort: "S",
  },
  stale_while_revalidate: {
    problem: "Pages are not served from cache while a new copy is fetched",
    why: "Nice to have: when a cached page expires, one visitor has to wait for the server. This setting lets them see the old copy while the new one loads.",
    fix: "On public pages, send `Cache-Control: public, s-maxage=60, stale-while-revalidate=600`, if your CDN supports it. In Next.js, `export const revalidate = 60` gives a similar effect. Do not use it on signed-in pages, or where being a few minutes out of date matters, such as stock or prices.",
    effort: "S",
  },
  immutable_cache_assets: {
    problem: "Files that never change are not marked as permanent",
    why: "Returning visitors' browsers may check again for files that cannot have changed. That adds small delays to each visit.",
    fix: "For files with a hash in the name, such as `/assets/app-3f9c1a2b.js`, send `Cache-Control: public, max-age=31536000, immutable`. Set it by path in your CDN, in nginx with a `location /assets/` block, or in your host's header settings. Do not apply it to HTML or to files whose name stays the same when edited.",
    effort: "S",
  },
  dns_ttl_optimized: {
    problem: "The domain's address record may expire very quickly",
    why: "If browsers have to look up the address on almost every visit, each one starts slightly slower.",
    fix: "In your DNS provider, look at the TTL on the A, AAAA or CNAME record for this domain. Set it to between 300 and 3600 seconds, and lower it only for a day or so before moving servers. `dig yourdomain @<your-nameserver>` shows the true value. Records proxied by Cloudflare are fixed at 300, which is fine.",
    effort: "S",
  },
  // ── Images ──
  next_gen_image_formats: {
    problem: "Photos are sent as JPEG or PNG, not a smaller modern format",
    why: "Pictures are often the heaviest part of a page. WebP and AVIF look the same at a much smaller size, so the page appears sooner.",
    fix: "Use your framework's image component: `next/image` converts automatically, and you can add `images: { formats: [\"image/avif\", \"image/webp\"] }`. Otherwise convert files with `sharp` or an image CDN and serve them with `<picture>` and a JPEG fallback. The Network panel should show the type as `avif` or `webp`.",
    effort: "M",
  },
  image_dimension_attributes: {
    problem: "Many images don't tell the browser their size",
    why: "The page can jump as pictures load. People lose their place, or tap the wrong button.",
    fix: "Add the picture's real pixel size to each tag, `<img src=\"team.webp\" width=\"1200\" height=\"800\" alt=\"...\">`, and keep it flexible with `img { max-width: 100%; height: auto; }`. For CMS images, store the size at upload and print it. Images in a box with a fixed `aspect-ratio` are already covered.",
    effort: "S",
  },
  image_width_height: {
    problem: "Some images load without their size being declared",
    why: "Text may move down each time a picture arrives, which is irritating to read and can cause mis-taps.",
    fix: "Set `width` and `height` on every `<img>`, or give its container an `aspect-ratio` such as `aspect-ratio: 16 / 9`. `next/image` needs its size or `fill` already. In Chrome's Performance panel, reload the page on a slow connection and check the Layout Shifts track stays empty.",
    effort: "S",
  },
  native_lazy_loading: {
    problem: "Images further down the page load straight away",
    why: "Visitors pay in time and data for pictures they may never scroll to, and those pictures compete with what is on screen.",
    fix: "Add `loading=\"lazy\"` to images and iframes that start below the first screen. Leave it off the main picture at the top, or it will appear later. `next/image` does this by default. Scroll with the Network panel open to see images load as you reach them.",
    effort: "S",
  },
  lcp_fetchpriority_hint: {
    problem: "The main image is not marked as the one to load first",
    why: "Nice to have: the browser may fetch less important things first, so the picture people came to see appears later than it could.",
    fix: "Find the largest item on first view in Chrome's Performance panel (LCP). If it is an image, add `fetchpriority=\"high\"` and make sure it is not `loading=\"lazy\"`. In React write `fetchPriority=\"high\"`. Do this for one image per page only. If the largest item is text, there is nothing to change.",
    effort: "S",
  },
  lovable_uploads_unoptimised: {
    problem: "Images are served exactly as they were uploaded",
    why: "A photo straight from a phone can be several megabytes. On mobile data that alone can make the page slow.",
    fix: "Resize each picture to about twice the width it is shown at, export it as WebP at around 75 to 80 quality, and replace the file under `/lovable-uploads/`. Or store images with an image service such as Cloudinary or Supabase Storage image transformations and request the size you need. Aim for under 200KB each.",
    effort: "M",
  },
  perf_depth_responsive_images: {
    problem: "Phones may be sent desktop-size images",
    why: "Someone on a phone may download a picture several times bigger than their screen can show.",
    fix: "Offer several widths: `<img src=\"hero-800.webp\" srcset=\"hero-400.webp 400w, hero-800.webp 800w, hero-1600.webp 1600w\" sizes=\"(max-width: 768px) 100vw, 50vw\">`. `next/image` builds the list for you, but still set `sizes`. In the browser's phone view, check `currentSrc` picks a small file.",
    effort: "M",
  },
  perf_depth_async_image_decode: {
    problem: "Images are not set to load or decode in the background",
    why: "Nice to have: on image-heavy pages, scrolling can stutter while pictures are prepared. On most pages people will not notice.",
    fix: "Add `loading=\"lazy\" decoding=\"async\"` to gallery, card and article images. Leave the main image at the top alone. If you have a shared image component, make these its defaults so every screen gets them in one change.",
    effort: "S",
  },
  // ── CSS, JavaScript and fonts ──
  critical_css_inlined: {
    problem: "The page waits for a separate stylesheet before showing anything",
    why: "On a slow connection visitors look at a blank screen for longer. With a small stylesheet on a good CDN, the gain is minor.",
    fix: "First make the stylesheet small: remove unused CSS and load page-specific styles separately. If the first paint is still slow, put the styles for the top of the page in a `<style>` block with a tool such as Beasties or Critical, and load the rest after. Measure First Contentful Paint before and after, and keep it only if it helps.",
    effort: "M",
  },
  css_appears_minified: {
    problem: "A stylesheet is sent with its spaces and comments left in",
    why: "Every visitor downloads characters that only developers need. The saving is small, but it is free.",
    fix: "Use your build tool's production mode: Vite and Next.js minify CSS by default, so check you are deploying the output of `npm run build` and not source files. For hand-written CSS, run `npx esbuild style.css --minify --outfile=style.min.css` and link to the new file. On WordPress, use your caching plugin's CSS option.",
    effort: "S",
  },
  js_appears_minified: {
    problem: "A JavaScript file is sent with its original formatting left in",
    why: "The download is larger than it needs to be, and phones take longer to process it. It can also mean a development build is live.",
    fix: "Deploy the production build: `npm run build` in Vite, Next.js and most tools minifies by default. For a single script, run `npx esbuild script.js --minify --outfile=script.min.js`. For a library, link its `.min.js` file. Open the file in the browser afterwards; it should be a few very long lines.",
    effort: "S",
  },
  render_blocking_scripts: {
    problem: "Scripts at the top of the page hold up everything else",
    why: "The browser stops and waits for each one before showing the page. If one is slow, visitors see a blank screen.",
    fix: "Add `defer` to scripts that need the page or each other in order, and `async` to independent ones such as analytics: `<script src=\"/app.js\" defer></script>`. Leave a script blocking only if it must run first, such as a consent manager. Then test menus, forms and tracking, as the running order changes.",
    effort: "S",
  },
  third_party_script_blocking: {
    problem: "Another company's script can hold up your page",
    why: "If their server is slow or down, your page waits too, and there is nothing you can do about it at the time.",
    fix: "Load it with `async`, using the vendor's current snippet, or in Next.js with `<Script src=\"...\" strategy=\"afterInteractive\" />`. Load chat and video only when someone clicks. Remove any you no longer use. To test, block the vendor's domain in DevTools and check your page still appears promptly.",
    effort: "S",
  },
  third_party_script_count: {
    problem: "The page loads scripts from many other companies",
    why: "Each one slows the page and can see what visitors do on it. If one is hacked, your visitors are affected.",
    fix: "List every outside script with its owner and purpose. Check your tag manager as well, since it adds more. Remove what nobody uses, drop duplicates such as two analytics tools, and load chat, video and heatmaps on demand or only where needed. Aim for five domains or fewer, and review the list every quarter.",
    effort: "M",
  },
  no_unused_javascript: {
    problem: "Visitors download a lot of code the page does not use",
    why: "A phone has to download and read all of it before the page is ready, which is slowest for people on older phones and mobile data.",
    fix: "In Chrome DevTools, open Coverage, reload, and see how much JavaScript goes unused. If it is most of the file, split it: lazy-load routes with `React.lazy` or `next/dynamic`, and import heavy charts, editors and maps only when they open. A bundle analyser shows which library to start with.",
    effort: "M",
  },
  module_script_type: {
    problem: "Scripts do not use the modern module format",
    why: "Nice to have: visitors will not notice. Many good frameworks, including Next.js, load ordinary scripts and work well.",
    fix: "No change is needed if a framework builds your site. If you write scripts by hand, switch to `<script type=\"module\" src=\"/app.js\"></script>`, which loads without blocking and lets you use `import`. Modules run in strict mode and do not share global variables, so test anything that relied on those.",
    effort: "S",
  },
  font_display_swap: {
    problem: "Text may stay invisible while the font loads",
    why: "On a slow connection people see a page with gaps where the words should be.",
    fix: "Add `font-display: swap;` to every `@font-face` rule, or `&display=swap` to the Google Fonts address. `next/font` does this by default. To reduce the jump when the font arrives, set `size-adjust` on the fallback font. Reload with the network set to Slow 4G: words should show at once.",
    effort: "S",
  },
  font_preload_hint: {
    problem: "The main font is not requested early",
    why: "Nice to have: text can change shape a moment after the page appears. It is a small visual annoyance.",
    fix: "Preload the one or two fonts used at the top of the page: `<link rel=\"preload\" href=\"/fonts/brand.woff2\" as=\"font\" type=\"font/woff2\" crossorigin>`. The `crossorigin` attribute is needed even on your own domain, or the font downloads twice. `next/font` preloads for you. Do not preload every weight, as that slows the page.",
    effort: "S",
  },
  woff2_font_format: {
    problem: "Fonts are sent in an older, larger format",
    why: "Visitors download bigger font files than they need, so text takes longer to appear in your brand's font.",
    fix: "Convert each font with `fonttools ttLib.woff2 compress Brand.ttf`, or download the WOFF2 from your font supplier (check the licence allows conversion). Then use `src: url(\"/fonts/brand.woff2\") format(\"woff2\");`. Every current browser supports it, so the old formats can go. Dropping characters you never use saves more.",
    effort: "S",
  },
  preconnect_hints: {
    problem: "The page does not warm up connections to other sites it uses",
    why: "Nice to have: fonts, images or checkout scripts from other domains start a little later. If everything comes from your own domain, there is nothing to gain.",
    fix: "For the two or three outside domains needed for the first screen, add `<link rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin>`. Use `crossorigin` for fonts, and leave it off for plain images and scripts. Use `dns-prefetch` for less urgent ones. Hosting fonts yourself is better still.",
    effort: "S",
  },
  resource_hints_comprehensive: {
    problem: "The page makes little use of loading hints",
    why: "Nice to have: hints tell the browser what it will need next, which can make pages feel quicker. Too many of them slow things down.",
    fix: "Add only what you can measure: `preload` for the main font or image, `preconnect` for one or two outside domains, and Speculation Rules or `prefetch` for the page people usually open next. `next/link` prefetches pages already. Remove any hint Chrome's console says was preloaded but not used.",
    effort: "S",
  },
  total_page_weight: {
    problem: "The page is heavier than 3MB",
    why: "It loads slowly on a phone and uses up people's mobile data. Some will leave before it finishes.",
    fix: "Sort Chrome's Network panel by size and start at the top. Usually it is images: resize them, use WebP or AVIF, and lazy-load those further down. Next, load video only when played, cut unused font weights, and split large JavaScript files. Aim for under 1.5MB on first load.",
    effort: "M",
  },
  // ── Web app features ──
  service_worker_present: {
    problem: "No sign of offline support was found on the page",
    why: "Nice to have: people who use the site like an app cannot open it without a signal. Most marketing sites do not need this.",
    fix: "Add a service worker only if offline use matters. Use Workbox, `vite-plugin-pwa` or Serwist for Next.js to cache the app's shell and show an offline page. Always fetch HTML from the network first, and never cache signed-in data for the wrong person. A bad service worker is hard to undo, so ship a way to unregister it.",
    effort: "M",
  },
  web_app_manifest_linked: {
    problem: "The site has no web app manifest",
    why: "People cannot install it neatly to their phone with your name and icon. This matters for a tool used often, and less for a brochure site.",
    fix: "Create `/manifest.webmanifest` with `name`, `short_name`, `start_url`, `display: \"standalone\"`, `theme_color` and icons at 192 and 512 pixels, and link it with `<link rel=\"manifest\" href=\"/manifest.webmanifest\">`. In the Next.js App Router, add `app/manifest.ts`. Chrome DevTools, Application, Manifest lists any errors.",
    effort: "S",
  },
  theme_color_defined: {
    problem: "The browser bar on phones is not set to your brand colour",
    why: "Nice to have: a purely visual touch in some mobile browsers.",
    fix: "Add `<meta name=\"theme-color\" content=\"#0b1f3a\">` to the `<head>` with your header's colour. If you have a dark theme, add a second tag with `media=\"(prefers-color-scheme: dark)\"`. In Next.js, export it from `viewport` as `themeColor`.",
    effort: "S",
  },
  // ── Lighthouse (lab) ──
  psi_performance: {
    problem: "The page scores below 90 for speed on a phone",
    why: "On an ordinary phone the page is slower than it should be to appear or respond, and slow pages lose visitors.",
    fix: "Run the page through PageSpeed Insights and work down its list from the largest saving. The usual order is images, then JavaScript, then outside scripts. Scores vary between runs, so take the middle of three, and use the real-user figures at the top to judge success. Add Lighthouse CI so later changes don't undo the work.",
    effort: "L",
  },
  psi_lcp: {
    problem: "The main content is slow to appear in a phone test",
    why: "Visitors look at a part-empty page. This is a simulated phone, so your own fast connection will not show it.",
    fix: "In PageSpeed Insights, open the LCP breakdown to see which part is slow. If the server is slow, cache the page. If the image starts late, put it in the HTML with `fetchpriority=\"high\"` and no lazy loading. If it is large, resize it and use AVIF or WebP. If it waits for scripts, render it on the server. Aim for 2.5 seconds or less.",
    effort: "M",
  },
  psi_cls: {
    problem: "The page jumps around while it loads in a phone test",
    why: "People lose their place or press the wrong thing as content moves.",
    fix: "PageSpeed Insights names the elements that move. Set `width` and `height` on images and video, give adverts and embeds a `min-height`, and show cookie banners over the page and not above it. Match fallback fonts with `size-adjust`. Animate with `transform`, not `top` or `height`. Aim for 0.1 or less.",
    effort: "M",
  },
  psi_fcp: {
    problem: "The screen stays blank for too long in a phone test",
    why: "Until something appears, people cannot tell whether the site is working, and some will leave.",
    fix: "Look for what delays the first paint: a slow server response, redirects, or styles and scripts in the `<head>`. Cache HTML on a CDN, remove redirects, add `defer` to scripts, and trim or inline the CSS for the top of the page. Aim for 1.8 seconds or less.",
    effort: "M",
  },
  psi_tbt: {
    problem: "Scripts keep the page busy, so early taps are slow to respond",
    why: "The page looks ready, but nothing happens when people press things. On cheaper phones it lasts longer.",
    fix: "Record a load in Chrome's Performance panel with 4x CPU slowdown and find tasks over 50ms. Remove or delay outside scripts, split large bundles, and hydrate only the interactive parts (Server Components in Next.js). Break up long loops with `await scheduler.yield()`, with a `setTimeout` fallback. Aim for 200ms or less.",
    effort: "L",
  },
  // ── Chrome UX Report (field) ──
  crux_overall: {
    problem: "Real visitors using Chrome are not getting a fast experience",
    why: "This comes from people who actually used your site, not a test. Google also uses these figures as one of its ranking signals.",
    fix: "Fix whichever of the three main figures is worst: loading (LCP), response to taps (INP) or movement (CLS). All three must be good at the 75th percentile to pass. The data covers 28 days, so improvements take about a month to show in full. Track them in Search Console's Core Web Vitals report.",
    effort: "L",
  },
  crux_lcp: {
    problem: "Real visitors wait too long for the main content",
    why: "A quarter of visits were slower still than this figure. Those people are the most likely to give up.",
    fix: "Find what is slow for real users with `onLCP` from `web-vitals/attribution`, which reports the element and the part that took longest. Common fixes: cache pages near visitors with a CDN, load the main image first, and avoid drawing it with JavaScript. The target is 2.5 seconds at the 75th percentile, measured over 28 days.",
    effort: "M",
  },
  crux_inp: {
    problem: "The page is slow to react when real visitors tap or click",
    why: "Buttons feel broken, so people press again or leave. It is worst on older phones.",
    fix: "Use `onINP` from `web-vitals/attribution` to learn which button and script are slow. Show feedback straight away, then do the heavy work after `await scheduler.yield()` or in a web worker. In React, wrap non-urgent updates in `startTransition` and avoid re-rendering large lists. The target is 200ms or less.",
    effort: "L",
  },
  crux_cls: {
    problem: "The page moves about for real visitors",
    why: "People tap the wrong thing or lose their place. This includes movement after loading, which a lab test misses.",
    fix: "Collect the moving element with `onCLS` from `web-vitals/attribution`. Reserve space for pictures, adverts, banners and anything loaded later, using `aspect-ratio` or `min-height`. Do not insert content above what someone is reading unless they asked for it. The target is 0.1 or less.",
    effort: "M",
  },
  crux_fcp: {
    problem: "Real visitors see a blank screen for too long",
    why: "The wait before anything appears is when people decide whether your site works at all.",
    fix: "Check the server response time first; if that is slow, fix it before anything else. Then remove redirect chains, `defer` scripts in the `<head>`, cut the CSS needed for the first screen, and use `font-display: swap`. The target is 1.8 seconds at the 75th percentile.",
    effort: "M",
  },
  crux_ttfb: {
    problem: "Your server is slow to answer real visitors",
    why: "Nothing can appear until the server replies, so every other part of the page starts late.",
    fix: "Serve public pages from a CDN cache close to visitors, or build them ahead of time (`revalidate` in Next.js). Send people straight to the final address with no redirects. For pages that must be fresh, find slow database queries, add indexes, and host near your customers. Aim for 0.8 seconds or less.",
    effort: "M",
  },
  // ── Source rules ──
  perf_depth_web_vitals_telemetry: {
    problem: "No sign the code measures speed for real visitors",
    why: "You will find out a release made the site slow from complaints, or not at all.",
    fix: "Install `web-vitals` and send `onLCP`, `onINP` and `onCLS` to your analytics with the page and release version. In Next.js use `useReportWebVitals`, or switch on Vercel Speed Insights or Sentry performance. Watch the 75th percentile for phones and desktops separately. If a hosted tool already does this, you are covered.",
    effort: "S",
  },
  perf_depth_bundle_budget: {
    problem: "No size limit for the site's code was found",
    why: "Nice to have: without one, pages get slower a little with each release, and no single change looks to blame.",
    fix: "Add `size-limit` with a limit just above today's size, for example `[{ \"path\": \"dist/assets/*.js\", \"limit\": \"180 KB\" }]`, and run `npx size-limit` in CI so an oversized change fails. Angular has `budgets` built in. Raise the limit only as a deliberate, reviewed change.",
    effort: "S",
  },
  perf_depth_route_code_splitting: {
    problem: "No on-demand loading of heavy features was found in the code",
    why: "First-time visitors may download editors, charts and admin screens they never open.",
    fix: "Your framework may already split by route (Next.js, Nuxt and SvelteKit do). For heavy parts within a page, use `const Chart = dynamic(() => import(\"./Chart\"))` in Next.js, `React.lazy` with `Suspense` elsewhere, or `defineAsyncComponent` in Vue. Start with the largest library your bundle analyser shows.",
    effort: "M",
  },
  perf_depth_passive_listeners: {
    problem: "Scroll or touch listeners are not marked as passive",
    why: "On phones, scrolling can feel sticky, because the browser has to check whether your code wants to stop it.",
    fix: "Add `{ passive: true }` to `touchstart`, `touchmove` and `wheel` listeners that never call `preventDefault()`. Browsers already do this for some of them on the whole page, but not on individual elements. Where you only track position, use `IntersectionObserver`. Keep listeners that do block scrolling, such as drag handles, non-passive.",
    effort: "S",
  },
  perf_depth_render_containment: {
    problem: "Long pages may be drawn in full, even the parts off screen",
    why: "Nice to have: very long feeds or dashboards can feel slow to open. Short pages gain nothing.",
    fix: "On large, separate sections, add `content-visibility: auto; contain-intrinsic-size: auto 600px;` with a height close to the real one. For lists of hundreds of rows, use a virtual list such as `@tanstack/react-virtual`. Record the page before and after in the Performance panel, and check that anchor links still land correctly.",
    effort: "S",
  },
  perf_depth_long_task_observer: {
    problem: "No code was found that records when scripts freeze the page",
    why: "Nice to have: when people say the site \"sticks\", you cannot see which script was to blame.",
    fix: "Register `new PerformanceObserver(report).observe({ type: \"long-animation-frame\", buffered: true })`, which names the script responsible in Chromium browsers, and also observe `type: \"longtask\"` for older ones. Send a small sample with the page and release version. Tools such as Sentry can collect this for you.",
    effort: "S",
  },
};
