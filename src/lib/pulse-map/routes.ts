/**
 * The addresses a product answers, from the file names a framework turns into routes and, for the
 * frameworks that declare them in code, from the code. Pure.
 */
import type { MapArea, MapGuard, MapRoute } from "@/types/pulse-map";

const TEST_OR_STORY = /(?:^|\/)(?:__tests__|__mocks__|tests?|e2e|cypress|playwright|examples?|fixtures|storybook|node_modules|dist|build)\/|\.(?:test|spec|stories|d)\.[jt]sx?$/i;
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

export interface FoundRoutes {
  pages: MapRoute[];
  api: MapRoute[];
  /** Routes came from reading code, so a file Pulse did not read may hold more. */
  fromCode: boolean;
}

/** `[id]` → `:id`, `[...all]` → `*`, `(group)` and `@slot` → nothing. */
function segments(dir: string): string {
  const parts = dir.split("/").filter((p) => p && !/^\(.*\)$/.test(p) && !p.startsWith("@") && !/^\(\.{1,3}\)/.test(p))
    .map((p) => p.replace(/^\[{1,2}\.\.\.[^\]]+\]{1,2}$/, "*").replace(/\[{1,2}([^\]=]+)(?:=[^\]]+)?\]{1,2}/g, ":$1"));
  return `/${parts.join("/")}`;
}

function exportedMethods(text: string | undefined): string[] | null {
  if (text === undefined) return null;
  const found = METHODS.filter((m) => new RegExp(`export\\s+(?:async\\s+)?(?:function\\s+${m}\\b|const\\s+${m}\\b)|export\\s*(?:const\\s*)?\\{[^}]*\\b${m}\\b[^}]*\\}`).test(text));
  return found.length ? found : null;
}

/** Which frameworks are here: a `pages` folder is only routes to some of them. */
interface Kit { next: boolean; nuxt: boolean; pagesFolder: boolean; remix: boolean; server: boolean }

function kitOf(paths: readonly string[], files: ReadonlyMap<string, string>): Kit {
  const config = (name: string) => paths.some((p) => new RegExp(`(?:^|/)${name}\\.config\\.[cm]?[jt]s$`).test(p));
  const uses = (dep: string) => [...files].some(([p, t]) => /(?:^|\/)package\.json$/.test(p) && new RegExp(`"${dep}"\\s*:`).test(t));
  const next = config("next") || uses("next");
  const nuxt = config("nuxt") || uses("nuxt");
  const remix = uses("@remix-run/react") || uses("@react-router/dev") || config("react-router") || config("remix");
  const server = ["express", "fastify", "hono", "koa", "elysia", "polka", "restify", "@koa/router"].some(uses);
  return { next, nuxt, remix, server, pagesFolder: next || nuxt || config("astro") || uses("astro") };
}

function fromPath(path: string, files: ReadonlyMap<string, string>, kit: Kit): { kind: "page" | "api"; route: MapRoute } | null {
  const page = (p: string) => ({ kind: "page" as const, route: { path: p, file: path, methods: null } });
  const api = (p: string, methods: string[] | null) => ({ kind: "api" as const, route: { path: p, file: path, methods } });
  let m: RegExpExecArray | null;
  // Next.js app router.
  if (kit.next && (m = /^(?:.*?\/)?app\/(?:(.*)\/)?(page|route)\.(?:[jt]sx?|mdx?)$/.exec(path))) {
    m[1] ??= "";
    if (m[1].split("/").some((s) => s.startsWith("_"))) return null;
    return m[2] === "page" ? page(segments(m[1])) : api(segments(m[1]), exportedMethods(files.get(path)));
  }
  // SvelteKit.
  if ((m = /(?:^|\/)src\/routes\/(.*?)\/?\+(page|server)\.(?:svelte|[jt]s)$/.exec(path))) {
    if (m[2] === "page" && !path.endsWith(".svelte")) return null;
    return m[2] === "page" ? page(segments(m[1])) : api(segments(m[1]), exportedMethods(files.get(path)));
  }
  // Nuxt server routes: server/api/users.get.ts.
  if (kit.nuxt && (m = /(?:^|\/)server\/(api|routes)\/(.+)\.[jt]s$/.exec(path))) {
    const verb = /\.(get|post|put|patch|delete)$/.exec(m[2]);
    const at = segments(m[2].replace(/\.(get|post|put|patch|delete)$/, "").replace(/\/?index$/, ""));
    return api(m[1] === "api" ? `/api${at === "/" ? "" : at}` : at, verb ? [verb[1].toUpperCase()] : null);
  }
  // Pages folders: Next.js, Nuxt, Astro.
  if (kit.pagesFolder && (m = /^(?:(?:.*\/)?(?:src|app|apps\/[^/]+|packages\/[^/]+)\/)?pages\/(.+)\.(?:[jt]sx?|vue|astro|mdx?)$/.exec(path))) {
    const at = m[1].replace(/(?:^|\/)index$/, "");
    if (/(?:^|\/)(?:_app|_document|_error|404|500|_middleware)$/.test(m[1])) return null;
    if (/^api(?:\/|$)/.test(at)) return /\.[jt]s$/.test(path) ? api(segments(at), null) : null;
    return page(segments(at));
  }
  // Remix and React Router's flat files: app/routes/users.$id.tsx.
  if (kit.remix && (m = /(?:^|\/)app\/routes\/(.+)\.[jt]sx?$/.exec(path))) {
    const flat = m[1].replace(/\/(?:route|index)$/, "").split(/[./]/)
      .filter((s) => s && !s.startsWith("_"))
      .map((s) => (s === "$" ? "*" : s.replace(/^\$/, ":").replace(/[_+]+$/, "").replace(/^\[(.*)\]$/, "$1")))
      .filter((s) => s && s !== "index");
    const at = `/${flat.join("/")}`;
    const text = files.get(path);
    if (text !== undefined && !/export\s+default\b/.test(text)) return api(at, null);
    return page(at);
  }
  return null;
}

