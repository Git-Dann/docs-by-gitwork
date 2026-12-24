/**
 * The product map: what a repository is made of, in the order a new developer needs it. Pure, and
 * bounded, so it can be stored on a scan. See src/types/pulse-map.ts for what each part means.
 */
import { squashAll } from "./squash";
import { personalKinds } from "./personal";
import type { MapGap, MapJob, MapModel, MapRoute, MapService, MapSetting, ProductMap } from "@/types/pulse-map";
import { IMAGE_RULES, SERVICE_RULES, STACK_RULES } from "./services";
import { actionAreas, areasOf, findRoutes } from "./routes";

export interface MapSource {
  owner: string;
  repo: string;
  paths: readonly string[];
  files: ReadonlyMap<string, string>;
  /** A Supabase project's SQL, which is read separately. */
  sql?: { files: ReadonlyMap<string, string> };
  truncated: boolean;
  /** Works out what stands in front of each address. Given only with a full copy of the code. */
  protect?: (api: MapRoute[]) => { api: MapRoute[]; extra: MapRoute[] };
}

const VENDORED = /(?:^|\/)(?:node_modules|vendor|Pods|Carthage|\.build|dist|build|out|third_party)\//;
const NOT_THE_PRODUCT = /(?:^|\/)(?:__tests__|__mocks__|tests?|e2e|examples?|fixtures|templates?|demo|docs)\//i;
const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|rb|php|go|java|kt|cs|swift|dart|rs)$/i;

