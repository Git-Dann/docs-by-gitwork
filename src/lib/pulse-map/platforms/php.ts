/** Laravel and WordPress: how to run them, and the parts that are not in a routes file. */
import { personalKinds } from "../personal";
import { LARAVEL_ROUTE } from "../routes";
import type { MapJob, MapModel, MapRoute } from "@/types/pulse-map";
import { at, baseOf, blocks, dirOf, inside, join, nearest, nothing, ownCode, sh, under, uniq, versionIn, type Command, type PlatformFound, type PlatformInput } from "./common";

const jsonOf = (text: string | undefined): Record<string, unknown> => { try { const j: unknown = JSON.parse(text ?? ""); return j && typeof j === "object" ? (j as Record<string, unknown>) : {}; } catch { return {}; } };
const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const said = (v: unknown) => (typeof v === "string" && /^[\w .^~<>=|*,-]{1,40}$/.test(v) ? v : null);

const OTHER_ROUTE = /\bRoute::(match|any|view|resource|apiResource)\(\s{0,40}(?:\[([^\]]{0,160})\]\s{0,9},\s{0,40})?["']([^"'\n]{1,200})["']/g;
/**
 * The whole address of a route. A routes file writes the end of it: the groups around it add the
 * middle, and Laravel puts `/api` in front of everything in `routes/api.php`. One pass over the text.
 * Also gives the routes written another way, which the list the checks take does not have.
 */
