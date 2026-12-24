/**
 * Writes server and framework configuration from its parts.
 *
 * One function per place a setting can live. Each is given every part at once, so four fixes
 * that all belong in next.config come out as one file that works, not four that each replace
 * the last.
 */

import type { FixFacts } from "./facts";
import type { StackId } from "./stacks";
import type { ConfigPart, FixFile } from "./types";

type Headers = Map<string, Map<string, string>>;
type Cookie = Extract<ConfigPart, { kind: "cookies" }>["cookies"][number];

interface Merged {
  headers: Headers;
  compression: boolean;
  hideServer: boolean;
  /** Cache-Control for pages, as opposed to the files they load. */
  htmlCache: string | null;
  cookies: Cookie[];
}

function merge(parts: ConfigPart[]): Merged {
  const out: Merged = { headers: new Map(), compression: false, hideServer: false, htmlCache: null, cookies: [] };
  for (const p of parts) {
    if (p.kind === "compression") out.compression = true;
    else if (p.kind === "hide-server") out.hideServer = true;
    else if (p.kind === "html-cache") out.htmlCache = p.value;
    else if (p.kind === "cookies") {
      for (const c of p.cookies) {
        const have = out.cookies.find((x) => x.name === c.name);
        if (have) have.httpOnly ||= c.httpOnly;
        else out.cookies.push({ ...c });
      }
    } else {
      const at = out.headers.get(p.path) ?? new Map<string, string>();
      for (const [k, v] of p.set) at.set(k, v);
      out.headers.set(p.path, at);
    }
  }
  // The whole-site rule first: the narrower ones add to it.
  out.headers = new Map([...out.headers].sort(([a], [b]) => Number(b === "/") - Number(a === "/") || a.localeCompare(b)));
  return out;
}

const js = (s: string) => JSON.stringify(s);
/** Single-quoted, for languages where a double-quoted string interpolates. */
const sq = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const lines = (l: (string | false | null | undefined)[]) => `${l.filter((x) => x !== false && x !== null && x !== undefined).join("\n")}\n`;

const TEXT_TYPES = ["text/css", "text/plain", "text/xml", "application/javascript", "text/javascript", "application/json", "application/ld+json", "application/manifest+json", "application/xml", "application/rss+xml", "image/svg+xml"];

function repoPath(facts: FixFacts | null, re: RegExp): string | null {
  const repo = facts?.repo;
  if (!repo) return null;
  const all = [...repo.files.map((f) => f.path), ...repo.otherFiles].filter((p) => re.test(p));
  return all.sort((a, b) => a.split("/").length - b.split("/").length)[0] ?? null;
}

function next(m: Merged, facts: FixFacts | null): FixFile[] {
  const files: FixFile[] = [];
  if (m.headers.size > 0 || m.hideServer) {
    const path = repoPath(facts, /(^|\/)next\.config\.(js|ts|mjs|cjs)$/) ?? "next.config.mjs";
    const known = Boolean(repoPath(facts, /(^|\/)next\.config\./));
    const rules = [...m.headers].flatMap(([p, set]) => [
      "      {",
      `        source: ${js(p === "/" ? "/:path*" : `${p}:path*`)},`,
      "        headers: [",
      ...[...set].map(([k, v]) => `          { key: ${js(k)}, value: ${js(v)} },`),
      "        ],",
      "      },",
    ]);
    const ts = path.endsWith(".ts");
    const cjs = path.endsWith(".cjs") || (path.endsWith(".js") && facts?.repo?.moduleType !== "module");
    files.push({
      path,
      language: ts ? "ts" : "js",
      mode: known || !facts?.repo ? "merge" : "create",
      note: known || !facts?.repo ? "Add these settings to the config you already export. If it has a headers() already, add the entries to the list it returns." : undefined,
      content: lines([
        ts ? 'import type { NextConfig } from "next";\n' : "/** @type {import('next').NextConfig} */",
        ts ? "const nextConfig: NextConfig = {" : "const nextConfig = {",
        m.hideServer && "  poweredByHeader: false,",
        m.headers.size > 0 && "  async headers() {",
        m.headers.size > 0 && "    return [",
        ...rules,
        m.headers.size > 0 && "    ];",
        m.headers.size > 0 && "  },",
        "};\n",
        cjs ? "module.exports = nextConfig;" : "export default nextConfig;",
      ]),
    });
  }
  if (m.cookies.length > 0) files.push(jsCookies(m.cookies, "Where your code sets these cookies: a route handler, a server action or middleware.", true));
  return files;
}

