/**
 * The product map: what a repository is made of, in the order a new developer needs it. Pure, and
 * bounded, so it can be stored on a scan. See src/types/pulse-map.ts for what each part means.
 */
import { squashAll } from "./squash";
import { personalKinds } from "./personal";
import type { MapGap, MapJob, MapModel, MapRoute, MapService, MapSetting, ProductMap } from "@/types/pulse-map";
import { APP_SERVICE_RULES, IMAGE_RULES, SERVICE_RULES, STACK_RULES } from "./services";
import { actionAreas, areasOf, findRoutes, namedAreas } from "./routes";
import { readPlatforms, type Platforms } from "./platforms";
import { dirOf, screenAreas, sh, uniq } from "./platforms/common";
import { laravelAddresses } from "./platforms/php";
import { unmappedOf } from "./unmapped";

export interface MapSource {
  owner: string;
  repo: string;
  paths: readonly string[];
  files: ReadonlyMap<string, string>;
  /** A Supabase project's SQL, which is read separately. */
  sql?: { files: ReadonlyMap<string, string> };
  /** What phone apps and other platforms are written in, kept apart from `files` because checks read those. */
  more?: ReadonlyMap<string, string>;
  truncated: boolean;
  /** Works out what stands in front of each address. Given only with a full copy of the code. */
  protect?: (api: MapRoute[]) => { api: MapRoute[]; extra: MapRoute[] };
}

const VENDORED = /(?:^|\/)(?:node_modules|vendor|Pods|Carthage|\.build|dist|build|out|third_party)\//;
const NOT_THE_PRODUCT = /(?:^|\/)(?:__tests__|__mocks__|tests?|e2e|examples?|fixtures|templates?|demo|docs)\//i;
const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|rb|php|go|java|kt|cs|swift|dart|rs)$/i;

