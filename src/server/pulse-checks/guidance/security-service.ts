import type { GuidanceTable } from "./types";

/** Back-end framework settings read from the repository, and the live API's behaviour. */
export const SECURITY_SERVICE_GUIDANCE: GuidanceTable = {
  // ── Django ──
  svc_django_debug: {
    problem: "Django's debug mode can be on in production",
    why: "With debug on, any error shows visitors a detailed page of your code, file paths and settings. That hands an attacker a map of the system.",
    fix: "Make debug off unless a developer turns it on: `DEBUG = os.environ.get(\"DJANGO_DEBUG\", \"\") == \"1\"`, and set that variable only on developer machines. Add a `404.html` and `500.html` template. Request a page that does not exist on the live site to confirm you see the plain error page, and run `python manage.py check --deploy`.",
    effort: "S",
  },
  svc_django_secret_key: {
    problem: "Django's SECRET_KEY has a value written into the code",
    why: "Django signs password-reset links, and some sessions, with this key. Anyone who can read the repository could forge them if the live site uses the same value.",
    fix: "Read it from the environment with no fallback, `SECRET_KEY = os.environ[\"DJANGO_SECRET_KEY\"]`, so the app refuses to start without one. Generate a new key with `python -c \"from django.core.management.utils import get_random_secret_key as k; print(k())\"`. If the old key was ever live, replace it; signed-in people may have to sign in again.",
    effort: "S",
  },
  svc_django_allowed_hosts: {
    problem: "Django answers to any hostname, because ALLOWED_HOSTS is a wildcard",
    why: "An attacker can send a request that claims to be for their own domain. If your app builds links from the request, a password-reset email can then point at the attacker's site.",
    fix: "List your real names: `ALLOWED_HOSTS = [\"example.com\", \"www.example.com\"]`, or read a comma-separated list from the environment. Include any internal name your load balancer uses for health checks. Test with `curl -H \"Host: evil.test\" https://your-site/`, which should return 400.",
    effort: "S",
  },
  svc_django_ssl_redirect: {
    problem: "Django is not set to redirect http visitors to https",
    why: "Someone who arrives on the http address could stay on an unencrypted connection, where anyone on the same network can read what they send. If your host or CDN already redirects, this is a second layer.",
    fix: "Set `SECURE_SSL_REDIRECT = True` in production settings. Behind a proxy that ends TLS, also set `SECURE_PROXY_SSL_HEADER = (\"HTTP_X_FORWARDED_PROTO\", \"https\")`, but only if the proxy always overwrites that header, or you will get a redirect loop. Check with `curl -I http://your-site/`, which should return a 301 to https.",
    effort: "S",
  },
  svc_django_hsts: {
    problem: "Django does not tell browsers to always use https",
    why: "Without this instruction, a returning visitor's first request can still go over http and be intercepted on a hostile network.",
    fix: "Set `SECURE_HSTS_SECONDS = 3600`, check that every page works over https, then raise it to `31536000` (one year). Add `SECURE_HSTS_INCLUDE_SUBDOMAINS = True` only when every subdomain has https, because browsers will refuse plain http there. If your proxy already sends `Strict-Transport-Security`, leave it in one place.",
    effort: "S",
  },
  svc_django_secure_cookies: {
    problem: "Django's session or CSRF cookie is not limited to https",
    why: "A cookie without the Secure flag is also sent on any plain http request. Someone on the same network could copy it and use the account.",
    fix: "In production settings add `SESSION_COOKIE_SECURE = True` and `CSRF_COOKIE_SECURE = True`. Keep them off for local http development by reading an environment variable. Sign in on the live site and confirm the `sessionid` and `csrftoken` cookies show Secure in the browser's developer tools.",
    effort: "S",
  },
  svc_django_content_type_nosniff: {
    problem: "Django is not sending the header that stops browsers guessing file types",
    why: "A browser may treat an uploaded file as a script or a web page if it looks like one. That matters most when customers can upload files that others open.",
    fix: "Remove any `SECURE_CONTENT_TYPE_NOSNIFF = False` and make sure `django.middleware.security.SecurityMiddleware` is in `MIDDLEWARE`. The setting has been on by default since Django 3.0, so upgrade if you are on an older version; those releases no longer get security fixes. Check for `X-Content-Type-Options: nosniff` in a live response.",
    effort: "S",
  },

  // ── Rails ──
  svc_rails_force_ssl: {
    problem: "Rails is not set to force https in production",
    why: "Without it, Rails does not redirect http visitors, does not mark its cookies as https-only and does not send HSTS. A session cookie could travel unencrypted.",
    fix: "In `config/environments/production.rb` set `config.force_ssl = true`. If a proxy ends TLS in front of the app, also set `config.assume_ssl = true` (Rails 7.1 and later) to avoid a redirect loop. Exclude a plain-http health check with `config.ssl_options = { redirect: { exclude: ->(r) { r.path == \"/up\" } } }`.",
    effort: "S",
  },
  svc_rails_secret_committed: {
    problem: "The Rails master key or an unencrypted credentials file is in the repository",
    why: "The master key opens the encrypted credentials file, which usually holds your database, payment and email keys. Anyone with a copy of the repository can read them all.",
    fix: "Treat every secret inside the credentials file as leaked and replace each one with its provider first. Then delete `config/credentials.yml.enc` and `config/master.key`, run `bin/rails credentials:edit` to make a new pair, and add `/config/master.key` to `.gitignore`. Give the new key to the server as `RAILS_MASTER_KEY`.",
    effort: "M",
  },
  svc_rails_eager_load: {
    problem: "Rails is not set to load all its code at start-up in production",
    why: "Code is then loaded the first time someone needs it, so the first visitors after a release wait longer. A missing or misnamed file also shows up as an error for a customer, not as a failed deploy.",
    fix: "In `config/environments/production.rb` set `config.eager_load = true`, which is the Rails default for production. Run `bin/rails zeitwerk:check` in CI to catch files whose names do not match their classes.",
    effort: "S",
  },

  // ── Laravel ──
  svc_laravel_debug: {
    problem: "The example environment file turns Laravel's debug mode on",
    why: "People often copy this file to set up a server. With debug on, an error page can show visitors your code, queries and request data.",
    fix: "Check the live server's `.env` first: it needs `APP_ENV=production` and `APP_DEBUG=false`, followed by `php artisan config:cache`. Laravel's own example ships with debug on for local use, so either change `.env.example` to `false` or add a comment saying production must switch it off. Visit a page that errors on the live site to confirm nothing internal is shown.",
    effort: "S",
  },
  svc_laravel_app_key: {
    problem: "A real Laravel APP_KEY is in the example environment file",
    why: "Laravel encrypts cookies and stored values with this key. If the live site uses the same one, anyone with the repository can read or forge them.",
    fix: "Leave `APP_KEY=` empty in `.env.example` and let each environment run `php artisan key:generate`. If the committed key was used live, generate a new one there and put the old value in `APP_PREVIOUS_KEYS` (Laravel 11 and later) only until stored data is re-encrypted, then remove it.",
    effort: "S",
  },

  // ── Spring ──
  svc_spring_actuator_exposure: {
    problem: "Every Spring Boot management endpoint is switched on over the web",
    why: "These endpoints can show configuration, request history and a copy of the app's memory, which can contain passwords and customer data.",
    fix: "Replace the wildcard with the endpoints you use: `management.endpoints.web.exposure.include=health,info`. If you need more, put them on a separate internal port with `management.server.port` and require a role for `EndpointRequest.toAnyEndpoint()` in Spring Security. Confirm `/actuator/env` and `/actuator/heapdump` return 401, 403 or 404 from outside.",
    effort: "S",
  },
  svc_spring_h2_console: {
    problem: "The H2 database console is switched on in Spring configuration",
    why: "This is a web page for running any SQL against the database. If it is reachable in production, a stranger could read or change your data, and it has been used to run code on servers.",
    fix: "Set `spring.h2.console.enabled=false` in the shared configuration and switch it on only in `application-dev.properties`. Make H2 a test or development dependency so it is not in the production build. Confirm `/h2-console` returns 404 on the live service.",
    effort: "S",
  },

  // ── Node services ──
  svc_express_helmet: {
    problem: "No security headers were found in the server code",
    why: "These headers tell browsers to refuse unsafe behaviour, such as another site framing your pages. If a proxy or CDN adds them, this is already handled.",
    fix: "In Express, `npm install helmet` and call `app.use(helmet())` before your routes, then adjust its content security policy for the scripts you load. In Next.js, return them from `headers()` in `next.config.js`. Check the live response with `curl -I https://your-site/`.",
    effort: "S",
  },
  svc_express_body_limit: {
    problem: "A route reads the request body with no size limit",
    why: "One very large request can use up the server's memory and take the service down for everyone.",
    fix: "Pass a limit to every parser: `express.json({ limit: \"100kb\" })`, `multer({ limits: { fileSize: 5_000_000 } })`. In a Next.js route handler, check `content-length` and stop reading the stream once your limit is passed, since the header can be missing or wrong. Also cap it at the proxy, for example `client_max_body_size 5m;` in nginx. An oversized request should get a 413.",
    effort: "S",
  },
  svc_express_rate_limit: {
    problem: "No limit on how often someone can call the service was found",
    why: "Without one, a script can guess passwords, copy your data or run up your bill for email, SMS or AI calls. Limits set in a CDN or gateway would not show in this code.",
    fix: "Start with sign-in, password reset and anything that costs money. In Express use `express-rate-limit`, for example `rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 })`, with a Redis store if you run more than one instance. On serverless hosting use a shared store or the platform's firewall rules. Send requests past the limit and check for a 429.",
    effort: "M",
  },
  svc_express_trust_proxy: {
    problem: "Express has not been told which proxy to trust",
    why: "Behind a load balancer, the app then sees the balancer's address for every visitor. Rate limits can block everyone at once, and https-only cookies may not be set.",
    fix: "Set the number of proxies in front of the app, for example `app.set(\"trust proxy\", 1)`. Avoid `true`, which believes any address a visitor claims. Log `req.ip` on the live service and confirm it shows your own address.",
    effort: "S",
  },

  // ── Any framework ──
  svc_cors_wildcard: {
    problem: "Cross-site rules accept any website together with sign-in cookies",
    why: "If the server echoes back whichever site is asking, any page your customer visits can read their account data. If it sends a plain `*`, browsers block the request, so signed-in calls from your own front end fail.",
    fix: "Give an exact list of sites: `cors({ origin: [\"https://app.example.com\"], credentials: true })`. Do not use `origin: true` or return the request's `Origin` unchecked. If the API needs no cookies, keep `*` and remove the credentials setting. Test with `curl -I -H \"Origin: https://evil.test\"`; that address must not come back in `Access-Control-Allow-Origin`.",
    effort: "S",
  },
  svc_session_cookie_flags: {
    problem: "The session cookie does not set all its protective flags",
    why: "Without them, a script injected into the page can copy the cookie, or another site can make requests as the signed-in customer.",
    fix: "Set all three where the session is configured: `cookie: { httpOnly: true, secure: process.env.NODE_ENV === \"production\", sameSite: \"lax\" }`. Use `sameSite: \"none\"` only if another site must embed your app, and then add CSRF tokens. Check the `Set-Cookie` header after signing in.",
    effort: "S",
  },
  svc_graceful_shutdown: {
    problem: "The service stops at once when it is restarted or redeployed",
    why: "Anyone mid-request during a release gets an error, and a payment or saved form can be left half done.",
    fix: "In Node, handle the signal: `process.on(\"SIGTERM\", () => server.close(() => process.exit(0)))`, close database connections in the same place, and force an exit after about 25 seconds. In Spring Boot set `server.shutdown=graceful`. Make sure the platform waits longer than your timeout before killing the process.",
    effort: "S",
  },
  svc_health_endpoint: {
    problem: "No health-check address was found in the code read",
    why: "Your host and uptime monitor have no reliable way to tell whether the service is working, so a broken instance can keep receiving customers.",
    fix: "Add `GET /healthz` that returns 200 when the process is up, and a separate `/readyz` that also runs a quick query such as `SELECT 1` and returns 503 if it fails. Return no version or configuration details. Point the load balancer and your uptime monitor at them.",
    effort: "S",
  },
  svc_structured_logging: {
    problem: "No structured logging was found in the code read",
    why: "When a customer reports a problem, plain text logs are slow to search. You cannot easily filter by customer, request or error type.",
    fix: "Use a logger that writes one JSON object per line, such as `pino` in Node, `structlog` in Python or Logback's JSON encoder in Java. Log fields, for example `log.info({ orderId, userId }, \"order placed\")`. Turn on its redaction option for passwords, tokens and authorisation headers.",
    effort: "M",
  },
  svc_request_id: {
    problem: "Requests are not given an ID that can be followed through the logs",
    why: "When something fails, you cannot tie the customer's error to the matching log lines, so support takes longer.",
    fix: "In the first middleware, accept a valid incoming `X-Request-Id` or make one with `crypto.randomUUID()`. Attach it to the request logger, return it as a response header, pass it on to services you call, and show it on error pages. Accept only short alphanumeric values so nobody can write their own text into your logs.",
    effort: "S",
  },
  svc_db_connection_pool: {
    problem: "No database connection pool was found in the configuration read",
    why: "Opening a connection for each request is slow, and under load the database runs out and starts refusing everyone.",
    fix: "Create one shared pool when the app starts, for example `new Pool({ max: 10 })` with `pg`, and reuse it. Keep `max` times the number of instances below the database's `max_connections`. On serverless hosting, connect through a pooler such as PgBouncer or your provider's pooled address. Most ORMs pool already; if yours does, set the size on purpose.",
    effort: "M",
  },
  svc_db_migrations_versioned: {
    problem: "No versioned database migrations were found in the repository",
    why: "Changes made by hand cannot be repeated or reviewed. Test and live databases drift apart, and rebuilding after a failure becomes guesswork.",
    fix: "Use your framework's migration tool and commit its files: `prisma migrate dev`, `knex migrate:make`, `alembic revision --autogenerate` or Flyway. Record the current database as the first migration, then run pending ones as a deploy step (`prisma migrate deploy`). Prove it by building an empty database from the repository alone.",
    effort: "M",
  },
  svc_env_example_no_secrets: {
    problem: "The example environment file contains what looks like a real credential",
    why: "This file is meant to be shared, so everyone with the repository has the value. If it works, they can use that account at your cost.",
    fix: "Check whether the value is live. If it is, replace it at the provider first, since deleting the line leaves it in git history. Then put an obvious placeholder in the file, such as `STRIPE_SECRET_KEY=`, with a comment saying where to get one.",
    effort: "S",
  },
  svc_dependency_lockfile: {
    problem: "No lockfile records the exact library versions the service uses",
    why: "Each install can pick up different versions, so a deploy can break or bring in a compromised release without anyone changing the code.",
    fix: "Commit the lockfile your package manager makes: `package-lock.json`, `pnpm-lock.yaml`, `poetry.lock`, `uv.lock`, `Gemfile.lock`, `composer.lock` or `go.sum`. Install from it in CI, for example with `npm ci`. Maven has no lockfile, so give every dependency an exact version in `pom.xml` instead.",
    effort: "S",
  },
  svc_error_tracking: {
    problem: "No error tracking was found in the code read",
    why: "You learn about failures only when a customer complains, and most people just leave.",
    fix: "Add a tracker such as Sentry, Bugsnag or Rollbar, started before any other code, with its key read from the environment. Record the release version, strip personal data before sending, and set an alert for new errors. Throw a test error on the live service and confirm it arrives.",
    effort: "S",
  },
  svc_stack_trace_leak: {
    problem: "The code sends raw error details back to whoever made the request",
    why: "Raw errors can show file paths, queries and library names, which help an attacker plan the next attempt. They also mean nothing to a customer.",
    fix: "Log the full error on the server and return something plain: `res.status(500).json({ error: \"Something went wrong\", requestId })`. Do it once in a final error handler, `app.use((err, req, res, next) => ...)`, and remove each `res.send(err)` and `err.stack` from responses. Force an error on the live service to check.",
    effort: "S",
  },

  // ── Live API behaviour ──
  api_cors_credentials: {
    problem: "The API allows every website and sign-in cookies at the same time",
    why: "Browsers refuse this combination, so signed-in calls from your own web app will fail. It also suggests the cross-site rules were never decided.",
    fix: "If browsers need to send cookies, return one exact address from a list you keep, such as `Access-Control-Allow-Origin: https://app.example.com`, with `Access-Control-Allow-Credentials: true` and `Vary: Origin`. If they do not, keep `*` and drop the credentials header. Do not solve it by echoing the caller's `Origin`.",
    effort: "S",
  },
  api_cors_origin_reflection: {
    problem: "The API grants access to whichever website asks",
    why: "It repeats the caller's address back as allowed. Where the API also accepts sign-in cookies, a page your customer opens elsewhere could read their data.",
    fix: "Compare the `Origin` header with a fixed list and send `Access-Control-Allow-Origin` only on an exact match, plus `Vary: Origin`. Avoid `endsWith` or loose patterns, which let `evil-example.com` through. For a public API that uses no cookies, send a plain `*`. Repeat a request with `Origin: https://evil.test` to confirm it is not echoed.",
    effort: "S",
  },
  api_verbose_errors: {
    problem: "The API's error responses show internal details to anyone",
    why: "A request for an address that does not exist returned code paths, query text or connection details. An attacker uses these to choose what to try next.",
    fix: "Turn off debug mode in production (`NODE_ENV=production`, `APP_DEBUG=false`, `DEBUG=False`) and add one error handler that returns a short code and message while logging the detail. If a password or connection string was shown, replace it now. Request a made-up path and send malformed JSON to check both.",
    effort: "S",
  },
  api_server_banner: {
    problem: "API responses name the software version behind them",
    why: "Automated scanners use versions to pick known attacks. Hiding it does not fix an old version, so updating matters more.",
    fix: "Remove the header where it is set: `server_tokens off;` in nginx, `ServerTokens Prod` in Apache, `app.disable(\"x-powered-by\")` in Express, `expose_php = Off` in PHP, `<httpRuntime enableVersionHeader=\"false\" />` in ASP.NET. Then update the software itself if it is behind.",
    effort: "S",
  },
  api_nosniff_header: {
    problem: "API responses do not tell browsers to trust the stated content type",
    why: "Nice to have: if a response contains text a customer typed, an older browser opening it directly might treat it as a web page.",
    fix: "Send `X-Content-Type-Options: nosniff` on every response, in shared middleware or at the proxy (`add_header X-Content-Type-Options nosniff always;`). Make sure JSON is sent as `Content-Type: application/json`. `helmet()` adds this in Express.",
    effort: "S",
  },
  api_graphql_introspection: {
    problem: "Anyone can download the full map of your GraphQL API",
    why: "It lists every query, field and change the API supports, including ones your app does not use. For a public API that may be the intention; for a private one it saves an attacker time.",
    fix: "In Apollo Server set `introspection: process.env.NODE_ENV !== \"production\"`, and turn off the GraphiQL or playground page. This only hides the map, so also check permissions in every resolver and limit query depth. Send `{ __schema { types { name } } }` without signing in; it should return an error.",
    effort: "S",
  },
  api_trace_method: {
    problem: "The API says it accepts TRACE, TRACK or CONNECT requests",
    why: "These are diagnostic or proxy methods that a normal API never needs. Leaving them on gives an attacker something extra to try.",
    fix: "Allow only the methods you use. In Apache set `TraceEnable off`; in IIS, deny the verbs in Request Filtering; in application code, answer other methods with 405 and an `Allow` header listing the real ones. Check with `curl -i -X TRACE https://api.example.com/`.",
    effort: "S",
  },
  api_debug_endpoints: {
    problem: "A debugging or admin address answers on the live API",
    why: "Tools meant for developers can show settings, requests and customer data, or let someone change them.",
    fix: "Remove debug routes from production builds, or register them only when an environment variable is set on a developer's machine. Put anything staff need behind sign-in with an admin role and a private network. Request each path without signing in and expect 401, 403 or 404.",
    effort: "S",
  },
  api_unauthenticated_data: {
    problem: "An API address returns data without asking who is calling",
    why: "If that data belongs to customers, anyone who finds the address can read it, one record after another.",
    fix: "Require a valid session or token in shared middleware, and open public routes one at a time by name. Then check ownership in each query, for example `where: { id, accountId: session.accountId }`. Test with two accounts: signed out should get 401, and one account asking for the other's record should get 404.",
    effort: "M",
  },
};