function jsCookies(cookies: Cookie[], note: string, isNext: boolean): FixFile {
  return {
    path: isNext ? "cookies.ts" : "cookies.js",
    language: isNext ? "ts" : "js",
    mode: "merge",
    note,
    content: lines([
      isNext ? "// `response` is your NextResponse. With cookies() from next/headers, call .set on that instead." : "// In Express, on the response.",
      ...cookies.flatMap((c) => [
        isNext ? `response.cookies.set(${js(c.name)}, value, {` : `res.cookie(${js(c.name)}, value, {`,
        "  secure: true,",
        c.httpOnly ? "  httpOnly: true," : "  httpOnly: false, // set to true unless a script on the page has to read it",
        `  sameSite: ${js(c.sameSite.toLowerCase())},`,
        '  path: "/",',
        "});",
      ]),
    ]),
  };
}

function nuxt(m: Merged, facts: FixFacts | null): FixFile[] {
  if (m.headers.size === 0) return [];
  const known = repoPath(facts, /(^|\/)nuxt\.config\.(js|ts|mjs)$/);
  return [{
    path: known ?? "nuxt.config.ts",
    language: "ts",
    mode: "merge",
    note: "Add routeRules to the config you already export.",
    content: lines([
      "export default defineNuxtConfig({",
      "  routeRules: {",
      ...[...m.headers].flatMap(([p, set]) => [
        `    ${js(p === "/" ? "/**" : `${p}**`)}: {`,
        "      headers: {",
        ...[...set].map(([k, v]) => `        ${js(k)}: ${js(v)},`),
        "      },",
        "    },",
      ]),
      "  },",
      "});",
    ]),
  }];
}

function express(m: Merged): FixFile[] {
  const files: FixFile[] = [];
  if (m.headers.size > 0 || m.compression || m.hideServer || m.htmlCache) {
    files.push({
      path: "express-app.js",
      language: "js",
      mode: "merge",
      note: "In the file that creates your Express app, straight after `const app = express()` and before your routes and express.static.",
      content: lines([
        m.compression && '// First: npm install compression\nimport compression from "compression"; // or: const compression = require("compression");\n',
        m.hideServer && 'app.disable("x-powered-by");',
        m.compression && "app.use(compression());",
        ...(m.headers.size > 0 || m.htmlCache ? [
          "app.use((req, res, next) => {",
          m.htmlCache && `  if (!/\\.[a-z0-9]+$/i.test(req.path)) res.setHeader("Cache-Control", ${js(m.htmlCache)}); // pages, not files`,
          ...[...m.headers].flatMap(([p, set]) => {
            const set1 = [...set].map(([k, v]) => `res.setHeader(${js(k)}, ${js(v)});`);
            return p === "/" ? set1.map((l) => `  ${l}`) : [`  if (req.path.startsWith(${js(p)})) {`, ...set1.map((l) => `    ${l}`), "  }"];
          }),
          "  next();",
          "});",
        ] : []),
      ]),
    });
  }
  if (m.cookies.length > 0) files.push(jsCookies(m.cookies, "Where your code sets these cookies.", false));
  return files;
}