type Command = { command: string; what: string };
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
  // `npm:other-package@8.4.4` puts another package under this name, so the number is not this one's.
  const own = (name: string, v: string) => (v.startsWith("npm:") && v.slice(4).replace(/(.)@.*$/, "$1") !== name ? null : plain(v));
  for (const p of pkgs) for (const [n, v] of Object.entries({ ...record(p.json.dependencies), ...record(p.json.devDependencies) })) add(n, own(n, String(v)), p.path);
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
    // A title with a line of equals signs under it is still a title.
    const line = block.trim().replace(/^[^\n]{1,200}\n={3,200}[ \t]{0,9}(?:\n|$)/, "").trim().replace(/\s*\n\s*/g, " ");
    if (!line || /^(?:#|=|-|\*\s|\d+\.|>|\||\[!\[|!\[|:)/.test(line)) continue;
    const said = line.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").trim();
    // An invitation to read something else says nothing about the product.
    if (/^Learn (?:how|more)\b/.test(said)) continue;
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

/** A value the code uses when nobody gives one, straight after the name. An empty one is no use to anybody. */
const FALLBACK: Record<string, RegExp> = {
  php: /^["']\s{0,40}(?:,\s{0,40}(?!null\b|["']{2}|env\(\s{0,9}["']\w{1,80}["']\s{0,9}\))\S|\)\s{0,9}(?:\?\?|\?:|===\s{0,4}null\s{0,4}\?)\s{0,9}(?!null\s{0,4}[,;)]|["']{2})\S)/i,
  rb: /^["']\s{0,40}(?:,\s{0,40}(?!nil\b|["']{2})\S|\)\s{0,4}\{|[\])]\s{0,4}\|\|\s{0,9}(?!["']{2}|raise\b)\S)/,
  py: /^["']\s{0,40}(?:,\s{0,40}(?!None\b|["']{2})\S|[\])]\s{0,4}or\s{1,9}(?!None\b|["']{2})\S)/,
  js: /^\s{0,9}(?:=(?!=)|\|\||\?\?)\s{0,9}(?!["'`]{2})\S/,
};
/** Which files a setting can have its own value in. Websites in JavaScript and Django list every one they read, as before. */
interface Reads { fallbacks: Set<string>; tools: boolean }

function settingsOf(files: ReadonlyMap<string, string>, how: Reads): { settings: MapSetting[]; hasExample: boolean } {
  const given = new Set<string>();
  const needed = new Set<string>();
  const assigned = new Set<string>();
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
    // A folder like `.tooling/` holds somebody's helper, not the product.
    if (!how.tools && /(?:^|\/)\.[\w-]{1,60}\//.test(path)) continue;
    const kind = /\.(php|rb|py)$/.exec(path)?.[1] ?? (/\.[cm]?[jt]s$/.test(path) ? "js" : "");
    const fallback = how.fallbacks.has(kind) ? FALLBACK[kind] : undefined;
    for (const re of ENV_READS) for (const m of body.matchAll(re)) {
      // The pattern may take the closing quote or stop before it.
      const end = m.index + m[0].length;
      // The code sets one itself when nobody has.
      const after = body.slice(end, end + 20);
      if (kind === "js" && fallback && /^\s{0,9}=(?!=)/.test(after)) assigned.add(m[1]);
      if (fallback) (fallback.test(body.slice(/["']/.test(body[end - 1]) ? end - 1 : end, end + 160)) ? given : needed).add(m[1]);
      if (!GIVEN.test(m[1])) readBy.set(m[1], (readBy.get(m[1]) ?? new Set()).add(path));
    }
  }
  const names = new Set([...[...readBy.keys()].filter((n) => listed.has(n) || (needed.has(n) && !assigned.has(n)) || !given.has(n)), ...[...listed].filter((n) => !GIVEN.test(n) && n.includes("_"))]);
  return {
    hasExample,
    settings: [...names].sort().slice(0, 300).map((name) => ({
      name, documented: listed.has(name),
      inBrowser: /^(?:NEXT_PUBLIC|VITE|REACT_APP|PUBLIC|EXPO_PUBLIC|NUXT_PUBLIC|GATSBY)_/.test(name),
      files: [...(readBy.get(name) ?? [])].slice(0, 3),
    })),
  };
}

/** An app's settings beside the ones read from the environment, with a name the README explains counted as written down. */
function withAppSettings(own: MapSetting[], apps: MapSetting[], readme: string): MapSetting[] {
  if (apps.length === 0) return own;
  const by = new Map(own.map((s) => [s.name, s]));
  for (const s of apps) {
    const had = by.get(s.name);
    const documented = s.documented || Boolean(had?.documented) || (s.name.length > 3 && readme.includes(s.name));
    by.set(s.name, had ? { ...had, documented, files: uniq([...had.files, ...s.files]).slice(0, 3), ...(had.files.length ? {} : { how: s.how }) } : { ...s, documented });
  }
  return [...by.values()].sort((a, b) => (a.name < b.name ? -1 : 1)).slice(0, 300);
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

/** The project's own package manager. */
const managerOf = (src: MapSource, root: Manifest | undefined): string => {
  const has = (re: RegExp) => src.paths.some((p) => re.test(p));
  return /^(\w+)@/.exec(text(root?.json.packageManager) ?? "")?.[1]
    ?? (has(/^pnpm-lock\.yaml$/) ? "pnpm" : has(/^yarn\.lock$/) ? "yarn" : has(/^bun\.lockb?$/) ? "bun" : "npm");
};
/** `pnpm dev`, `cd web && npm run dev`. */
const scriptCall = (manager: string, dir: string, n: string) => `${dir ? `cd ${sh(dir)} && ` : ""}${manager === "npm" ? (n === "test" || n === "start" ? "npm" : "npm run") : manager === "bun" ? "bun run" : manager} ${n}`;

function runOf(src: MapSource, pkgs: Manifest[], deps: Map<string, unknown>, images: string[], platforms: Platforms): ProductMap["run"] {
  const has = (re: RegExp) => src.paths.some((p) => re.test(p));
  const root = pkgs.find((p) => p.dir === "") ?? pkgs[0];
  const others = platforms.found;
  const needs: string[] = [];
  // In the order they have to be done: libraries, then settings and data, then the thing itself.
  const install: Command[] = [];
  const setup: Command[] = [];
  const start: Command[] = [];
  const other: Command[] = [];
  const example = src.paths.find((p) => ENV_EXAMPLE.test(p) && !p.includes("/")) ?? src.paths.find((p) => ENV_EXAMPLE.test(p));
  const composes = src.paths.filter((p) => /(?:^|\/)(?:docker-)?compose(?:\.\w+)?\.ya?ml$/.test(p) && !NOT_THE_PRODUCT.test(p));
  const first = platforms.assets ? ["compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"].find((p) => composes.includes(p)) : undefined;
  // Laravel's own default is a file in the project, so there is no database to start.
  const inAFile = platforms.assets && /^DB_CONNECTION=["']?sqlite\b/m.test(src.files.get(example ?? "") ?? "");
  const compose = inAFile ? undefined : first ?? composes.find((p) => !p.includes("/")) ?? composes.find((p) => /dev|local/i.test(p));
  const sail = others.some((f) => f.setup.some((c) => c.command.endsWith("sail up -d")));
  if (platforms.assets) { needs.push(...others.flatMap((f) => f.needs)); install.push(...others.flatMap((f) => f.install)); }
  if (root || others.length > 0) {
    if (example) setup.push({ command: `cp ${sh(example)} ${sh(example.replace(/\.(?:example|sample|template|dist)$/i, ""))}`, what: "Makes your settings file. Ask for the values" });
    if (compose && images.length && !sail) setup.push({ command: `docker compose -f ${sh(compose)} up -d`, what: `Starts ${images.join(", ")}` });
  }
  if (platforms.assets) { setup.push(...others.flatMap((f) => f.setup)); start.push(...others.flatMap((f) => f.run)); }
  if (root) {
    const engine = text(record(root.json.engines).node) ?? text(src.files.get(".nvmrc"));
    const manager = managerOf(src, root);
    // Bun does Node's job too, and a PHP or Ruby site asks nothing else of it.
    const bunOnly = platforms.assets && manager === "bun" && !engine;
    if (!bunOnly) needs.push(engine ? `Node.js ${engine.replace(/^v/, "")}` : NODE_UNSAID);
    if (manager !== "npm") needs.push(bunOnly ? `Bun ${/^bun@([\d.]{1,20})/.exec(text(root.json.packageManager) ?? "")?.[1] ?? ""}`.trim() : manager);
    install.push({ command: `${root.dir ? `cd ${sh(root.dir)} && ` : ""}${manager} install`, what: "Installs the libraries" });
    const scripts = record(root.json.scripts);
    const call = (n: string) => scriptCall(manager, root.dir, n);
    const bundler = platforms.bundled.includes(root.dir);
    const known = Object.keys(scripts).flatMap((n) => { const w = SCRIPT_WORDS.find(([re]) => re.test(n)); return w && !(bundler && n === "start") ? [{ n, what: bundler && /on your machine/.test(w[1]) ? "Starts the bundler" : w[1] }] : []; });
    const db = known.find((k) => /database's shape/.test(k.what));
    if (db) setup.push({ command: call(db.n), what: db.what });
    const run = known.find((k) => /on your machine/.test(k.what)) ?? known.find((k) => k.n === "start");
    if (run && platforms.assets) (platforms.runsAssets ? other : start).push({ command: call(run.n), what: "Rebuilds the styles and scripts as you change them. Leave it running" });
    else if (run) start.push({ command: call(run.n), what: run.what });
    for (const k of known) if (k !== db && k !== run) other.push({ command: call(k.n), what: k.what });
  } else if (!platforms.python && has(/(?:^|\/)(?:pyproject\.toml|requirements\.txt)$/)) {
    needs.push("Python");
    const req = src.paths.find((p) => /(?:^|\/)requirements\.txt$/.test(p));
    install.push(req ? { command: `pip install -r ${sh(req)}`, what: "Installs the libraries" } : { command: has(/^uv\.lock$/) ? "uv sync" : has(/^poetry\.lock$/) ? "poetry install" : "pip install -e .", what: "Installs the libraries" });
    if (has(/^manage\.py$/)) { setup.push({ command: "python manage.py migrate", what: "Updates the database's shape" }); start.push({ command: "python manage.py runserver", what: "Runs it on your machine" }); }
  }
  if (!platforms.assets) for (const f of others) { needs.push(...f.needs); install.push(...f.install); setup.push(...f.setup); start.push(...f.run); }
  if ((images.length || compose) && !inAFile) needs.push("Docker");
  if (deps.has("@prisma/client") && !images.includes("PostgreSQL") && !images.includes("MySQL")) needs.push("A database to connect to");
  // The tests of each platform come before the scripts beside them, so the cap never drops them.
  const rest = uniq([...others.flatMap((f) => f.other), ...other], (c) => c.command);
  const files = uniq(others.flatMap((f) => f.missing), (m) => m.path.split("/").pop()!);
  return { needs: uniq(needs), steps: uniq([...install, ...setup, ...start], (c) => c.command), other: rest.slice(0, 10), ...(files.length ? { files: files.slice(0, 12) } : {}) };
}

const NODE_UNSAID = "Node.js (the project does not say which version)";
/** Commands that say a README covers running it, whatever it is written in. Each one is named with what follows it, so prose does not count. */
const RUNS = /```|\b(?:npm|pnpm|yarn|bun|pip|poetry|uv|docker|bundle|composer|make|go run|cargo)\s+\w+/;
const RUNS_TOO = /\b(?:pod {1,3}install|npx [\w@]|flutter (?:pub|run|build|create|test)|fvm (?:install|use|flutter)|xcodegen generate|tuist (?:install|generate)|xcodebuild\b|swift (?:run|build|test)\b|php artisan|sail up|(?:rails|rackup) (?:s|server|db:\w{2,20})\b|uvicorn \w|fastapi (?:dev|run)|flask (?:run|--app)|python3? (?:-m |[\w/]{1,80}\.py)|mvn \w|spring-boot:run|bootRun|wp (?:theme|plugin|server|core)|dotnet (?:run|build|restore)|mix (?:deps|phx|ecto)|bin\/(?:dev|setup|rails))|\.\/(?:gradlew|mvnw)\b|\.xc(?:workspace|odeproj)\b|\b(?:in|with|using) (?:Xcode|Android Studio)\b|\bwp-content\/(?:themes|plugins)\b/i;

/** Looked for only in the kinds of project whose steps are most likely to be written in a page of their own. */
const SETUP_WORDS: [RegExp, string][] = [[/^(?:docs\/)?(?:DEVELOPER[_-]?SETUP|DEVELOPMENT|SETUP|GETTING[_-]?STARTED|INSTALL(?:ATION)?)\.\w+$/i, "How to set it up"]];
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

  const manager = managerOf(src, pkgs.find((p) => p.dir === "") ?? pkgs[0]);
  const all = src.more?.size ? new Map([...files, ...squashAll(src.more)]) : files;
  const platforms = readPlatforms({ paths, files: all }, pkgs, (dir, n) => scriptCall(manager, dir, n));
  // Added after the guards were worked out: nothing reads those for them.
  const known = new Set(found.api.map((r) => r.path));
  // Laravel keeps its forms' addresses beside its pages, and one that only takes a form is not a page.
  if (deps.has("laravel/framework")) {
    const isForm = (r: MapRoute) => r.file.endsWith(".php") && Boolean(r.methods?.length) && !r.methods!.includes("GET");
    found.api.push(...found.pages.filter(isForm));
    found.pages = found.pages.filter((r) => !isForm(r));
    const { whole, more } = laravelAddresses(files);
    const written = (list: MapRoute[]) => list.flatMap((r) => (r.file.endsWith(".php") ? whole(r).map((path) => ({ ...r, path })) : [r]));
    found.pages = written(found.pages);
    found.api = written(found.api);
    for (const r of more) {
      const list = r.file.endsWith("/api.php") || isForm(r) ? found.api : found.pages;
      // Beside a guard that was read for the other methods, this one gets a line of its own.
      const had = list.find((x) => x.path === r.path && x.methods && r.methods && !x.guard);
      if (had) had.methods = uniq([...r.methods!, ...had.methods!]);
      else list.push(r);
    }
    found.pages.sort((a, b) => a.path.localeCompare(b.path));
    found.api.sort((a, b) => a.path.localeCompare(b.path));
  }
  found.api.push(...platforms.found.flatMap((f) => f.api).filter((r) => !known.has(r.path)));

  const services: MapService[] = [];
  const stack: ProductMap["stack"] = [];
  for (const [name, dep] of deps) {
    const s = SERVICE_RULES.find(([re]) => re.test(name));
    if (s && !services.some((x) => x.name === s[1])) services.push({ name: s[1], what: s[2], because: `${name} in ${dep.from}` });
    const t = STACK_RULES.find(([re]) => re.test(name));
    const label = t ? t[1] || name.replace(/^@(\w+)\/test$/, "$1").replace(/^\w+\//, "") : "";
    if (t && !stack.some((x) => x.name === label)) stack.push({ name: label, version: dep.version, what: t[2] });
  }
  for (const f of platforms.found) {
    for (const s of f.stack) if (!stack.some((x) => x.name === s.name)) stack.push(s);
    for (const l of f.libraries) { const s = APP_SERVICE_RULES.find(([re]) => re.test(l.name)); if (s && !services.some((x) => x.name === s[1])) services.push({ name: s[1], what: s[2], because: `${l.name} in ${l.from}` }); }
    for (const s of f.services) if (!services.some((x) => x.name === s.name)) services.push(s);
  }
  const order = ["Mobile platform", "Desktop platform", "Headset platform", ...STACK_RULES.map((r) => r[2]), ...stack.map((s) => s.what)];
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
  const had = new Set(models.map((m) => m.name));
  for (const m of platforms.found.flatMap((f) => f.models)) if (!had.has(m.name)) { had.add(m.name); models.push(m); }
  if (models.length === 0) models.push(...sqlModels(src.sql?.files ?? new Map([...files].filter(([p]) => p.endsWith(".sql")))));
  // The most connected first: they are what the product is about.
  const degree = new Map<string, number>();
  for (const m of models) for (const l of m.links) { degree.set(l, (degree.get(l) ?? 0) + 1); }
  models.sort((a, b) => (degree.get(b.name) ?? 0) - (degree.get(a.name) ?? 0) || b.fields - a.fields || a.name.localeCompare(b.name));

  const php = platforms.found.some((f) => f.stack.some((s) => s.name === "PHP")) || deps.has("laravel/framework");
  const { settings: own, hasExample } = settingsOf(files, {
    tools: platforms.found.length === 0,
    fallbacks: new Set([...(php ? ["php"] : []), ...(platforms.assets ? ["js", "rb"] : []), ...(platforms.python ? ["py"] : [])]),
  });
  const settings = withAppSettings(own, platforms.found.flatMap((f) => f.settings), readme ?? "");
  const run = runOf(src, pkgs, deps, images, platforms);
  const docs = [...DOC_WORDS, ...(platforms.found.length ? SETUP_WORDS : [])].flatMap(([re, what]) => { const p = paths.find((x) => re.test(x)); return p ? [{ path: p, what }] : []; });
  const jobs = [...jobsOf(files), ...platforms.found.flatMap((f) => f.jobs).map((j) => ({ ...j, when: cronInWords(j.when) }))].slice(0, 60);

  // A scan that could not take a full copy reads a sample through GitHub's API. The routes still
  // come from the whole list of files, but data, services and settings only from what was read.
  const source = paths.filter((p) => SOURCE.test(p) && !VENDORED.test(p));
  const readInPart = source.filter((p) => all.has(p)).length < source.length * 0.9;
  const gaps: MapGap[] = [];
  // A phone app is not given its settings in a .env file, so the two are counted apart.
  const env = settings.filter((s) => !s.how || s.how === ".env");
  const missing = env.filter((s) => !s.documented);
  const unsaid = settings.filter((s) => s.how && s.how !== ".env" && !s.documented);
  const featureOf = screenAreas(platforms.screens);
  const pages = [...areasOf([...found.pages, ...platforms.addressed]), ...namedAreas(platforms.screens, (r) => (r.note ? "All templates" : featureOf(r)))];
  const pageCount = found.pages.length + platforms.addressed.length + platforms.screens.length;
  const unmapped = unmappedOf(paths, all.keys(), pageCount + found.api.length + actions.length + models.length + stack.length > 0);
  if (!readme && !paths.some((p) => /^README/i.test(p))) gaps.push({ title: "There is no README", fix: "Add one that says what the product does, how to run it, and who looks after it." });
  // Of a kind of project Pulse does not know, it can't say what running it would look like.
  else if (readme && !unmapped && !RUNS.test(readme) && !RUNS_TOO.test(readme)) gaps.push({ title: "The README does not say how to run it", fix: "Add the commands to install and start it, in order." });
  if (env.length > 0 && !hasExample) gaps.push({ title: "There is no example settings file", fix: `Add a .env.example listing the ${env.length === 1 ? "setting" : `${env.length} settings`} it uses, without ${env.length === 1 ? "its value" : "their values"}.` });
  else if (missing.length > 0) gaps.push({ title: `${missing.length} ${missing.length === 1 ? "setting is" : "settings are"} not in the example file`, fix: `Add ${missing.slice(0, 4).map((s) => s.name).join(", ")}${missing.length > 4 ? ` and ${missing.length - 4} more` : ""}, with a note on where each value comes from.` });
  if (unsaid.length > 0) gaps.push({ title: `${unsaid.length} ${unsaid.length === 1 ? "setting is" : "settings are"} not written down`, fix: `Add ${unsaid.slice(0, 4).map((s) => s.name).join(", ")}${unsaid.length > 4 ? ` and ${unsaid.length - 4} more` : ""} to the README, with where ${unsaid.length === 1 ? "its" : "each"} value comes from.` });
  if (run.needs.includes(NODE_UNSAID)) gaps.push({ title: "It does not say which Node.js version it needs", fix: 'Add "engines" to package.json, or a .nvmrc file.' });
  const tested = platforms.found.some((f) => f.tests) || pkgs.some((p) => Object.keys(record(p.json.scripts)).some((n) => /test|e2e/i.test(n)));
  const runnable = platforms.found.some((f) => f.run.length > 0);
  if (!tested && runnable) gaps.push({ title: "There are no tests", fix: "Start with the parts that would hurt most if they broke, so a change can be checked before it is released." });
  else if (!tested && pkgs.length) gaps.push({ title: "There is no command to run tests", fix: "Add a test script, so a change can be checked before it is released." });

  const isApp = (p: Manifest) => p.dir !== "";
  const apps = pkgs.filter(isApp).map((p) => ({ name: text(p.json.name) ?? p.dir, path: p.dir, what: clip(text(p.json.description) ?? (/^apps\//.test(p.dir) ? "App" : "Package"), 120) }));
  for (const a of platforms.found.flatMap((f) => f.apps)) if (!apps.some((x) => x.path === a.path)) apps.push(a);
  const appAbout = platforms.found.map((f) => f.about).find(Boolean) ?? null;
  // WordPress's readme.txt is a form for its directory, so what the theme or plugin says of itself comes first.
  const said = readme ? firstParagraph(readme) : null;
  const permissions = uniq(platforms.found.flatMap((f) => f.permissions), (p) => p.name);
  const unread = uniq(platforms.found.map((f) => f.unread).filter((u): u is string => Boolean(u)));
  return {
    version: 1,
    repo: `${src.owner}/${src.repo}`,
    about: (/\.txt$/i.test(readmePath ?? "") && appAbout ? appAbout : said) ?? appAbout ?? text(pkgs.find((p) => p.dir === "")?.json.description) ?? null,
    apps: apps.slice(0, 30),
    stack,
    pages, pageCount,
    ...(platforms.screens.length + platforms.addressed.length > 0 ? { pageWord: found.pages.length ? "Pages and screens" as const : stack.some((s) => s.name.startsWith("WordPress")) && !platforms.addressed.length ? "Templates" as const : "Screens" as const } : {}),
    api: [...areasOf(found.api), ...actionAreas(actions)], apiCount: found.api.length + actions.length,
    ...(guarded ? { openWrites: [...found.api, ...actions].filter((r) => r.guard?.openWrite).slice(0, 60) } : {}),
    routesComplete: !src.truncated && !found.fromCode,
    models: models.slice(0, 200), modelCount: models.length,
    services, jobs, settings, run,
    ...(permissions.length ? { permissions } : {}),
    start: uniq([...platforms.found.flatMap((f) => f.start), ...startOf(src, models).filter((s) => !(platforms.bundled.includes(dirOf(s.path)) && s.why === "Where the server starts"))], (s) => s.path).slice(0, 7),
    docs, gaps,
    read: { files: all.size + (src.sql?.files.size ?? 0), of: paths.length, truncated: src.truncated || readInPart },
    ...(unmapped ? { unmapped } : {}),
    ...(unread.length ? { unread: unread.join(", or ") } : {}),
  };
}