interface Manifest { path: string; dir: string; json: Record<string, unknown> }
const record = (v: unknown): Record<string, string> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {});
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, "")}…`);

function manifests(files: ReadonlyMap<string, string>): Manifest[] {
  const out: Manifest[] = [];
  for (const [path, body] of files) {
    if (!/(?:^|\/)package\.json$/.test(path) || VENDORED.test(path) || NOT_THE_PRODUCT.test(path)) continue;
    try {
      const json = JSON.parse(body) as Record<string, unknown>;
      if (json && typeof json === "object") out.push({ path, dir: path.replace(/\/?package\.json$/, ""), json });
    } catch { /* not a manifest anyone can use */ }
  }
  return out.sort((a, b) => a.dir.length - b.dir.length || a.dir.localeCompare(b.dir));
}

/** Every declared dependency, name to version, across ecosystems. */
function dependencies(pkgs: Manifest[], files: ReadonlyMap<string, string>): Map<string, { version: string | null; from: string }> {
  const out = new Map<string, { version: string | null; from: string }>();
  const add = (name: string, version: string | null, from: string) => { if (!out.has(name)) out.set(name, { version, from }); };
  const plain = (v: string | undefined) => /\d+(?:\.\d+)*/.exec(v ?? "")?.[0] ?? null;
  for (const p of pkgs) for (const [n, v] of Object.entries({ ...record(p.json.dependencies), ...record(p.json.devDependencies) })) add(n, plain(String(v)), p.path);
  for (const [path, body] of files) {
    if (VENDORED.test(path) || NOT_THE_PRODUCT.test(path)) continue;
    if (/(?:^|\/)requirements[\w.-]*\.txt$/.test(path)) for (const m of body.matchAll(/^([A-Za-z][\w.-]*)(?:\[[^\]]*\])?\s*(?:[=<>~!]=?=?\s*([\d.]+))?/gm)) add(m[1].toLowerCase(), m[2] ?? null, path);
    else if (/(?:^|\/)pyproject\.toml$/.test(path)) {
      const listed = /^dependencies\s*=\s*\[([\s\S]*?)^\]/m.exec(body)?.[1] ?? "";
      for (const m of listed.matchAll(/["']([A-Za-z][\w.-]*)(?:\[[^\]]*\])?\s*(?:[=<>~!]=?=?\s*([\d.]+))?/g)) add(m[1].toLowerCase(), m[2] ?? null, path);
      const poetry = /^\[tool\.poetry\.dependencies\]\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(body)?.[1] ?? "";
      for (const m of poetry.matchAll(/^([A-Za-z][\w.-]*)\s*=\s*(?:["'][\^~>=]*([\d.]+)|)/gm)) if (m[1] !== "python") add(m[1].toLowerCase(), m[2] ?? null, path);
    } else if (/(?:^|\/)Gemfile$/.test(path)) for (const m of body.matchAll(/^\s*gem\s+["']([\w-]+)["'](?:\s*,\s*["'][~>=\s]*([\d.]+))?/gm)) add(m[1], m[2] ?? null, path);
    else if (/(?:^|\/)composer\.json$/.test(path)) {
      try { const j = JSON.parse(body) as Record<string, unknown>; for (const [n, v] of Object.entries(record(j.require))) add(n, plain(String(v)), path); } catch { /* skip */ }
    }
  }
  return out;
}

/** The README's opening paragraph, if it has one: not a title, badge, image, list or code. */
export function firstParagraph(readme: string): string | null {
  const plain = readme.slice(0, 20_000).replace(/<!--[\s\S]*?-->/g, " ").replace(/```[\s\S]*?```/g, "").replace(/<[^<>]{1,2000}>/g, " ");
  // Only the introduction: under a second heading it is instructions, not what the product is.
  const body = plain.split(/^##+ /m)[0];
  for (const block of body.split(/\n\s*\n/)) {
    const line = block.trim().replace(/\s*\n\s*/g, " ");
    if (!line || /^(?:#|=|-|\*\s|\d+\.|>|\||\[!\[|!\[|:)/.test(line)) continue;
    const said = line.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").trim();
    if (said.split(/\s+/).length >= 5) return clip(said, 280);
  }
  return null;
}

/** "0 3 * * *" → "Every day at 03:00 UTC". A schedule it can't put in words is given as written. */
export function cronInWords(cron: string): string {
  const [min, hour, dom, mon, dow, ...rest] = cron.trim().split(/\s+/);
  if (rest.length || !dow) return cron.trim();
  const at = `${hour.padStart(2, "0")}:${min.padStart(2, "0")}`;
  const every = /^\*\/(\d+)$/;
  if (mon === "*" && dom === "*") {
    if (dow === "*") {
      if (min === "*" && hour === "*") return "Every minute";
      if (every.test(min) && hour === "*") return `Every ${every.exec(min)![1]} minutes`;
      if (/^\d+$/.test(min) && hour === "*") return "Every hour";
      if (/^\d+$/.test(min) && every.test(hour)) return `Every ${every.exec(hour)![1]} hours`;
      if (/^\d+$/.test(min) && /^\d+$/.test(hour)) return `Every day at ${at}`;
    }
    if (/^\d+$/.test(min) && /^\d+$/.test(hour)) {
      if (dow === "1-5") return `Weekdays at ${at}`;
      if (/^[0-7]$/.test(dow)) return `${["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"][Number(dow)]} at ${at}`;
    }
  }
  return cron.trim();
}

function jobsOf(files: ReadonlyMap<string, string>): MapJob[] {
  const jobs: MapJob[] = [];
  for (const [path, body] of files) {
    if (VENDORED.test(path)) continue;
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) {
      const name = /^name:\s*["']?([^"'\n#]+)/m.exec(body)?.[1].trim() ?? path.split("/").pop()!;
      for (const m of body.matchAll(/^\s*-\s*cron:\s*["']?([^"'\n#]+)["']?/gm)) jobs.push({ name, when: cronInWords(m[1]), file: path });
    } else if (/(?:^|\/)vercel\.json$/.test(path)) {
      try {
        const crons = (JSON.parse(body) as { crons?: { path?: string; schedule?: string }[] }).crons ?? [];
        for (const c of crons) if (c.path && c.schedule) jobs.push({ name: c.path, when: cronInWords(c.schedule), file: path });
      } catch { /* skip */ }
    } else if (/(?:^|\/)(?:crontab|[\w.-]+\.cron)$/.test(path)) {
      for (const line of body.split("\n")) {
        const m = /^\s*((?:[\d*/,-]+\s+){4}[\d*/,\w-]+)\s+(\S.*)$/.exec(line);
        if (m) jobs.push({ name: jobName(m[2]), when: cronInWords(m[1]), file: path });
      }
    }
  }
  return jobs.slice(0, 60);
}

/** A crontab command by what it calls: the last path in it, without the shell around it. */
function jobName(command: string): string {
  const script = /(?:^|\s)(?:\S*\/)?([\w.-]+\.(?:sh|js|ts|py|rb)(?:\s+[\w:-]+)?)/.exec(command)?.[1];
  const url = /(?:https?:\/\/[^/\s"']+|\$\w+|\$\{\w+\})?(\/api\/[\w\-/.[\]]+)/.exec(command)?.[1];
  return url ?? script ?? clip(command.replace(/\s*(?:>>?|2>&1|\|).*$/, "").trim(), 80);
}

/** `model X { … }` from a Prisma schema. */
function prismaModels(path: string, body: string): MapModel[] {
  const blocks = [...body.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)];
  const names = new Set(blocks.map((b) => b[1]));
  return blocks.map((b) => {
    const fields = [...b[2].matchAll(/^\s+(\w+)\s+(\w+)(\[\])?\??(?=\s|$)/gm)];
    const links = [...new Set(fields.map((f) => f[2]).filter((t) => names.has(t) && t !== b[1]))];
    const own = fields.filter((f) => !names.has(f[2])).map((f) => f[1]);
    return { name: b[1], fields: own.length, links, file: path, personal: personalKinds(own) };
  });
}

function drizzleModels(path: string, body: string): MapModel[] {
  const blocks = [...body.matchAll(/(?:export\s+)?const\s+(\w+)\s*=\s*(?:pgTable|mysqlTable|sqliteTable)\(\s*["'`]([\w-]+)["'`]\s*,\s*(?:\([^)]*\)\s*=>\s*)?\(?\{([\s\S]*?)^\}/gm)];
  const byVar = new Map(blocks.map((b) => [b[1], b[2]]));
  return blocks.map((b) => ({
    name: b[2],
    fields: [...b[3].matchAll(/^\s+\w+\s*:/gm)].length,
    personal: personalKinds([...b[3].matchAll(/^\s+(\w+)\s*:/gm)].map((m) => m[1])),
    links: [...new Set([...b[3].matchAll(/references\(\s*(?:\([^)]*\)|)\s*(?::\s*\w+\s*)?=>\s*(\w+)\./g)].map((m) => byVar.get(m[1])).filter((n): n is string => Boolean(n && n !== b[2])))],
    file: path,
  }));
}