function vercel(m: Merged, facts: FixFacts | null): FixFile[] {
  if (m.headers.size === 0) return [];
  const known = repoPath(facts, /(^|\/)vercel\.json$/);
  const config = {
    $schema: "https://openapi.vercel.sh/vercel.json",
    headers: [...m.headers].map(([p, set]) => ({
      source: p === "/" ? "/(.*)" : `${p}(.*)`,
      headers: [...set].map(([key, value]) => ({ key, value })),
    })),
  };
  return [{
    path: known ?? "vercel.json",
    language: "json",
    mode: known || !facts?.repo ? "merge" : "create",
    note: known || !facts?.repo ? "If you already have a vercel.json, add the entries to its \"headers\" list." : undefined,
    content: `${JSON.stringify(config, null, 2)}\n`,
  }];
}

function headersFile(m: Merged, facts: FixFacts | null, host: "Netlify" | "Cloudflare"): FixFile[] {
  if (m.headers.size === 0) return [];
  const known = repoPath(facts, /(^|\/)_headers$/);
  return [{
    path: known ?? "_headers",
    language: "text",
    mode: known || !facts?.repo ? "merge" : "create",
    note: `It has to end up in the root of the folder you publish, so put it in public/ if your build copies that folder.${host === "Cloudflare" ? " Cloudflare reads this file only for Pages and Workers static assets. If Cloudflare sits in front of a server of yours, make the change on the server, or as a Response Header Transform Rule." : ""}`,
    content: lines([...m.headers].flatMap(([p, set]) => [`${p}*`, ...[...set].map(([k, v]) => `  ${k}: ${v}`)])),
  }];
}

