import type { GuidanceTable } from "./types";

/** The live website: headers, cookies, exposed files, DNS and data services. */
export const SECURITY_WEB_GUIDANCE: GuidanceTable = {
  // ── Content security policy ──
  csp_header: {
    problem: "The site has no Content-Security-Policy header",
    why: "This header limits which scripts a page may run. Without it, one injected script can read what customers type or act as them.",
    fix: "Send `Content-Security-Policy-Report-Only` first, for example `default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`. Add the outside services your pages use, watch the browser console for a week, then rename the header to `Content-Security-Policy`. In Next.js, set it in `headers()` or in middleware if you use a nonce.",
    effort: "M",
  },
  content_security_policy_nonce: {
    problem: "The security policy still lets injected scripts run",
    why: "The policy exists but allows any script written into the page, so it gives little protection if someone manages to insert one.",
    fix: "Create a new random value for each response and use it in both places: `script-src 'nonce-R4nd0m' 'strict-dynamic'` in the header and `<script nonce=\"R4nd0m\">` in the page. Then remove `'unsafe-inline'` from `script-src`, and move `onclick` attributes into scripts. If there is no `script-src` or `default-src` at all, add one. For static pages, use `'sha256-...'` hashes.",
    effort: "M",
  },
  csp_report_directive: {
    problem: "The security policy does not report what it blocks",
    why: "You will not know when it stops a real attack, or when it breaks part of your own site for customers.",
    fix: "Add `report-to csp; report-uri https://example.com/csp-reports` to the policy, and send `Reporting-Endpoints: csp=\"https://example.com/csp-reports\"`. The older `report-uri` covers browsers without the new one. Sentry and Report URI can collect these. Break the policy on a test page to see a report arrive.",
    effort: "S",
  },
  csp_frame_ancestors: {
    problem: "The security policy does not limit which sites can frame your pages",
    why: "Another site could show your page inside its own and trick people into clicking buttons they cannot see properly.",
    fix: "Add `frame-ancestors 'self'` to the `Content-Security-Policy` header, or `'none'` if nothing should frame you. To allow partners, name them: `frame-ancestors 'self' https://partner.example`. Remove any `*` or bare `https:`. It works only in the header, not in a `<meta>` tag.",
    effort: "S",
  },
  x_frame_options: {
    problem: "Any site can put yours in a frame",
    why: "A scam page can place your site underneath its own buttons, so a signed-in customer clicks something on your site without knowing.",
    fix: "Send `Content-Security-Policy: frame-ancestors 'self'`, plus `X-Frame-Options: SAMEORIGIN` for very old browsers. `ALLOW-FROM` is ignored by browsers, so list allowed partners in `frame-ancestors`. Check by loading your page in an `<iframe>` on another domain; it should refuse to appear.",
    effort: "S",
  },

  // ── Other response headers ──
  hsts_header: {
    problem: "Browsers are not told to always use https for this site",
    why: "A returning visitor's first request can go over http, where someone on the same Wi-Fi could intercept it and show a false page.",
    fix: "Send `Strict-Transport-Security: max-age=31536000` on https responses. Start with a small value such as `300`, check every page works, then raise it to a year. Add `includeSubDomains` only when all your subdomains have https, and leave out `preload` until you are sure, as it is slow to undo.",
    effort: "S",
  },
  x_content_type_options: {
    problem: "Browsers are allowed to guess what type of file they receive",
    why: "A file uploaded by a customer could be treated as a script or web page. The risk is small if your site accepts no uploads.",
    fix: "Send `X-Content-Type-Options: nosniff` on every response, from your host's header settings, `headers()` in Next.js or `add_header X-Content-Type-Options \"nosniff\" always;` in nginx. Then check that scripts and stylesheets still load, since files with a wrong `Content-Type` will now be refused.",
    effort: "S",
  },
  permissions_policy: {
    problem: "The site does not clearly limit camera, microphone and location use",
    why: "Nice to have: browsers already block these for embedded sites by default. A clear policy also stops a compromised script or loose setting from asking for features you never use.",
    fix: "Send `Permissions-Policy: camera=(), microphone=(), geolocation=()`, using `(self)` for any feature your own pages need, for example `geolocation=(self)`. Remove any `=*`. If you still send the older `Feature-Policy`, replace it; the format is different. Test maps, video calls or payments if you have them.",
    effort: "S",
  },
  referrer_policy: {
    problem: "The site does not state how much of its web address to share",
    why: "Nice to have: current browsers already send other sites only your domain name. Setting it yourself means private parts of an address stay private in older browsers too.",
    fix: "Send `Referrer-Policy: strict-origin-when-cross-origin`, or `same-origin` if pages have private details in their addresses. Follow a link to another site and check the `Referer` request header in the browser's network panel.",
    effort: "S",
  },
  cross_origin_opener_policy: {
    problem: "Other sites' windows can stay connected to yours",
    why: "Nice to have: a page that opened yours keeps a link to it and could send that tab to a false page later.",
    fix: "Send `Cross-Origin-Opener-Policy: same-origin-allow-popups`, which is safe with most \"Sign in with\" and payment pop-ups. Use `same-origin` if you have none. Test sign-in and checkout afterwards, because the strict setting breaks pop-ups that report back to your page.",
    effort: "S",
  },
  cross_origin_resource_policy: {
    problem: "Any website can embed files from yours",
    why: "Nice to have: it lets other sites load your images and files, and in rare cases learn something from them.",
    fix: "Send `Cross-Origin-Resource-Policy: same-site` on pages and private files. Use `cross-origin` for anything others should load, such as logos, email images, social share pictures or a public script. Check that images still appear when you share a link.",
    effort: "S",
  },
  cross_origin_embedder_policy: {
    problem: "The site has not switched on full isolation from other sites",
    why: "Nice to have: most sites do not need it. It matters only if you use certain advanced browser features, such as shared memory for heavy processing.",
    fix: "Leave it unless you use `SharedArrayBuffer` or similar. If you do, send `Cross-Origin-Embedder-Policy: credentialless` (or `require-corp`, which Safari needs) with `Cross-Origin-Opener-Policy: same-origin`. Embedded videos, maps and payment frames may stop working, so test in report-only mode first. `self.crossOriginIsolated` should then be `true`.",
    effort: "M",
  },
  cors_policy: {
    problem: "This page allows other websites to read it",
    why: "For a public page that is harmless. If the same setting reaches pages for signed-in customers and allows cookies, another site could read their details.",
    fix: "Remove `Access-Control-Allow-Origin` from ordinary web pages, which do not need it. Keep it for APIs, naming each allowed site exactly and adding `Vary: Origin`. Send a request with `Origin: https://evil.test`; if that address comes back in the header, your server is repeating whatever it is given and needs a fixed list.",
    effort: "S",
  },
  cors_not_wildcard: {
    problem: "The response tells browsers that every website may read it",
    why: "That is fine for public files. It becomes a problem if the same rule covers private data or an internal system.",
    fix: "Find where `Access-Control-Allow-Origin: *` is added, often a host-wide header rule, and limit it to paths that are public, such as fonts or an open API. For the rest, name your own sites or send no header. Check a signed-in API address separately, since this looked only at the page.",
    effort: "S",
  },
  cors_credentials_restricted: {
    problem: "The site allows all origins and sign-in cookies together",
    why: "Browsers refuse this pair, so requests that rely on it will fail. The usual quick fix, echoing any site, would be far more dangerous.",
    fix: "Decide which you need. For public data, keep `Access-Control-Allow-Origin: *` and remove `Access-Control-Allow-Credentials`. For signed-in calls from another of your domains, return that one exact address with `Access-Control-Allow-Credentials: true` and `Vary: Origin`.",
    effort: "S",
  },
  server_header_leakage: {
    problem: "The Server header shows the web server's version",
    why: "It tells attackers which known flaws to try. Keeping the server updated matters more than hiding the number.",
    fix: "In nginx set `server_tokens off;`. In Apache set `ServerTokens Prod` and `ServerSignature Off`. Reload, then run `curl -I https://your-site/` and check no number appears after the name. Update the server at the same time if it is behind.",
    effort: "S",
  },
  no_server_version: {
    problem: "Visitors can see the exact version of your server software",
    why: "Scanning tools collect these numbers so they can find sites running versions with known faults.",
    fix: "Turn the version off in the server's own settings (`server_tokens off;` for nginx, `ServerTokens Prod` for Apache), or have your CDN remove the `Server` header. Do the same for error pages, which often print it at the bottom. Then install any pending security updates.",
    effort: "S",
  },
  no_x_powered_by: {
    problem: "The site announces which framework it is built with",
    why: "Nice to have: it is not a flaw in itself, but it gives attackers a small head start for no benefit to you.",
    fix: "In Next.js set `poweredByHeader: false` in `next.config.js`. In Express use `app.disable(\"x-powered-by\")`. In PHP set `expose_php = Off`. In IIS, remove `X-Powered-By` under `customHeaders` in `web.config`. Check the header is gone with `curl -I`.",
    effort: "S",
  },
  crawl_security_headers_consistent: {
    problem: "Some pages are missing security headers the homepage has",
    why: "People often arrive on an inner page from a search or email. Those pages do not have the protection you set up.",
    fix: "Move the headers to one place that covers every address: `source: \"/:path*\"` in Next.js `headers()`, `/*` in a `_headers` file, or the `server` block in nginx. In nginx, any `add_header` inside a `location` replaces the outer ones, so repeat them there. Check the pages listed, and an error page, with `curl -I`.",
    effort: "S",
  },

  // ── Cookies ──
  secure_cookie_attributes: {
    problem: "Some cookies are missing the Secure or SameSite setting",
    why: "Without them, a cookie can travel over an unencrypted connection or be sent along when another site makes a request to yours.",
    fix: "Set both on each cookie named: `Set-Cookie: id=...; Path=/; Secure; SameSite=Lax`. In Express, `res.cookie(\"id\", v, { secure: true, sameSite: \"lax\" })`. For cookies set by an analytics or chat tool, look in that tool's settings; for ones set by your CDN, there may be nothing to change.",
    effort: "S",
  },
  session_cookie_httponly: {
    problem: "Scripts on the page can read a sign-in cookie",
    why: "If a harmful script gets on to the page, it can copy the cookie and use the customer's account from elsewhere.",
    fix: "Add `HttpOnly` to the session cookie on the server, for example `res.cookie(\"session\", v, { httpOnly: true, secure: true, sameSite: \"lax\" })`. A CSRF token cookie that your own script must read is the exception and can stay as it is. In the console, `document.cookie` should not show the session.",
    effort: "S",
  },
  session_cookie_samesite: {
    problem: "Some cookies do not say whether other sites may trigger them",
    why: "Browsers treat this differently when it is not stated, so another site may be able to make requests using a customer's session.",
    fix: "Add `SameSite=Lax` to ordinary cookies and `SameSite=Strict` where people never arrive from outside links. If a cookie must work inside another site's frame, use `SameSite=None; Secure` and protect forms with CSRF tokens. Test signing in through Google or a bank page afterwards.",
    effort: "S",
  },
  csrf_protection_signals: {
    problem: "No sign of protection against forged form requests was seen",
    why: "If forms rely only on a cookie, another site could submit one as your customer, such as changing their email. Many modern sites are protected in ways that do not show in the page.",
    fix: "Check that session cookies have `SameSite=Lax` and that nothing changes data on a GET request. For extra cover, reject POST, PUT and DELETE requests whose `Origin` header is not your site, or use your framework's tokens (`{% csrf_token %}` in Django, `@csrf` in Laravel). Submit a copy of a form from another domain; it should be refused.",
    effort: "S",
  },

  // ── Scripts, mixed content and forms ──
  subresource_integrity: {
    problem: "Scripts or styles from other sites are loaded without a safety check",
    why: "If that other site is hacked, it can send changed code to your visitors, including on pages where they type passwords or card details.",
    fix: "Simplest is to host the file yourself. Otherwise use a fixed version and add its hash: `<script src=\"https://cdn.example/lib@1.2.3/lib.min.js\" integrity=\"sha384-...\" crossorigin=\"anonymous\">`. Get the hash with `openssl dgst -sha384 -binary lib.min.js | openssl base64 -A`. Do not add one to scripts that change often, such as Stripe or Google Tag Manager, or they will stop loading.",
    effort: "S",
  },
  no_mixed_content: {
    problem: "The page refers to files over plain http",
    why: "Browsers block some of these and may mark the page as not fully secure, so parts can be missing or customers put off.",
    fix: "Change each `http://` address for an image, script, style or frame to `https://`, checking the file exists there. For old addresses stored in a CMS, search and replace in the database. As a safety net, send `Content-Security-Policy: upgrade-insecure-requests`. The browser console lists any that remain.",
    effort: "S",
  },
  crawl_mixed_content: {
    problem: "Some pages load files over an insecure connection",
    why: "Browsers block insecure scripts and styles, so parts of those pages may not work. Insecure images can fail or cost the page its secure mark.",
    fix: "Open each page listed and replace the `http://` address with `https://`, or host the file yourself. If many pages share the problem, fix it in the template or run a search and replace on stored content. Adding `upgrade-insecure-requests` to your content security policy covers any you miss.",
    effort: "S",
  },
  crawl_insecure_forms: {
    problem: "A form sends what people type over an unencrypted connection",
    why: "Names, messages or passwords can be read on the way, and browsers may warn people before they submit.",
    fix: "Change the form's `action` to an `https://` address, or a relative one such as `/contact`. If an outside form service gave you the address, use its https version. Submit the form with the network panel open and check that the request goes to `https` with no http step first.",
    effort: "S",
  },
  dependency_audit_clean: {
    problem: "The page loads an old jQuery or AngularJS with known flaws",
    why: "These versions have published weaknesses that can let someone run their own script in a visitor's browser.",
    fix: "Update jQuery to the latest 3.x or 4.x, adding `jquery-migrate` for a while to log anything that breaks. AngularJS reached its end of life in 2022, so plan to replace those parts; until then use 1.8.3. In WordPress, update the core, theme and plugins, as one of them usually supplies the old copy.",
    effort: "M",
  },
  no_exposed_source_maps: {
    problem: "The page points to source maps that may reveal your original code",
    why: "Anyone can then read your front-end code with its comments. That is not a break-in, but it makes your product easier to copy and study.",
    fix: "Turn public maps off: `productionBrowserSourceMaps: false` in Next.js (the default) or `build.sourcemap: false` in Vite. If you need them for error tracking, use `\"hidden\"` in Vite, upload the maps to that tool and delete the `.map` files before deploying. Opening a script's address with `.map` on the end should give a 404.",
    effort: "S",
  },
  psi_best_practices: {
    problem: "Google's best-practices score for the page is low",
    why: "The score covers browser errors, old libraries, insecure requests and similar faults. Some of them affect what visitors see or how safe the page is.",
    fix: "Run the page through PageSpeed Insights or Chrome's Lighthouse panel and open the Best Practices section. Fix failed items in order: insecure requests and known-flaw libraries first, then console errors, images shown at the wrong shape and outdated browser features. Run it again after each change; third-party scripts may account for some of what is left.",
    effort: "M",
  },

  // ── Secrets visible on the page ──
  no_api_keys_in_html: {
    problem: "A secret key can be read in the page's source",
    why: "Anyone can view the source, copy the key and use the service at your expense or reach your data.",
    fix: "Replace the key at its provider now and look at its recent use. Then move the call to a server route and keep the new key in an environment variable without a `NEXT_PUBLIC_` or `VITE_` prefix. Search the published page for the key's first few characters to confirm it has gone, and clear your CDN cache.",
    effort: "M",
  },
  secret_scanning_github: {
    problem: "A server password or private key is in the page's HTML",
    why: "It was meant to stay on your server. Whoever finds it may be able to read your database or act through your accounts.",
    fix: "Cancel or change the credential straight away, then find how it got there: often a whole settings object is passed to the page, for example through `getServerSideProps` or a template. Send only the named fields the page needs. Clear cached copies and check the service's logs for use you do not recognise.",
    effort: "M",
  },
  no_service_role_key_exposed: {
    problem: "A key with full access is included in the website's code",
    why: "A Supabase service key ignores every data rule, so anyone who finds it can read, change or delete everything. Other secret keys can be used in your name.",
    fix: "Replace the key now. In Supabase, create a new secret key and disable the old one; for legacy keys, change the JWT secret. Use only the publishable or `anon` key in the browser, and do privileged work in a server route or edge function that checks who is asking. Rebuild, then search the published `.js` files for the old key.",
    effort: "M",
  },
  no_public_secret_env: {
    problem: "A setting named like a secret is published in the website's code",
    why: "Anything starting `NEXT_PUBLIC_` is copied into files every visitor downloads. If the value really is secret, it is already public.",
    fix: "Look at the value. If it is private, replace it at the provider, drop the `NEXT_PUBLIC_` prefix and use it only in server code. If it is meant to be public, such as a map token limited to your domain, rename it so nobody mistakes it, for example `NEXT_PUBLIC_MAPBOX_PUBLISHABLE_KEY`. Rebuild, because old values stay in earlier builds.",
    effort: "S",
  },
  builder_paid_provider_from_browser: {
    problem: "The site calls a paid service directly from visitors' browsers",
    why: "The key for those calls has to be in the browser too, so anyone can copy it and spend your money on AI, email, SMS or payments.",
    fix: "Replace the key, then move the call into a server route or edge function, such as a Supabase Edge Function with the key stored by `supabase secrets set`. Have it check the person is signed in and limit how often they can call. Set a monthly spending cap with the provider. The network panel should show calls only to your own domain.",
    effort: "M",
  },

  // ── Databases open to the public ──
  supabase_rls_enforced: {
    problem: "Database rows may be readable without signing in",
    why: "The key in your website lets anyone query the database. Where a table has no row-level rules, strangers can read it, including customers' details.",
    fix: "In Supabase, open the Security Advisor and fix each table it lists: `alter table public.profiles enable row level security;` then `create policy \"own profile\" on public.profiles for select to authenticated using ((select auth.uid()) = id);`. If a table is meant for everyone, such as blog posts, keep reading open and allow no public writes. For the rest, query `/rest/v1/profiles?select=*` with only the public key; it should return an empty list or an error.",
    effort: "M",
  },
  firebase_rules_locked: {
    problem: "The Firebase database may be readable without signing in",
    why: "Anyone who finds your project's name, which is in the website, could read the data. If writing is open too, they could change or delete it.",
    fix: "Replace open rules with ones tied to the owner: `match /users/{uid} { allow read, write: if request.auth != null && request.auth.uid == uid; }` in Firestore, or `\".read\": \"auth != null && auth.uid === $uid\"` under `users/$uid` in Realtime Database. Deploy with `firebase deploy --only firestore:rules,database`, and test signed-out reads in the emulator.",
    effort: "M",
  },
  bubble_data_api_open: {
    problem: "Records from the Bubble app can be read without signing in",
    why: "Anyone who guesses the address can download your customers' data, with no trace in the app itself.",
    fix: "In Bubble, open Data, then Privacy, and add a rule for every data type, such as \"This User is Current User\", clearing the boxes for everyone else. Under Settings, then API, untick each type the Data API does not need, or switch it off. Open `/api/1.1/obj/user` in a private window; it should show an error or no records. Treat what was exposed as seen, and ask your adviser whether you must report it.",
    effort: "M",
  },
  bubble_version_test_exposed: {
    problem: "Anyone can open the test version of your Bubble app",
    why: "It may show unfinished features and test accounts, and customers could sign up there by mistake.",
    fix: "In Bubble, open Settings, then General, and set a username and password for the development version. Check that the test database holds no real customer data, and that its privacy rules are as strict as the live ones. Visit `/version-test` in a private window; it should ask for a password.",
    effort: "S",
  },

  // ── Files and tools left open ──
  no_exposed_env: {
    problem: "The site's .env file can be downloaded by anyone",
    why: "It normally holds database passwords and service keys. Automated scanners look for this exact file all day, so assume it has been copied.",
    fix: "Block it first: `location ~ /\\. { deny all; }` in nginx (allow `/.well-known/` separately), or move the file out of the web folder. Then replace every password and key in it, and check each service's logs. Point the web server at a `public` folder, not the project root. `curl -I https://your-site/.env` should return 403 or 404.",
    effort: "M",
  },
  no_exposed_env_variants: {
    problem: "A production or Docker environment file can be downloaded",
    why: "`.env.prod` and `.env.docker` hold the same kind of passwords as `.env`, and whoever finds one can use them straight away.",
    fix: "Delete the file from the server's web folder, then replace each credential it contained. Add `.env*` to `.dockerignore` so it is not copied into the image, and pass live values in when the container starts. Block every path beginning with a dot, apart from `/.well-known/`, so a new file name cannot cause this again.",
    effort: "M",
  },
  no_exposed_git: {
    problem: "The site's git folder is open to the public",
    why: "Anyone can rebuild your whole codebase and its history from it, including passwords that were later deleted.",
    fix: "Block the folder now: `location ~ /\\.git { deny all; }` in nginx or `RedirectMatch 404 /\\.git` in Apache. Change how you deploy so that only built files are copied, not a `git clone` in the web folder. Then replace any secret that was ever committed. `/.git/HEAD` should return 403 or 404.",
    effort: "M",
  },
  no_exposed_git_config: {
    problem: "The file /.git/config can be read by anyone",
    why: "It shows where your code is kept and sometimes contains an access token. It usually means the rest of the folder can be downloaded as well.",
    fix: "Look at the `url =` line in the file; if it contains a token or password, cancel it now. Block `/.git` at the web server or CDN, and remove the folder from the live site. Confirm `/.git/config`, `/.git/HEAD` and `/.git/index` all return 403 or 404.",
    effort: "S",
  },
  no_exposed_backup: {
    problem: "A database or settings backup can be downloaded from the site",
    why: "One file could hand over all your customer data or your passwords.",
    fix: "Delete the file, or move it to private storage, straight away. Check the server logs for who downloaded it. Replace any passwords inside, and reset customers' sessions if it held them. If personal data was exposed, ask your adviser at once about reporting, because deadlines can be short. Have future backups written outside the web folder.",
    effort: "M",
  },
  no_exposed_phpinfo: {
    problem: "A PHP information page is open to everyone",
    why: "It lists the server's versions, folders and settings, and sometimes passwords held in environment variables.",
    fix: "Delete `phpinfo.php` or `info.php` from the server. If the page showed any password or key under Environment, replace it. When you need the details, run `php -i` on the server instead. Both addresses should then return 404.",
    effort: "S",
  },
  no_exposed_admin: {
    problem: "An admin area opens without asking for a sign-in",
    why: "Anyone who finds the address may be able to see customers' details or change the site. If it is a public demo, make sure it holds no real data.",
    fix: "Take the page offline or restrict it to your own IP addresses until it is fixed. Then check for a signed-in admin on the server for every admin page and API route, not only by hiding links. Add two-step sign-in. Open the address in a private window; it should send you to sign in. Review recent changes for anything you did not make.",
    effort: "M",
  },
  no_debug_endpoints: {
    problem: "A developer debugging tool is open on the live site",
    why: "Tools such as Telescope, Horizon and Clockwork show requests, emails and jobs, which can include customers' details and tokens.",
    fix: "Turn it off in production, for example `TELESCOPE_ENABLED=false` or `CLOCKWORK_ENABLE=false`, or install it with `composer require --dev`. If you use Horizon or Telescope live, set the `viewHorizon` or `viewTelescope` gate to named staff and make sure `APP_ENV=production`, because both are open in the `local` environment. Clear recorded data that held secrets.",
    effort: "S",
  },
  no_exposed_ds_store: {
    problem: "A hidden Mac folder file is published with the site",
    why: "It lists the names of files in that folder, which can reveal pages or backups you did not mean to share. The contents of those files are not exposed.",
    fix: "Delete it with `find . -name .DS_Store -delete`, add `.DS_Store` to `.gitignore`, and run `git rm --cached` on any that are tracked. Deploy from a build server so files from someone's Mac are never uploaded. Then check that nothing named in it is private and reachable.",
    effort: "S",
  },
  no_exposed_composer_json: {
    problem: "Visitors can download the site's composer.json file",
    why: "It lists the PHP libraries you use, which helps someone look for known flaws. It also suggests that the whole project folder is open.",
    fix: "Point the web server at the project's `public` folder (`root /var/www/app/public;` in nginx), so nothing above it can be reached. If your host does not allow that, block `composer.json`, `composer.lock` and `/vendor`. Check each address returns 403 or 404, and check `/.env` at the same time.",
    effort: "S",
  },
  no_exposed_package_json_root: {
    problem: "Visitors can download the site's package.json file",
    why: "It shows your libraries and internal scripts. That is a small leak, but it often means project files are being served that should not be.",
    fix: "Publish only the build output, such as `dist`, `out` or `build`, not the project folder. In Express, use `express.static(\"dist\")` in place of `express.static(\".\")`. Then check that `/package-lock.json`, `/.env` and your server files return 404 too.",
    effort: "S",
  },
  no_exposed_swagger_open: {
    problem: "The API's interactive documentation is open to everyone",
    why: "If the API is meant for the public, this is fine. If not, it gives a stranger a full list of addresses and a page to try them from.",
    fix: "For a private API, serve the docs only outside production, or put them behind staff sign-in. In FastAPI use `FastAPI(docs_url=None, redoc_url=None, openapi_url=None)`; in Spring set `springdoc.api-docs.enabled=false` and `springdoc.swagger-ui.enabled=false`. Block the raw file, such as `/openapi.json`, as well as the page.",
    effort: "S",
  },
  no_exposed_actuator: {
    problem: "The server's Spring Boot management pages are open to the internet",
    why: "Depending on which are on, anyone may see settings, recent requests or a copy of the app's memory, which can contain passwords.",
    fix: "Block `/actuator` at the proxy or firewall now. Then set `management.endpoints.web.exposure.include=health`, move the rest to an internal port with `management.server.port`, and require an admin role. If `/actuator/env` or `/actuator/heapdump` was open, replace the passwords and keys the app uses.",
    effort: "S",
  },
  no_exposed_prometheus_metrics: {
    problem: "The server's internal metrics are open to everyone",
    why: "They can show traffic, error rates, page names and sometimes business figures. A competitor or attacker can watch them over time.",
    fix: "Serve metrics on a separate port that only your monitoring system can reach, or restrict the path: `location /metrics { allow 10.0.0.0/8; deny all; }` in nginx. If the collector is outside your network, require a bearer token. Check from your phone's mobile connection that `/metrics` no longer loads.",
    effort: "S",
  },
  no_graphql_introspection_prod: {
    problem: "The website's GraphQL service describes itself to anyone who asks",
    why: "A stranger can list every type and action in it, including ones no page uses. If the API is meant to be public, this is expected.",
    fix: "Turn it off for the live site: `introspection: false` in Apollo Server, `useDisableIntrospection()` from `@graphql-yoga/plugin-disable-introspection` in Yoga, or your hosted service's setting. Treat it as tidying, not protection: each resolver must still check who is asking. A query for `__schema` on `/graphql` should then return an error.",
    effort: "S",
  },
  sql_error_exposure: {
    problem: "A database error message is showing on the page",
    why: "Visitors see a broken page, and the message tells an attacker which database you use and where to push.",
    fix: "Turn off error display (`display_errors = Off` in PHP, or your framework's debug setting) and show a plain error page, with the detail sent to your logs. Then find the query that failed and pass its values as parameters, not joined text. Load the page again, and try a `'` in any related address or form field.",
    effort: "M",
  },

  // ── Limits on abuse ──
  rate_limiting_headers: {
    problem: "The API does not tell callers how many requests they may make",
    why: "Nice to have: honest integrations cannot slow down in time and hit your limit by surprise. It can also mean there is no limit.",
    fix: "First confirm a limit exists. Then return `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`, and send `Retry-After` with every 429. `express-rate-limit` does this with `standardHeaders: true, legacyHeaders: false`. Describe the limits in your API documentation.",
    effort: "S",
  },
  brute_force_protection: {
    problem: "No sign of a limit on password guesses was seen",
    why: "Without one, someone can try thousands of stolen passwords on your customers' accounts. This cannot always be seen from outside, so check your sign-in service first.",
    fix: "If you use Auth0, Clerk, Supabase or similar, check its attack-protection settings. If you built your own, limit attempts by account and by IP address, for example 5 in 15 minutes, on sign-in, password reset and one-time codes. Give the same message for a wrong email or password. Fail ten times on a test account and expect a 429 or a wait.",
    effort: "M",
  },
  bot_protection_present: {
    problem: "No protection against automated sign-ups or spam was seen",
    why: "Nice to have: if you have public forms, bots can fill them with spam or create false accounts. A site without forms does not need it.",
    fix: "Add Cloudflare Turnstile or hCaptcha to sign-up, contact and password-reset forms only. Put the widget on the form and check its token on your server (`https://challenges.cloudflare.com/turnstile/v0/siteverify`) before doing anything else, since the widget alone stops nothing. Submit the form without a token to confirm it is refused.",
    effort: "S",
  },

  // ── DNS, email and certificates ──
  spf_record: {
    problem: "Mail servers cannot rely on this domain's list of approved senders",
    why: "The list (an SPF record) is missing, or it is there and stops working part way through. Real email from your domain is then more likely to go to spam, and false email is harder to spot.",
    fix: "If there is no record, add one TXT record listing your senders, such as `v=spf1 include:_spf.google.com include:sendgrid.net ~all`, using the text each provider gives you. If it needs more than 10 lookups, remove senders you no longer use, or give a costly one its own subdomain such as `news.example.com`. Remove any include that leads nowhere. If the name never sends email, publish `v=spf1 -all`.",
    effort: "S",
  },
  dmarc_record: {
    problem: "Receivers are not told to reject email that fakes this domain",
    why: "A scammer can send invoices or password requests that appear to come from you. Google and Yahoo also expect a DMARC record from bulk senders.",
    fix: "Add a TXT record at `_dmarc.example.com`: `v=DMARC1; p=none; rua=mailto:dmarc@example.com`. Read the reports for a few weeks, set up DKIM and SPF for each real sender, then change to `p=quarantine` and later `p=reject`. If subdomains are covered by `sp=none`, tighten that too.",
    effort: "M",
  },
  caa_dns_record: {
    problem: "Any certificate company can issue a certificate for this domain",
    why: "Nice to have: a CAA record limits this to the companies you use, lowering the chance of a certificate being issued to someone else by mistake.",
    fix: "Find your current issuer in the browser's certificate details, then add a DNS record such as `example.com. CAA 0 issue \"letsencrypt.org\"`. Add one for every issuer your host, CDN or email provider uses, or their next renewal will fail. Check with `dig CAA example.com`.",
    effort: "S",
  },
  dnssec_enabled: {
    problem: "The domain's DNS answers are not signed",
    why: "Nice to have: signing helps some networks spot false DNS answers that would send people elsewhere. Many large sites run without it.",
    fix: "If your DNS provider offers one-click DNSSEC, turn it on and copy the DS record it gives you to your domain registrar. Turn it off at the registrar before you ever move DNS provider, and wait for the old record to expire, or the site will go offline for many people. Check at dnsviz.net.",
    effort: "S",
  },
  certificate_expiry_30d: {
    problem: "The site's security certificate has expired or its renewal is overdue",
    why: "Once it runs out, browsers show a full-page warning and most people turn back. Apps and payment callbacks that connect to you stop as well.",
    fix: "If your host manages certificates, check the domain's status there; a changed DNS record often stops renewal. With Certbot, run `sudo certbot renew --dry-run`, fix any error, then renew and reload the web server. Automatic renewal normally happens with about a third of the certificate's life left, so it has probably stopped. Set an expiry alert in your uptime monitor.",
    effort: "S",
  },
  subdomain_takeover_risk: {
    problem: "This address points at a hosting account that no longer exists",
    why: "Someone else could claim that name with the hosting company and publish their own page on your domain, such as a false sign-in.",
    fix: "Remove the CNAME record from your DNS today, or create the resource again under the same name if you still need it. Then look through your other DNS records for services you have stopped using. In future, delete the DNS record before you delete the service.",
    effort: "S",
  },
  security_txt: {
    problem: "There is no security.txt file saying how to report a security problem",
    why: "Nice to have: someone who finds a flaw may not know whom to tell, and could give up or post it publicly.",
    fix: "Publish a plain text file at `/.well-known/security.txt` with `Contact: mailto:security@example.com` and an `Expires:` line in the form `2027-11-30T23:59:59Z`. Both are required. Choose a date less than a year ahead and set a reminder to renew it. Make sure someone reads that mailbox.",
    effort: "S",
  },
};