function djangoModels(path: string, body: string): MapModel[] {
  const out: MapModel[] = [];
  let open: MapModel | null = null;
  let names: string[] = [];
  for (const line of body.split("\n")) {
    const cls = /^class\s+(\w+)\(([^)]*)\)\s*:/.exec(line);
    if (cls) {
      open = /\bModel\b/.test(cls[2]) ? { name: cls[1], fields: 0, links: [], file: path } : null;
      names = [];
      if (open) out.push(open);
    } else if (/^\S/.test(line)) open = null;
    else if (open) {
      const link = /\bmodels\.(?:ForeignKey|OneToOneField|ManyToManyField)\(\s*["']?(?:\w+\.)?(\w+)/.exec(line)?.[1];
      if (link) { if (link !== open.name && link !== "self" && !open.links.includes(link)) open.links.push(link); }
      else {
        const field = /^\s+(\w+)\s*=\s*models\.\w+Field\(/.exec(line)?.[1];
        if (field) { open.fields++; names.push(field); open.personal = personalKinds(names); }
      }
    }
  }
  return out;
}

/** Tables from plain `CREATE TABLE` statements, for a project whose schema is its SQL. */
function sqlModels(sql: ReadonlyMap<string, string>): MapModel[] {
  const out = new Map<string, MapModel>();
  for (const [path, body] of [...sql].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const statement of body.replace(/--[^\n]*/g, "").split(";")) {
      const drop = /\bdrop\s+table\s+(?:if\s+exists\s+)?(?:"?\w+"?\.)?"?(\w+)"?/i.exec(statement);
      if (drop) out.delete(drop[1]);
      const m = /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?(\w+)"?\.)?"?(\w+)"?\s*\(/i.exec(statement);
      if (!m || (m[1] && !/^public$/i.test(m[1]))) continue;
      const inside = statement.slice(m.index + m[0].length);
      const cols = inside.split(/,\s*\n/).map((c) => c.trim()).filter((c) => /^["\w]/.test(c) && !/^(?:constraint|primary\s+key|foreign\s+key|unique|check)\b/i.test(c));
      const links = [...inside.matchAll(/\breferences\s+(?:"?\w+"?\.)?"?(\w+)"?/gi)].map((l) => l[1]).filter((n) => n !== m[2]);
      out.set(m[2], { name: m[2], fields: cols.length, links: [...new Set(links)], file: path, personal: personalKinds(cols.map((c) => /^"?(\w+)/.exec(c)?.[1] ?? "")) });
    }
  }
  return [...out.values()];
}

/** Set by the platform or the tools, so nobody has to be told about them. */
const GIVEN = /^(?:NODE_ENV|CI|PORT|HOST|HOSTNAME|HOME|PATH|PWD|USER|SHELL|TZ|LANG|DEBUG|TMPDIR|DEV|PROD|MODE|SSR|BASE_URL|NEXT_RUNTIME|NEXT_PHASE|GITHUB_\w+|RUNNER_\w+|VERCEL|VERCEL_\w+|NEXT_PUBLIC_VERCEL_\w+|npm_\w+|JEST_\w+|VITEST\w*|FORCE_COLOR|NO_COLOR|TERM|DENO_\w+|SB_\w+|SUPABASE_DB_URL)$/;
const ENV_READS = [
  /\bprocess\.env\.([A-Z][A-Z0-9_]+)\b/g,
  /\bprocess\.env\[\s*["'`]([A-Z][A-Z0-9_]+)["'`]\s*\]/g,
  /\bimport\.meta\.env\.([A-Z][A-Z0-9_]+)\b/g,
  /\bDeno\.env\.get\(\s*["'`]([A-Z][A-Z0-9_]+)["'`]/g,
  /\bBun\.env\.([A-Z][A-Z0-9_]+)\b/g,
  /\bos\.(?:environ(?:\.get\(\s*|\[\s*)|getenv\(\s*)["']([A-Z][A-Z0-9_]+)["']/g,
  /\bENV(?:\.fetch\(\s*|\[\s*)["']([A-Z][A-Z0-9_]+)["']/g,
  /\bos\.Getenv\(\s*"([A-Z][A-Z0-9_]+)"/g,
  /(?<![\w.])env\(\s*["']([A-Z][A-Z0-9_]+)["']/g,
];
const ENV_EXAMPLE = /(?:^|\/)\.?env\.(?:example|sample|template|dist)$|(?:^|\/)\.env(?:\.\w+)?\.(?:example|sample|template)$/i;

function settingsOf(files: ReadonlyMap<string, string>): { settings: MapSetting[]; hasExample: boolean } {
  const readBy = new Map<string, Set<string>>();
  const listed = new Set<string>();
  let hasExample = false;
  for (const [path, body] of files) {
    if (VENDORED.test(path)) continue;
    if (ENV_EXAMPLE.test(path)) {
      hasExample = true;
      for (const m of body.matchAll(/^\s*#?\s*(?:export\s+)?([A-Z][A-Z0-9_]+)\s*=/gm)) listed.add(m[1]);
      continue;
    }
    if (/(?:^|\/)README/i.test(path)) {
      for (const m of body.matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]{3,})\s*=|^\|?\s*`([A-Z][A-Z0-9_]{3,})`\s*\|/gm)) listed.add(m[1] ?? m[2]);
      continue;
    }
    if (!SOURCE.test(path) || /\.(?:test|spec)\.|(?:^|\/)(?:__tests__|tests?|e2e)\//.test(path)) continue;
    for (const re of ENV_READS) for (const m of body.matchAll(re)) {
      if (!GIVEN.test(m[1])) readBy.set(m[1], (readBy.get(m[1]) ?? new Set()).add(path));
    }
  }
  const names = new Set([...readBy.keys(), ...[...listed].filter((n) => !GIVEN.test(n) && n.includes("_"))]);
  return {
    hasExample,
    settings: [...names].sort().slice(0, 300).map((name) => ({
      name, documented: listed.has(name),
      inBrowser: /^(?:NEXT_PUBLIC|VITE|REACT_APP|PUBLIC|EXPO_PUBLIC|NUXT_PUBLIC|GATSBY)_/.test(name),
      files: [...(readBy.get(name) ?? [])].slice(0, 3),
    })),
  };
}

const SCRIPT_WORDS: [RegExp, string][] = [
  [/^(?:dev|start:dev|develop|serve)$/, "Runs it on your machine"],
  [/^start$/, "Starts the built app"],
  [/^build$/, "Builds it for release"],
  [/^(?:test|test:unit|test:ci)$/, "Runs the tests"],
  [/^(?:e2e|test:e2e|playwright|cypress)$/, "Runs the browser tests"],
  [/^lint$/, "Checks code style"],
  [/^(?:typecheck|type-check|types|check-types|tsc)$/, "Checks the types"],
  [/^(?:verify|check|ci|validate)$/, "Runs every check at once"],
  [/^(?:db:migrate|migrate|migrate:dev|db:push)$/, "Updates the database's shape"],
  [/^(?:db:seed|seed)$/, "Fills the database with sample data"],
  [/^(?:db:generate|generate|codegen|prisma:generate)$/, "Generates code from the schema"],
  [/^(?:storybook)$/, "Opens the component library"],
  [/^format$/, "Formats the code"],
];

function runOf(src: MapSource, pkgs: Manifest[], deps: Map<string, unknown>, images: string[]): ProductMap["run"] {
  const has = (re: RegExp) => src.paths.some((p) => re.test(p));
  const root = pkgs.find((p) => p.dir === "") ?? pkgs[0];
  const needs: string[] = [];
  const steps: { command: string; what: string }[] = [];
  const other: { command: string; what: string }[] = [];
  const example = src.paths.find((p) => ENV_EXAMPLE.test(p) && !p.includes("/")) ?? src.paths.find((p) => ENV_EXAMPLE.test(p));
  const composes = src.paths.filter((p) => /(?:^|\/)(?:docker-)?compose(?:\.\w+)?\.ya?ml$/.test(p) && !NOT_THE_PRODUCT.test(p));
  const compose = composes.find((p) => !p.includes("/")) ?? composes.find((p) => /dev|local/i.test(p));
  if (root) {
    const engine = text(record(root.json.engines).node) ?? text(src.files.get(".nvmrc"));
    const manager = /^(\w+)@/.exec(text(root.json.packageManager) ?? "")?.[1]
      ?? (has(/^pnpm-lock\.yaml$/) ? "pnpm" : has(/^yarn\.lock$/) ? "yarn" : has(/^bun\.lockb?$/) ? "bun" : "npm");
    needs.push(engine ? `Node.js ${engine.replace(/^v/, "")}` : "Node.js (the project does not say which version)");
    if (manager !== "npm") needs.push(manager);
    const at = root.dir ? `cd ${root.dir} && ` : "";
    steps.push({ command: `${at}${manager} install`, what: "Installs the libraries" });
    if (example) steps.push({ command: `cp ${example} ${example.replace(/\.(?:example|sample|template|dist)$/i, "")}`, what: "Makes your settings file. Ask for the values" });
    if (compose && images.length) steps.push({ command: `docker compose -f ${compose} up -d`, what: `Starts ${images.join(", ")}` });
    const scripts = record(root.json.scripts);
    const call = (n: string) => `${at}${manager === "npm" ? (n === "test" || n === "start" ? "npm" : "npm run") : manager === "bun" ? "bun run" : manager} ${n}`;
    const known = Object.keys(scripts).flatMap((n) => { const w = SCRIPT_WORDS.find(([re]) => re.test(n)); return w ? [{ n, what: w[1] }] : []; });
    const db = known.find((k) => /database's shape/.test(k.what));
    if (db) steps.push({ command: call(db.n), what: db.what });
    const run = known.find((k) => /on your machine/.test(k.what)) ?? known.find((k) => k.n === "start");
    if (run) steps.push({ command: call(run.n), what: run.what });
    for (const k of known) if (k !== db && k !== run) other.push({ command: call(k.n), what: k.what });
  } else if (has(/(?:^|\/)(?:pyproject\.toml|requirements\.txt)$/)) {
    needs.push("Python");
    const req = src.paths.find((p) => /(?:^|\/)requirements\.txt$/.test(p));
    steps.push(req ? { command: `pip install -r ${req}`, what: "Installs the libraries" } : { command: has(/^uv\.lock$/) ? "uv sync" : has(/^poetry\.lock$/) ? "poetry install" : "pip install -e .", what: "Installs the libraries" });
    if (has(/^manage\.py$/)) steps.push({ command: "python manage.py migrate", what: "Updates the database's shape" }, { command: "python manage.py runserver", what: "Runs it on your machine" });
  }
  if (images.length || compose) needs.push("Docker");
  if (deps.has("@prisma/client") && !images.includes("PostgreSQL") && !images.includes("MySQL")) needs.push("A database to connect to");
  return { needs, steps, other: other.slice(0, 10) };
}

const DOC_WORDS: [RegExp, string][] = [
  [/^README(?:\.\w+)?$/i, "What it is"],
  [/^(?:docs\/)?CONTRIBUTING(?:\.\w+)?$/i, "How changes are made"],
  [/^(?:docs\/)?ONBOARDING(?:\.\w+)?$/i, "For someone new"],
  [/^(?:docs\/)?ARCHITECTURE[^/]*\.\w+$/i, "How it is put together"],
  [/^(?:AGENTS|CLAUDE)\.md$/, "The project's rules, written for AI tools and people"],
  [/^(?:docs\/)?(?:DEPLOY\w*|RUNBOOK[^/]*|OPERATIONS)\.\w+$/i, "How it is released and looked after"],
  [/^(?:docs\/)?(?:DESIGN|STYLEGUIDE)\.\w+$/i, "How it should look"],
  [/^(?:docs\/)?SECURITY(?:\.\w+)?$/i, "How to report a security problem"],
  [/^(?:docs\/)?CHANGELOG(?:\.\w+)?$/i, "What has changed"],
];

function startOf(src: MapSource, models: MapModel[]): ProductMap["start"] {
  const out: ProductMap["start"] = [];
  const add = (re: RegExp, why: string) => { const p = src.paths.filter((x) => re.test(x) && !VENDORED.test(x) && !NOT_THE_PRODUCT.test(x)).sort((a, b) => a.length - b.length)[0]; if (p) out.push({ path: p, why }); };
  add(/(?:^|\/)(?:src\/)?app\/(?:(?:\[[^\]]+\]|\([^)]+\))\/)?layout\.[jt]sx$|(?:^|\/)pages\/_app\.[jt]sx$|(?:^|\/)src\/(?:App|main)\.(?:[jt]sx?|vue|svelte)$|(?:^|\/)app\/root\.[jt]sx$|(?:^|\/)src\/app\.html$/, "Every page is drawn inside this");
  add(/(?:^|\/)(?:src\/)?(?:middleware|proxy)\.[jt]s$|(?:^|\/)src\/hooks\.server\.[jt]s$/, "Runs before every request");
  add(/^(?:(?:apps\/)?(?:api|server|backend)\/)?(?:src\/)?(?:server|index|main|app)\.(?:py|go|[cm]?[jt]s)$/, "Where the server starts");
  if (models[0]) out.push({ path: models[0].file, why: "The data the product keeps" });
  add(/(?:^|\/)(?:src\/)?(?:lib\/|server\/|utils\/)?auth(?:\/index|\.config|\/options)?\.[jt]s$/, "Who can sign in");
  add(/^(?:docker-)?compose(?:\.\w+)?\.ya?ml$/, "What runs alongside it");
  const seen = new Set<string>();
  return out.filter((o) => !seen.has(o.path) && seen.add(o.path)).slice(0, 7);
}

export function buildProductMap(src: MapSource): ProductMap {
  const { paths } = src;
  const files = squashAll(src.files);
  const pkgs = manifests(files);
  const deps = dependencies(pkgs, files);
  const readmePath = [...files.keys()].find((p) => /^README(?:\.\w+)?$/i.test(p));
  const readme = readmePath ? files.get(readmePath)! : null;
  const found = findRoutes(paths, files);
  const guarded = src.protect?.(found.api);
  if (guarded) found.api = guarded.api;
  const actions = guarded?.extra ?? [];

  const services: MapService[] = [];
  const stack: ProductMap["stack"] = [];
  for (const [name, dep] of deps) {
    const s = SERVICE_RULES.find(([re]) => re.test(name));
    if (s && !services.some((x) => x.name === s[1])) services.push({ name: s[1], what: s[2], because: `${name} in ${dep.from}` });
    const t = STACK_RULES.find(([re]) => re.test(name));
    const label = t ? t[1] || name.replace(/^@(\w+)\/test$/, "$1").replace(/^\w+\//, "") : "";
    if (t && !stack.some((x) => x.name === label)) stack.push({ name: label, version: dep.version, what: t[2] });
  }
  const order = STACK_RULES.map((r) => r[2]);
  stack.sort((a, b) => order.indexOf(a.what) - order.indexOf(b.what));

  const images: string[] = [];
  for (const [path, body] of files) {
    if (!/(?:^|\/)(?:docker-)?compose(?:[.\w-]*)?\.ya?ml$/.test(path)) continue;
    for (const m of body.matchAll(/^\s*image:\s*["']?([^\s"'#]+)/gm)) {
      const r = IMAGE_RULES.find(([re]) => re.test(m[1]));
      if (r && !images.includes(r[1])) { images.push(r[1]); services.push({ name: r[1], what: r[2], because: `${m[1]} in ${path}` }); }
    }
  }

  const models: MapModel[] = [];
  for (const [path, body] of files) {
    if (VENDORED.test(path) || NOT_THE_PRODUCT.test(path)) continue;
    if (path.endsWith(".prisma")) models.push(...prismaModels(path, body));
    else if (/\b(?:pg|mysql|sqlite)Table\(/.test(body) && /\.[jt]s$/.test(path)) models.push(...drizzleModels(path, body));
    else if (/(?:^|\/)models(?:\/\w+)?\.py$/.test(path)) models.push(...djangoModels(path, body));
  }
  if (models.length === 0) models.push(...sqlModels(src.sql?.files ?? new Map([...files].filter(([p]) => p.endsWith(".sql")))));
  // The most connected first: they are what the product is about.
  const degree = new Map<string, number>();
  for (const m of models) for (const l of m.links) { degree.set(l, (degree.get(l) ?? 0) + 1); }
  models.sort((a, b) => (degree.get(b.name) ?? 0) - (degree.get(a.name) ?? 0) || b.fields - a.fields || a.name.localeCompare(b.name));

  const { settings, hasExample } = settingsOf(files);
  const run = runOf(src, pkgs, deps, images);
  const docs = DOC_WORDS.flatMap(([re, what]) => { const p = paths.find((x) => re.test(x)); return p ? [{ path: p, what }] : []; });
  const jobs = jobsOf(files);

  // A scan that could not take a full copy reads a sample through GitHub's API. The routes still
  // come from the whole list of files, but data, services and settings only from what was read.
  const source = paths.filter((p) => SOURCE.test(p) && !VENDORED.test(p));
  const readInPart = source.filter((p) => files.has(p)).length < source.length * 0.9;
  const gaps: MapGap[] = [];
  const missing = settings.filter((s) => !s.documented);
  if (!readme && !paths.some((p) => /^README/i.test(p))) gaps.push({ title: "There is no README", fix: "Add one that says what the product does, how to run it, and who looks after it." });
  else if (readme && !/```|\b(?:npm|pnpm|yarn|bun|pip|poetry|uv|docker|bundle|composer|make|go run|cargo)\s+\w+/.test(readme)) gaps.push({ title: "The README does not say how to run it", fix: "Add the commands to install and start it, in order." });
  if (settings.length > 0 && !hasExample) gaps.push({ title: "There is no example settings file", fix: `Add a .env.example listing the ${settings.length === 1 ? "setting" : `${settings.length} settings`} it uses, without ${settings.length === 1 ? "its value" : "their values"}.` });
  else if (missing.length > 0) gaps.push({ title: `${missing.length} ${missing.length === 1 ? "setting is" : "settings are"} not in the example file`, fix: `Add ${missing.slice(0, 4).map((s) => s.name).join(", ")}${missing.length > 4 ? ` and ${missing.length - 4} more` : ""}, with a note on where each value comes from.` });
  if (pkgs.length && /does not say/.test(run.needs[0] ?? "")) gaps.push({ title: "It does not say which Node.js version it needs", fix: 'Add "engines" to package.json, or a .nvmrc file.' });
  if (pkgs.length && !pkgs.some((p) => Object.keys(record(p.json.scripts)).some((n) => /test|e2e/i.test(n)))) gaps.push({ title: "There is no command to run tests", fix: "Add a test script, so a change can be checked before it is released." });

  const isApp = (p: Manifest) => p.dir !== "";
  return {
    version: 1,
    repo: `${src.owner}/${src.repo}`,
    about: (readme && firstParagraph(readme)) ?? text(pkgs.find((p) => p.dir === "")?.json.description) ?? null,
    apps: pkgs.filter(isApp).length > 0
      ? pkgs.filter(isApp).slice(0, 30).map((p) => ({ name: text(p.json.name) ?? p.dir, path: p.dir, what: clip(text(p.json.description) ?? (/^apps\//.test(p.dir) ? "App" : "Package"), 120) }))
      : [],
    stack,
    pages: areasOf(found.pages), pageCount: found.pages.length,
    api: [...areasOf(found.api), ...actionAreas(actions)], apiCount: found.api.length + actions.length,
    ...(guarded ? { openWrites: [...found.api, ...actions].filter((r) => r.guard?.openWrite).slice(0, 60) } : {}),
    routesComplete: !src.truncated && !found.fromCode,
    models: models.slice(0, 200), modelCount: models.length,
    services, jobs, settings, run,
    start: startOf(src, models),
    docs, gaps,
    read: { files: files.size + (src.sql?.files.size ?? 0), of: paths.length, truncated: src.truncated || readInPart },
  };
}