const nq = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function nginx(m: Merged): FixFile[] {
  const files: FixFile[] = [];
  const folders = [...m.headers].filter(([p]) => p !== "/");
  // A location block would have to know whether the folder is served from disk or passed to an
  // app, and one add_header in it drops every inherited header. A map does neither.
  const mapped = folders.flatMap(([p, set]) => [...set].map(([k, v]) => ({ p, k, v })));
  const varOf = (k: string) => `$pulse_${k.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
  const names = [...new Set(mapped.map((x) => x.k))];
  if (names.length > 0 || m.htmlCache) {
    files.push({
      path: "nginx/conf.d/pulse-maps.conf",
      language: "nginx",
      mode: "create",
      note: "Save it as /etc/nginx/conf.d/pulse-maps.conf. It has to sit outside any server block, which that folder is.",
      content: lines([
        ...names.flatMap((k) => [
          `map $uri ${varOf(k)} {`,
          '    default "";',
          ...mapped.filter((x) => x.k === k).map((x) => `    ${nq(`~^${reEscape(x.p)}`)} ${nq(x.v)};`),
          "}",
        ]),
        ...(m.htmlCache ? ["map $sent_http_content_type $pulse_page_cache {", '    default "";', `    "~^text/html" ${nq(m.htmlCache)};`, "}"] : []),
      ]),
    });
  }
  files.push({
    path: "nginx/snippets/pulse-fixes.conf",
    language: "nginx",
    mode: "create",
    note: "Save it as /etc/nginx/snippets/pulse-fixes.conf and add `include snippets/pulse-fixes.conf;` inside the server block that serves the site over HTTPS. Then run `nginx -t` and reload.",
    content: lines([
      m.hideServer && "server_tokens off;",
      ...(m.headers.has("/") ? [
        "# nginx drops these in any location block that has an add_header of its own, so add the include there too.",
        ...[...m.headers.get("/")!].map(([k, v]) => `add_header ${k} ${nq(v)} always;`),
      ] : []),
      // Without "always": an error page must not be cached for a year. An empty value adds nothing.
      ...names.map((k) => `add_header ${k} ${varOf(k)};`),
      m.htmlCache && "add_header Cache-Control $pulse_page_cache;",
      ...(m.compression ? ["gzip on;", "gzip_vary on;", "gzip_proxied any;", "gzip_comp_level 5;", "gzip_min_length 1024;", `gzip_types ${TEXT_TYPES.join(" ")};`] : []),
      ...(m.cookies.length > 0 ? [
        "# Adds the flags to cookies your app sets, as they pass through. Needs nginx 1.19.3 or later.",
        ...m.cookies.map((c) => `proxy_cookie_flags ${c.name} secure${c.httpOnly ? " httponly" : ""} samesite=${c.sameSite.toLowerCase()};`),
      ] : []),
    ]),
  });
  return files;
}

function apache(m: Merged): FixFile[] {
  const q = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const headerLines = [...m.headers].flatMap(([p, set]) => {
    const l = [...set].map(([k, v]) => `Header always set ${k} ${q(v)}`);
    return p === "/" ? l.map((x) => `  ${x}`) : [`  <If "%{REQUEST_URI} =~ m#^${reEscape(p)}#">`, ...l.map((x) => `    ${x}`), "  </If>"];
  });
  const cookieLines = m.cookies.flatMap((c) => {
    const flags: [string, string][] = [["Secure", "Secure"], ["SameSite", `SameSite=${c.sameSite}`]];
    if (c.httpOnly) flags.push(["HttpOnly", "HttpOnly"]);
    return flags.map(([look, put]) => `  Header edit Set-Cookie "(?i)^(${reEscape(c.name)}=(?!.*;\\s*${look}).*)$" "$1; ${put}"`);
  });
  if (m.htmlCache) headerLines.push(`  Header setifempty Cache-Control ${q(m.htmlCache)} "expr=%{CONTENT_TYPE} =~ m#^text/html#"`);
  const mods = headerLines.length + cookieLines.length > 0;
  return [{
    path: ".htaccess",
    language: "apache",
    mode: "merge",
    note: "Add to the .htaccess in the site's root folder, or inside its <VirtualHost>. The headers need mod_headers (`a2enmod headers`).",
    content: lines([
      m.hideServer && "# ServerTokens is only allowed in the main server config: set `ServerTokens Prod` there.\nServerSignature Off\n",
      ...(mods ? ["<IfModule mod_headers.c>", ...headerLines, ...cookieLines, "</IfModule>"] : []),
      ...(m.compression ? ["", "<IfModule mod_deflate.c>", `  AddOutputFilterByType DEFLATE text/html ${TEXT_TYPES.join(" ")}`, "</IfModule>"] : []),
    ]).replace(/^\n+/, ""),
  }];
}

function caddy(m: Merged): FixFile[] {
  const q = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const site = m.headers.get("/");
  return [{
    path: "Caddyfile",
    language: "caddyfile",
    mode: "merge",
    note: "Add inside the site's own block in your Caddyfile, then run `caddy reload`.",
    content: lines([
      m.compression && "encode zstd gzip",
      ...(site || m.hideServer || m.htmlCache ? ["header {", ...[...(site ?? [])].map(([k, v]) => `    ${k} ${q(v)}`), m.htmlCache && `    ?Cache-Control ${q(m.htmlCache)}`, m.hideServer && "    -Server", "}"] : []),
      ...[...m.headers].filter(([p]) => p !== "/").flatMap(([p, set]) => [...set].map(([k, v]) => `header ${p}* ${k} ${q(v)}`)),
    ]),
  }];
}

const DJANGO_SETTINGS: Record<string, (v: string) => string | null> = {
  "X-Content-Type-Options": () => "SECURE_CONTENT_TYPE_NOSNIFF = True",
  "Referrer-Policy": (v) => `SECURE_REFERRER_POLICY = ${js(v)}`,
  "X-Frame-Options": (v) => `X_FRAME_OPTIONS = ${js(v)}`,
  "Cross-Origin-Opener-Policy": (v) => `SECURE_CROSS_ORIGIN_OPENER_POLICY = ${js(v)}`,
  "Strict-Transport-Security": (v) => {
    const age = /max-age=(\d+)/.exec(v)?.[1];
    return age ? `SECURE_HSTS_SECONDS = ${age}` : null;
  },
};

function django(m: Merged, facts: FixFacts | null): FixFile[] {
  const site = m.headers.get("/") ?? new Map<string, string>();
  const settings: string[] = [];
  const rest: [string, string][] = [];
  for (const [k, v] of site) {
    const line = DJANGO_SETTINGS[k]?.(v);
    if (line) settings.push(line);
    else rest.push([k, v]);
  }
  if (m.cookies.length > 0) settings.push("SESSION_COOKIE_SECURE = True", "SESSION_COOKIE_HTTPONLY = True", 'SESSION_COOKIE_SAMESITE = "Lax"', "CSRF_COOKIE_SECURE = True", 'CSRF_COOKIE_SAMESITE = "Lax"');
  const middleware: string[] = [];
  if (m.compression) middleware.push("django.middleware.gzip.GZipMiddleware");
  if (rest.length > 0) middleware.push("response_headers.ResponseHeadersMiddleware");
  const files: FixFile[] = [];
  if (settings.length > 0 || middleware.length > 0) {
    files.push({
      path: repoPath(facts, /(^|\/)settings\.py$/) ?? "settings.py",
      language: "python",
      mode: "merge",
      note: "Add to the settings file production uses. The security settings need django.middleware.security.SecurityMiddleware in MIDDLEWARE, which a new project has.",
      content: lines([
        ...settings,
        middleware.length > 0 && `${settings.length > 0 ? "\n" : ""}# At the top of the list, so they see every response.`,
        middleware.length > 0 && `MIDDLEWARE = [${middleware.map(js).join(", ")}] + MIDDLEWARE`,
      ]),
    });
  }
  if (rest.length > 0) {
    files.push({
      path: "response_headers.py",
      language: "python",
      mode: "create",
      note: "Beside manage.py.",
      content: lines([
        "HEADERS = {",
        ...rest.map(([k, v]) => `    ${js(k)}: ${js(v)},`),
        "}\n\n",
        "class ResponseHeadersMiddleware:",
        "    def __init__(self, get_response):",
        "        self.get_response = get_response\n",
        "    def __call__(self, request):",
        "        response = self.get_response(request)",
        "        for name, value in HEADERS.items():",
        "            response.headers.setdefault(name, value)",
        "        return response",
      ]),
    });
  }
  return files;
}