export function laravelAddresses(files: ReadonlyMap<string, string>): { whole: (route: MapRoute) => string[]; more: MapRoute[] } {
  const more: MapRoute[] = [];
  const full = new Map<string, Set<string>>();
  const boot = [...files].find(([p]) => /(?:^|\/)bootstrap\/app\.php$/.test(p))?.[1] ?? "";
  const api = /\bapiPrefix:\s{0,9}["']([\w/-]{0,60})["']/.exec(boot)?.[1] ?? "api";
  for (const [path, raw] of files) {
    if (!/(?:^|\/)routes\/[^/]+\.php$/.test(path)) continue;
    const text = live(raw);
    const opens = new Map<number, string>();
    for (const m of text.matchAll(/(?:(?:->|::)prefix\(\s{0,9}["']([^"'\n]{1,80})["']\s{0,9}\)|["']prefix["']\s{0,9}=>\s{0,9}["']([^"'\n]{1,80})["'])[^;{]{0,400}\{/g)) if (/\bfunction\b/.test(m[0])) opens.set(m.index + m[0].length - 1, m[1] ?? m[2]);
    const routes = [...text.matchAll(LARAVEL_ROUTE), ...text.matchAll(OTHER_ROUTE)].sort((a, b) => a.index - b.index);
    const around: string[] = path.endsWith("/api.php") ? [api] : [];
    const base = around.length;
    let next = 0;
    for (let i = 0; i < text.length && next < routes.length && around.length < 200; i++) {
      if (i === routes[next].index) {
        const m = routes[next++];
        const end = (m[3] ?? m[2]).replace(/^\//, "");
        const address = `/${[...around, end].map((x) => x.replace(/^\/|\/$/g, "")).filter(Boolean).join("/")}`;
        const key = `${path} /${end}`;
        if (!/^(?:match|any|view|resource|apiResource)$/.test(m[1])) full.set(key, (full.get(key) ?? new Set()).add(address));
        else more.push({ path: address, file: path, methods: m[1] === "view" ? ["GET"] : m[1] === "match" ? uniq([...(m[2] ?? "").matchAll(/[A-Za-z]{3,10}/g)].map((x) => x[0].toUpperCase())) : null, ...(/esource$/.test(m[1]) ? { note: "And the usual addresses under it, for one of them" } : {}) });
      }
      if (text[i] === "{") around.push(opens.get(i) ?? "");
      else if (text[i] === "}" && around.length > base) around.pop();
    }
  }
  // The same ending in two groups is two addresses, and one that is commented out is none.
  return { whole: (r) => [...(full.get(`${r.file} ${r.path}`) ?? [])], more };
}

/** Outside services, by the package Laravel projects use for each. */
const COMPOSER_SERVICES: [RegExp, string, string][] = [
  [/^(?:laravel\/cashier|stripe\/stripe-php)$/, "Stripe", "Payments"],
  [/^laravel\/cashier-paddle$/, "Paddle", "Payments"],
  [/^resend\/resend-(?:laravel|php)$/, "Resend", "Email"],
  [/^symfony\/postmark-mailer$/, "Postmark", "Email"],
  [/^symfony\/mailgun-mailer$/, "Mailgun", "Email"],
  [/^twilio\/sdk$/, "Twilio", "Text messages and calls"],
  [/^algolia\/algoliasearch-client-php$/, "Algolia", "Search"],
  [/^(?:aws\/aws-sdk-php(?:-laravel)?|league\/flysystem-aws-s3-v3)$/, "Amazon Web Services", "Cloud services"],
  [/^openai-php\/(?:client|laravel)$/, "OpenAI", "AI models"],
  [/^laravel\/nightwatch$/, "Laravel Nightwatch", "Watching the running app"],
];

/** Tables, from the migrations that make them. */
function migrations(input: PlatformInput, dir: string): MapModel[] {
  const out = new Map<string, MapModel & { ids: string[] }>();
  for (const [file, text] of [...input.files].filter(([p]) => p.startsWith(join(dir, "database/migrations/"))).sort((a, b) => a[0].localeCompare(b[0]))) {
    // Only what running it does: `down` drops every table it made.
    const up = text.split(/\bfunction down\b/)[0];
    for (const m of up.matchAll(/\bSchema::drop(?:IfExists)?\(\s{0,20}["'](\w{1,80})["']/g)) out.delete(m[1]);
    for (const { match: m, body } of blocks(up, /\bSchema::(create|table)\(\s{0,20}["'](\w{1,80})["'][^{;]{0,300}\{/g)) {
      const columns = [...body.matchAll(/\$table->(\w{1,40})\(\s{0,10}["'](\w{1,80})["']/g)].filter((c) => !/^(?:index|unique|primary|foreign|drop\w*|rename\w*|fullText|spatialIndex)$/.test(c[1])).map((c) => c[2]);
      const ids = [...body.matchAll(/\bforeign(?:Id|Uuid|Ulid)?\(\s{0,10}["'](\w{1,80})["']\)([^;]{0,300})/g)].flatMap((f) => (/->constrained\(\s{0,4}["'](\w{1,80})["']/.exec(f[2])?.[1] ?? /->on\(\s{0,4}["'](\w{1,80})["']/.exec(f[2])?.[1] ?? (f[2].includes("->constrained(") ? `${f[1].replace(/_id$/, "")}s` : [])));
      // `foreignIdFor(Vault::class)` names the model, and the table is its name in the plural.
      for (const f of body.matchAll(/\$table->foreignIdFor\(\s{0,10}\\?([\w\\]{1,160})::class(?:\s{0,4},\s{0,4}["'](\w{1,80})["'])?\s{0,9}\)([^;]{0,400})/g)) {
        const model = f[1].split("\\").pop()!.replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase();
        columns.push(f[2] ?? `${model}_id`);
        if (f[3].includes("->constrained(")) ids.push(/->constrained\(\s{0,4}(?:table:\s{0,4})?["'](\w{1,80})["']/.exec(f[3])?.[1] ?? `${model}s`);
      }
      const had = out.get(m[2]) ?? { name: m[2], fields: 0, links: [], file, personal: [], ids: [] };
      if (m[1] === "table" && !out.has(m[2])) continue;
      had.fields += columns.length;
      had.personal = uniq([...(had.personal ?? []), ...personalKinds(columns)]);
      had.ids.push(...ids);
      out.set(m[2], had);
    }
  }
  // Laravel's own housekeeping is in every project, so it says nothing about this one.
  for (const t of ["cache", "cache_locks", "jobs", "job_batches", "failed_jobs", "sessions", "password_reset_tokens", "password_resets", "migrations", "personal_access_tokens"]) out.delete(t);
  return [...out.values()].map(({ ids, ...m }) => ({ ...m, links: uniq(ids.map((i) => (out.has(i) ? i : i.replace(/ys$/, "ies"))).filter((i) => i !== m.name && out.has(i))) }));
}

const NUMBERS: Record<string, string> = { Two: "2", Three: "3", Four: "4", Five: "5", Ten: "10", Fifteen: "15", Thirty: "30", Six: "6" };
const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
/** `->dailyAt('01:00')` in words. Null when nothing in the chain says how often. */
function often(chain: string): string | null {
  const time = /\b(?:dailyAt|weeklyOn|at)\([^)\n]{0,40}?["'](\d{1,2}:\d{2})["']/.exec(chain)?.[1]?.padStart(5, "0") ?? "00:00";
  const cron = /->cron\(\s{0,9}["']([\d*/, -]{5,60})["']/.exec(chain)?.[1];
  if (cron) return cron;
  const every = /->every(\w{1,12}?)(Minute|Hour|Second)s?\(/.exec(chain);
  if (every) return NUMBERS[every[1]] ? `Every ${NUMBERS[every[1]]} ${every[2].toLowerCase()}s` : every[1] === "Odd" ? "Every other hour" : null;
  const on = /->(everyMinute|hourly|hourlyAt|daily|dailyAt|at|twiceDaily|weekly|weeklyOn|monthly|monthlyOn|quarterly|yearly)\((\s{0,9}\d)?/.exec(chain);
  const day = on?.[1] === "weeklyOn" ? DAYS[Number(on[2])] : undefined;
  const kind = on?.[1].replace(/(?:At|On)$/, "");
  return kind === "everyMinute" ? "Every minute" : kind === "hourly" ? "Every hour" : kind === "daily" || kind === "at" ? `Every day at ${time}` : kind === "twiceDaily" ? "Twice a day"
    : kind === "weekly" ? (day ? `${day} at ${time}` : "Every week") : kind === "monthly" ? "Every month" : kind === "quarterly" ? "Every three months" : kind === "yearly" ? "Every year" : null;
}

/** What Laravel runs on a timer, from where it is told to. */
/** The same text with whole-line comments blanked, so nothing switched off is listed and every place in it stays put. */
const live = (text: string) => text.split("\n").map((l) => (/^\s{0,80}(?:\/\/|\*|#(?!\[))/.test(l) ? " ".repeat(l.length) : l)).join("\n");

function schedule(input: PlatformInput, dir: string): MapJob[] {
  const out: MapJob[] = [];
  for (const file of ["routes/console.php", "app/Console/Kernel.php", "bootstrap/app.php"].map((p) => join(dir, p))) {
    const text = live(input.files.get(file) ?? "");
    for (const m of text.matchAll(/(?:\bSchedule::|\$schedule->)(?:command|job|exec)\(\s{0,40}(?:["']([\w:.-]{1,80})[^"'\n]{0,200}["']|(?:new )?\\?([\w\\]{1,160}))/g)) {
      const chain = text.slice(m.index, m.index + 800).split(";")[0];
      const when = often(chain);
      if (when) out.push({ name: m[1] ?? m[2].split("\\").pop()!, when, file });
    }
  }
  return uniq(out, (j) => `${j.name} ${j.when}`);
}

export function readLaravel(input: PlatformInput): PlatformFound | null {
  const path = nearest([...input.files].filter(([p, t]) => /(?:^|\/)composer\.json$/.test(p) && ownCode(p) && "laravel/framework" in record(jsonOf(t).require)).map(([p]) => p));
  if (path === undefined) return null;
  const dir = dirOf(path);
  if (!input.paths.includes(join(dir, "artisan"))) return null;
  const json = jsonOf(input.files.get(path));
  const scripts = record(json.scripts);
  const out = nothing();
  const php = said(record(json.require).php);
  // Sail runs PHP and the database in Docker, but only once somebody has published its compose file.
  // It uses the one Docker picks when there are two, which may be for something else.
  const compose = ["compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"].map((p) => join(dir, p)).find((p) => input.paths.includes(p));
  const sail = /^ {1,8}laravel\.test:/m.test(input.files.get(compose ?? "") ?? "");
  const run = (s: string) => at(dir, sail ? `./vendor/bin/sail ${s}` : s);
  out.needs.push(php ? `PHP ${php}` : "PHP", "Composer");
  out.install.push({ command: at(dir, "composer install"), what: "Installs the PHP libraries" });
  if (sail) out.setup.push({ command: at(dir, "./vendor/bin/sail up -d"), what: "Starts the app and its database in Docker" });
  out.setup.push({ command: run(sail ? "artisan key:generate" : "php artisan key:generate"), what: "Fills in the app's own secret key" });
  out.setup.push({ command: run(sail ? "artisan migrate" : "php artisan migrate"), what: "Updates the database's shape" });
  if (sail) { /* Already running. */ }
  else if ("dev" in scripts) out.run.push({ command: at(dir, "composer run dev"), what: "Runs it on your machine, with everything it needs beside it" });
  else out.run.push({ command: at(dir, "php artisan serve"), what: "Runs it on your machine" });
  if (input.paths.some((p) => p.startsWith(join(dir, "database/seeders/")))) out.other.push({ command: run(sail ? "artisan db:seed" : "php artisan db:seed"), what: "Fills the database with sample data" });
  out.tests = input.paths.some((p) => p.startsWith(join(dir, "tests/")) && /Test\.php$/.test(p)) || input.paths.some((p) => p === join(dir, "tests/Pest.php"));
  if (out.tests) out.other.push({ command: run(sail ? "artisan test" : "php artisan test"), what: "Runs the tests" });
  out.models = migrations(input, dir);
  out.jobs = schedule(input, dir);
  for (const name of Object.keys(record(json.require))) { const s = COMPOSER_SERVICES.find(([re]) => re.test(name)); if (s && !out.services.some((x) => x.name === s[1])) out.services.push({ name: s[1], what: s[2], because: `${name} in ${path}` }); }
  const start = (p: string, why: string) => { if (input.paths.includes(join(dir, p))) out.start.push({ path: join(dir, p), why }); };
  start("routes/web.php", "The pages it answers, and the code behind each one");
  start("routes/api.php", "The API it answers");
  start("bootstrap/app.php", "What runs before every request");
  return out;
}

const TEMPLATE_WORDS: Record<string, string> = {
  "front-page": "The front page", home: "The list of posts", index: "Anything with no template of its own", single: "One post", page: "One page", archive: "A list of posts",
  category: "Posts in a category", tag: "Posts with a tag", author: "Posts by one person", search: "Search results", "404": "Nothing found", taxonomy: "Posts in a group", attachment: "One file",
};

/** `Theme Name: Acme` from the comment at the top of a theme or plugin. */
const header = (text: string, name: string) => new RegExp(`^[ \\t/*#@]{0,12}${name}:[ \\t]{0,20}([^\\n]{1,300})`, "mi").exec(text.slice(0, 8_000))?.[1].replace(/\*\/\s{0,9}$/, "").trim() || null;

export function readWordPress(input: PlatformInput): PlatformFound | null {
  const themes = [...input.files].filter(([p, t]) => /(?:^|\/)style\.css$/.test(p) && ownCode(p) && header(t, "Theme Name"));
  const plugins = [...input.files].filter(([p, t]) => p.endsWith(".php") && ownCode(p) && p.split("/").length <= 4 && header(t, "Plugin Name"));
  const site = input.paths.some((p) => /(?:^|\/)wp-content\/(?:themes|plugins)\//.test(p));
  const themePath = nearest(themes.map(([p]) => p));
  const pluginPath = nearest(plugins.map(([p]) => p));
  if (themePath === undefined && pluginPath === undefined) return null;

  const out = nothing();
  const main = themePath ?? pluginPath!;
  const text = input.files.get(main)!;
  const dir = dirOf(main);
  const kind = themePath !== undefined ? "theme" : "plugin";
  const wp = versionIn(header(text, "Requires at least"));
  const php = versionIn(header(text, "Requires PHP"));
  out.stack.push({ name: wp ? `WordPress (${wp} or later)` : "WordPress", version: null, what: "Server" }, { name: "PHP", version: php, what: "Language" });
  if (plugins.some(([, t]) => header(t, "WC requires at least")) || [...input.files].some(([p, t]) => p.endsWith(".php") && ownCode(p) && /\badd_theme_support\(\s{0,9}["']woocommerce["']|\bclass_exists\(\s{0,9}["']WooCommerce["']/.test(t))) out.stack.push({ name: "WooCommerce", version: null, what: "Shop" });
  out.about = site ? null : header(text, "Description")?.slice(0, 280) ?? null;

  const sage = record(jsonOf(input.files.get(join(dir, "composer.json"))).require)["roots/acorn"];
  if (sage) out.stack.push({ name: "Acorn", version: versionIn(said(sage)), what: "Blade templates and Laravel's tools in WordPress" });
  for (const [path] of themes) {
    const at = dirOf(path);
    // With Blade, the file at the top only hands over to the real templates.
    const blade = input.paths.filter((p) => p.startsWith(join(at, "resources/views/")) && /\/resources\/views\/[\w-]{1,80}\.blade\.php$/.test(`/${p}`));
    for (const p of blade) {
      const file = baseOf(p).replace(/\.blade\.php$/, "");
      const named = /\bTemplate Name:[ \t]{0,20}([^\n*]{1,80})/.exec((input.files.get(p) ?? "").slice(0, 4_000))?.[1].replace(/--\}\}\s{0,9}$/, "").trim();
      const word = named ? `The "${named}" layout` : TEMPLATE_WORDS[file] ?? TEMPLATE_WORDS[/^(single|page|archive|category|tag|taxonomy|author)-/.exec(file)?.[1] ?? ""];
      if (word) out.screens.push({ path: `${themes.length > 1 ? `${baseOf(at)}/` : ""}${baseOf(p)}`, file: p, methods: null, note: word });
    }
    if (blade.length) continue;
    for (const p of input.paths) {
      if (!under(p, at) || !/^(?:[\w-]{1,80}\.php|(?:page-templates|templates)\/[\w-]{1,80}\.(?:php|html))$/.test(at ? p.slice(at.length + 1) : p)) continue;
      const file = baseOf(p).replace(/\.\w+$/, "");
      const own = /\bTemplate Name:[ \t]{0,20}([^\n*]{1,80})/.exec((input.files.get(p) ?? "").slice(0, 4_000))?.[1].trim();
      const word = own ? `The "${own}" layout` : TEMPLATE_WORDS[file] ?? TEMPLATE_WORDS[/^(single|page|archive|category|tag|taxonomy|author)-/.exec(file)?.[1] ?? ""];
      if (word) out.screens.push({ path: `${themes.length > 1 ? `${baseOf(at)}/` : ""}${baseOf(p)}`, file: p, methods: null, note: word });
    }
  }
  // On a whole site the other plugins are somebody else's, so only a plugin's own repository is read for these.
  if (!site) {
    for (const [file, code] of input.files) {
      if (!file.endsWith(".php") || !ownCode(file)) continue;
      for (const m of code.matchAll(/\bregister_rest_route\(\s{0,40}["']([^"'\n]{1,120})["']\s{0,20},\s{0,40}["']([^"'\n]{1,200})["']/g)) {
        const verbs = uniq([...inside(code, code.indexOf("(", m.index), 1_500).matchAll(/["']methods["']\s{0,10}=>\s{0,10}(?:["']([A-Z, ]{3,40})["']|\\?WP_REST_Server::(\w{4,12}))/g)].flatMap((v) => v[1]?.split(/, ?/) ?? { READABLE: ["GET"], CREATABLE: ["POST"], EDITABLE: ["POST", "PUT", "PATCH"], DELETABLE: ["DELETE"] }[v[2]] ?? []));
        out.api.push({ path: `/wp-json/${m[1]}/${m[2].replace(/^\//, "")}`, file, methods: verbs.length ? verbs : null });
      }
      for (const m of code.matchAll(/\badd_action\(\s{0,20}["']wp_ajax_(?:nopriv_)?(\w{1,80})["']/g)) out.api.push({ path: `/wp-admin/admin-ajax.php?action=${m[1]}`, file, methods: null });
      for (const m of code.matchAll(/\bwp_schedule_event\([^,;]{1,120},\s{0,20}["'](\w{1,40})["']\s{0,9},\s{0,20}["'](\w{1,80})["']/g)) {
        out.jobs.push({ name: m[2], when: { hourly: "Every hour", twicedaily: "Twice a day", daily: "Every day", weekly: "Every week" }[m[1]] ?? m[1], file });
      }
    }
    out.api = uniq(out.api, (r: MapRoute) => r.path);
  }

  const start = (p: string, why: string) => { if (input.paths.includes(join(dir, p))) out.start.push({ path: join(dir, p), why }); };
  if (kind === "theme") { start("functions.php", "Where the theme starts"); start("theme.json", "Its colours, type and spacing"); start("header.php", "The top of every page"); }
  if (pluginPath !== undefined) out.start.push({ path: pluginPath, why: "Where the plugin starts" });

  out.needs.push(`${site ? "PHP and MySQL" : "a WordPress site on your machine"}${wp && !site ? `, version ${wp} or later` : ""}`);
  const composer = nearest(input.paths.filter((p) => /(?:^|\/)composer\.json$/.test(p) && (dirOf(p) === dir || dirOf(p) === "")));
  if (composer !== undefined) { out.needs.push("Composer"); out.install.push({ command: at(dirOf(composer), "composer install"), what: "Installs the PHP libraries" }); }
  if (input.paths.includes(".wp-env.json")) out.run.push({ command: "npx wp-env start", what: "Starts WordPress in Docker with this inside it" });
  else if (site) {
    const sample = nearest(input.paths.filter((p) => /(?:^|\/)wp-config-sample\.php$/.test(p)));
    if (sample !== undefined && !input.paths.includes(join(dirOf(sample), "wp-config.php"))) out.setup.push({ command: `cp ${sh(sample)} ${sh(join(dirOf(sample), "wp-config.php"))}`, what: "Makes your settings file. Fill in your database's details" });
    out.missing.push({ path: "The database and wp-content/uploads", what: "What the site says and its pictures. Neither is in the repository, so ask for a copy" });
  } else {
    const domain = header(text, "Text Domain");
    const slug = domain && /^[\w-]{1,80}$/.test(domain) ? domain : dir ? baseOf(dir) : kind === "theme" ? "this-theme" : baseOf(main).replace(/\.php$/, "");
    const folder = `/path/to/wordpress/wp-content/${kind}s/${slug}`;
    out.run.push({ command: `ln -s "$(pwd)${dir ? `/${dir.replace(/["$`\\]/g, "")}` : ""}" ${sh(folder)}`, what: `Puts the ${kind} in your WordPress. Change the path to yours` } satisfies Command,
      { command: `wp ${kind} activate ${sh(slug)}`, what: `Turns it on. Needs WP-CLI, or use ${kind === "theme" ? "Appearance, Themes" : "Plugins"} in WordPress` });
  }
  const phpunit = input.paths.some((p) => /(?:^|\/)phpunit(?:\.xml)?(?:\.dist)?(?:\.xml)?$/.test(p) && ownCode(p));
  out.tests = phpunit;
  if (phpunit) out.other.push({ command: at(composer !== undefined ? dirOf(composer) : dir, "vendor/bin/phpunit"), what: "Runs the tests" });
  if (site) out.apps = [...themes.map(([p, t]) => ({ name: header(t, "Theme Name")!, path: dirOf(p), what: "Package" })), ...plugins.map(([p, t]) => ({ name: header(t, "Plugin Name")!, path: dirOf(p) || p, what: "Package" }))].slice(0, 30);
  return out;
}