// Every pattern here runs over code nobody has vetted, so none may nest one repeat inside another.
const CLIENT_ROUTE = /<Route\b[^>]{0,300}?\bpath=\{?["'`]([^"'`]+)["'`]/g;
/** `path: "/x"` in a route table. Whether it is one is decided by what sits beside it (`besideARoute`). */
const ROUTE_OBJECT = /\bpath\s*:\s*["'`](\/?[\w\-/:*.]*)["'`]/g;
const besideARoute = (text: string, at: number) => /\b(?:element|component|Component|lazy|children|loadComponent)\s*[:=(]/.test(text.slice(at, at + 200));
const NODE_ROUTE = /\b(?:app|router|server|api|fastify|routes?|\w+Router|\w+Routes)\.(get|post|put|patch|delete)\(\s*["'`](\/[^"'`\s]*)["'`]/g;
const PY_ROUTE = /@(?:\w+)\.(get|post|put|patch|delete|route)\(\s*["']([^"']*)["'](?:[^)\n]{0,200}?methods\s*=\s*\[([^\]\n]{0,100})\])?/g;
const DJANGO_ROUTE = /\b(?:re_)?path\(\s*r?["']([^"']*)["']\s*,\s*(?!include)/g;
export const LARAVEL_ROUTE = /\bRoute::(get|post|put|patch|delete)\(\s*["']([^"']+)["']/g;

function fromCode(path: string, text: string, kit: Kit): { pages: MapRoute[]; api: MapRoute[] } {
  const pages: MapRoute[] = [];
  const api: MapRoute[] = [];
  const slash = (p: string) => (p.startsWith("/") ? p : `/${p}`);
  if (/\.[jt]sx?$/.test(path)) {
    if (/react-router|@solidjs\/router|vue-router|wouter|@angular\/router|<Route\b/.test(text)) {
      for (const m of text.matchAll(CLIENT_ROUTE)) pages.push({ path: slash(m[1]), file: path, methods: null });
      for (const m of text.matchAll(ROUTE_OBJECT)) if (besideARoute(text, m.index)) pages.push({ path: slash(m[1]), file: path, methods: null });
    }
    if (kit.server) {
      for (const m of text.matchAll(NODE_ROUTE)) if (!m[2].includes("${")) api.push({ path: m[2], file: path, methods: [m[1].toUpperCase()] });
    }
  } else if (path.endsWith(".py")) {
    if (/\b(?:fastapi|flask|APIRouter|Blueprint|quart|litestar)\b/i.test(text)) {
      for (const m of text.matchAll(PY_ROUTE)) {
        const verbs = m[1] === "route" ? (m[3] ? [...m[3].matchAll(/["'](\w+)["']/g)].map((v) => v[1].toUpperCase()) : ["GET"]) : [m[1].toUpperCase()];
        api.push({ path: slash(m[2]), file: path, methods: verbs });
      }
    }
    if (/(?:^|\/)urls\.py$/.test(path)) for (const m of text.matchAll(DJANGO_ROUTE)) api.push({ path: slash(m[1]), file: path, methods: null });
  } else if (/(?:^|\/)routes\/[^/]+\.php$/.test(path)) {
    for (const m of text.matchAll(LARAVEL_ROUTE)) (path.endsWith("api.php") ? api : pages).push({ path: slash(m[2]), file: path, methods: [m[1].toUpperCase()] });
  }
  return { pages, api };
}

/** One row per address, with every method it answers. */
function merged(routes: MapRoute[]): MapRoute[] {
  const by = new Map<string, MapRoute>();
  for (const r of routes) {
    const had = by.get(r.path);
    if (!had) by.set(r.path, { ...r });
    else if (r.methods) had.methods = [...new Set([...(had.methods ?? []), ...r.methods])].sort((a, b) => METHODS.indexOf(a as "GET") - METHODS.indexOf(b as "GET"));
  }
  return [...by.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export function findRoutes(paths: readonly string[], files: ReadonlyMap<string, string>): FoundRoutes {
  const kit = kitOf(paths, files);
  const pages: MapRoute[] = [];
  const api: MapRoute[] = [];
  for (const p of paths) {
    if (TEST_OR_STORY.test(p)) continue;
    const r = fromPath(p, files, kit);
    if (r) (r.kind === "page" ? pages : api).push(r.route);
  }
  // A framework that routes by file name is complete already: route-like strings in its code are links.
  const byName = pages.length > 0;
  let inCode = false;
  for (const [p, text] of files) {
    if (TEST_OR_STORY.test(p)) continue;
    const r = fromCode(p, text, kit);
    const found = byName ? [] : r.pages;
    if (found.length || r.api.length) inCode = true;
    pages.push(...found);
    api.push(...r.api);
  }
  return { pages: merged(pages), api: merged(api), fromCode: inCode };
}

const PER_AREA = 25;

/** Grouped by the first part of the address that says something, biggest area first. */
export function areasOf(routes: MapRoute[]): MapArea[] {
  const plain = (r: MapRoute) => r.path.split("/").filter((s) => s && s !== "api" && !/^v\d+$/.test(s) && !/^[:*{]/.test(s));
  // Everything under /app is one area until you look inside it, so a dominant first part is stepped past.
  const firsts = routes.map((r) => plain(r)[0]).filter(Boolean);
  const top = [...new Set(firsts)].map((f) => [f, firsts.filter((x) => x === f).length] as const).sort((a, b) => b[1] - a[1])[0];
  const wrap = top && routes.length > 12 && top[1] > routes.length * 0.35 ? top[0] : null;
  const by = new Map<string, MapRoute[]>();
  for (const r of routes) {
    const parts = plain(r);
    const name = (wrap && parts[0] === wrap ? parts[1] ?? wrap : parts[0]) ?? "home";
    by.set(name, [...(by.get(name) ?? []), r]);
  }
  return biggestFirst(by);
}

const biggestFirst = (by: Map<string, MapRoute[]>) => [...by].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([name, list]) => shown(name, list));

/** The same for screens, which have a name and no address, so something else has to say what belongs together. */
export function namedAreas(routes: MapRoute[], area: (r: MapRoute) => string): MapArea[] {
  const by = new Map<string, MapRoute[]>();
  for (const r of routes) { const name = area(r); by.set(name, [...(by.get(name) ?? []), r]); }
  return biggestFirst(by);
}

/** The ones that change data with no check seen come first, so a long area never hides them. */
const shown = (name: string, list: MapRoute[]): MapArea => {
  const order = [...list].sort((a, b) => Number(Boolean(b.guard?.openWrite)) - Number(Boolean(a.guard?.openWrite)));
  return { name, routes: order.slice(0, PER_AREA), more: Math.max(0, list.length - PER_AREA) };
};

/** What can be called without an address of its own: server actions, procedures and edge functions. */
export function actionAreas(extra: MapRoute[]): MapArea[] {
  const kind = (r: MapRoute) => (r.path.startsWith("/functions/") ? "edge functions" : r.methods?.[0] === "ACTION" ? "server actions" : "procedures");
  return ["server actions", "procedures", "edge functions"].flatMap((name) => { const list = extra.filter((r) => kind(r) === name); return list.length ? [shown(name, list)] : []; });
}

const SAYS: Record<MapGuard["kind"], string> = {
  signin: "Asks who is signed in", middleware: "Covered before it is reached", signature: "Checks the sender's signature", job: "Checks the scheduled-job secret",
  key: "Needs a key or a private link", public: "Meant for anyone", unclear: "Could not tell", none: "No check seen",
};
/** "No check seen (POST only)", "Asks who is signed in (requireUser)". */
export function guardWords(g: MapGuard): string {
  const extra = [g.by, g.only?.length ? `${g.only.join(", ")} only` : null].filter(Boolean).join("; ");
  return `${SAYS[g.kind]}${extra ? ` (${extra})` : ""}`;
}