function rails(m: Merged): FixFile[] {
  const site = m.headers.get("/");
  const session = m.cookies.find((c) => c.httpOnly) ?? null;
  const own = m.cookies.filter((c) => c !== session);
  const body = lines([
    ...(site ? ["Rails.application.config.action_dispatch.default_headers.merge!(", ...[...site].map(([k, v]) => `  ${sq(k)} => ${sq(v)},`), ")"] : []),
    m.compression && "Rails.application.config.middleware.use Rack::Deflater",
    ...(m.cookies.length > 0 ? [
      "",
      ...(session ? [
        "# Keep the store you use now if it is not the cookie store.",
        `Rails.application.config.session_store :cookie_store, key: ${sq(session.name)}, secure: Rails.env.production?, httponly: true, same_site: :lax`,
      ] : []),
      ...(own.length > 0 ? ["# For the cookies you set yourself, pass the same options where you set them:"] : []),
      ...own.map((c) => `#   cookies[${sq(c.name)}] = { value: value, secure: true, httponly: ${c.httpOnly}, same_site: :lax }`),
    ] : []),
  ]).replace(/^\n+/, "");
  if (!body.trim()) return [];
  return [{
    path: "config/initializers/pulse_fixes.rb",
    language: "ruby",
    mode: "create",
    content: body,
  }];
}

function laravel(m: Merged): FixFile[] {
  const files: FixFile[] = [];
  const site = m.headers.get("/");
  if (site) {
    files.push({
      path: "app/Http/Middleware/ResponseHeaders.php",
      language: "php",
      mode: "create",
      content: lines([
        "<?php\n",
        "namespace App\\Http\\Middleware;\n",
        "use Closure;",
        "use Illuminate\\Http\\Request;\n",
        "class ResponseHeaders",
        "{",
        "    private const HEADERS = [",
        ...[...site].map(([k, v]) => `        ${sq(k)} => ${sq(v)},`),
        "    ];\n",
        "    public function handle(Request $request, Closure $next)",
        "    {",
        "        $response = $next($request);",
        "        foreach (self::HEADERS as $name => $value) {",
        "            $response->headers->set($name, $value);",
        "        }\n",
        "        return $response;",
        "    }",
        "}",
      ]),
    }, {
      path: "bootstrap/app.php",
      language: "php",
      mode: "merge",
      note: "Laravel 11 and later. In Laravel 10, add the class to $middleware in app/Http/Kernel.php instead.",
      content: lines(["->withMiddleware(function (Middleware $middleware) {", "    $middleware->append(\\App\\Http\\Middleware\\ResponseHeaders::class);", "})"]),
    });
  }
  if (m.cookies.length > 0) {
    files.push({
      path: ".env",
      language: "dotenv",
      mode: "merge",
      note: "On the production server. config/session.php reads these.",
      content: lines(["SESSION_SECURE_COOKIE=true", "SESSION_HTTP_ONLY=true", "SESSION_SAME_SITE=lax"]),
    });
  }
  return files;
}

function generic(m: Merged): FixFile[] {
  return [{
    path: "response-headers.txt",
    language: "http",
    mode: "merge",
    note: "Set these wherever your site's responses are configured.",
    content: lines([
      ...[...m.headers].flatMap(([p, set]) => [
        p === "/" ? "# On every response" : `# On everything under ${p}`,
        ...[...set].map(([k, v]) => `${k}: ${v}`),
        "",
      ]),
      ...(m.cookies.length > 0 ? ["# On these cookies", ...m.cookies.map((c) => `Set-Cookie: ${c.name}=…; Path=/; Secure;${c.httpOnly ? " HttpOnly;" : ""} SameSite=${c.sameSite}`)] : []),
    ]).replace(/\n+$/, "\n"),
  }];
}

/** Which stacks can say each thing. */
export const SUPPORTS: Record<ConfigPart["kind"] | "folder-headers", readonly StackId[]> = {
  headers: ["next", "nuxt", "express", "django", "rails", "laravel", "vercel", "netlify", "cloudflare", "nginx", "apache", "caddy", "builder", "generic"],
  "folder-headers": ["next", "nuxt", "express", "vercel", "netlify", "cloudflare", "nginx", "apache", "caddy", "generic"],
  compression: ["express", "django", "rails", "nginx", "apache", "caddy"],
  "html-cache": ["express", "nginx", "apache", "caddy"],
  "hide-server": ["next", "express", "nginx", "apache", "caddy"],
  cookies: ["next", "express", "django", "rails", "laravel", "nginx", "apache", "generic"],
};

export function renderConfig(stack: StackId, parts: ConfigPart[], facts: FixFacts | null): FixFile[] {
  const usable = parts.filter((p) => SUPPORTS[p.kind === "headers" && p.path !== "/" ? "folder-headers" : p.kind].includes(stack));
  if (usable.length === 0) return [];
  const m = merge(usable);
  switch (stack) {
    case "next": return next(m, facts);
    case "nuxt": return nuxt(m, facts);
    case "express": return express(m);
    case "vercel": return vercel(m, facts);
    case "netlify": return headersFile(m, facts, "Netlify");
    case "cloudflare": return headersFile(m, facts, "Cloudflare");
    case "nginx": return nginx(m);
    case "apache": return apache(m);
    case "caddy": return caddy(m);
    case "django": return django(m, facts);
    case "rails": return rails(m);
    case "laravel": return laravel(m);
    default: return generic(m);
  }
}
