/** An Android app: the versions it is built for, its screens and how to install it, from Gradle, the manifest and the code. */
import { personalKinds } from "../personal";
import type { MapModel, MapRoute } from "@/types/pulse-map";
import { at, baseOf, blocks, byStem, dirOf, inside, join, nearest, NO_SCREENS, nothing, ownCode, permission, Settings, under, uniq, withoutXmlComments, type PlatformFound, type PlatformInput } from "./common";

const GRADLE = /(?:^|\/)[\w.-]{1,80}\.gradle(?:\.kts)?$/;
const DEPENDENCY = /^[ \t]{0,40}(?:\w{0,40}[iI]mplementation|api|compileOnly|ksp|kapt|annotationProcessor)\b[^\n"']{0,80}["']([\w.-]{1,120}:[\w.-]{1,120})(?::([\w.$-]{1,60}))?/gm;
const PLUGIN = /\b(?:id|plugin)\b[ (:]{0,6}["']([\w.-]{3,120})["']\)?(?: {1,4}version {0,4}\(?["']([\w.-]{1,40})["'])?/g;

/** Where a project keeps build rules its modules share, written in Kotlin and not in a Gradle file. */
const SHARED_RULES = /(?:^|\/)(?:build-?logic|buildSrc|build-?plugins?|gradle-?plugins?|conventions?(?:-plugins?)?)\//i;

export interface Gradle {
  files: [string, string][];
  /** The shared build rules, with the ones about the app first. */
  shared: [string, string][];
  /** Short plugin names from the version list, to the full ones. */
  plugins: Map<string, string>;
  /** Every library and plugin, by its full name. */
  libraries: Map<string, { version: string | null; from: string }>;
  /** The version numbers kept in one place, `libs.versions.toml`. */
  versions: Map<string, string>;
}

const CATALOGUE = /(?:^|\/)[\w-]{0,40}libs\.versions\.toml$|(?:^|\/)gradle\/[\w-]{1,40}\.versions\.toml$/;
/** `apply(plugin = "x")` and `pluginManager.apply("x")` in Kotlin. */
const APPLIED = /\bapply\(\s{0,20}(?:plugin {0,4}= {0,4})?"([\w.-]{3,120})"/g;
/** The version list writes `firebase-bom`, and a build file asks for `libs.firebase.bom`. */
const short = (name: string) => name.replace(/[-_]/g, ".");
/** Every short name something asks for, without the `libs.` in front. */
function shortNames(files: [string, string][]): Set<string> {
  const out = new Set<string>();
  for (const [, t] of files) {
    for (const m of t.matchAll(/\blibs\.([\w.]{1,160})/g)) out.add(m[1].replace(/(?:\.(?:asProvider|get))$/, ""));
    for (const m of t.matchAll(/\bfind(Library|Bundle|Plugin)\(\s{0,20}"([\w.-]{1,120})"/g)) out.add(`${m[1] === "Bundle" ? "bundles." : m[1] === "Plugin" ? "plugins." : ""}${short(m[2])}`);
  }
  return out;
}

/** Shared with Spring, which is built with the same tool. */
export function readGradle(input: PlatformInput): Gradle {
  const files = [...input.files].filter(([p]) => GRADLE.test(p) && ownCode(p));
  const libraries: Gradle["libraries"] = new Map();
  const versions = new Map<string, string>();
  const plugins = new Map<string, string>();
  const about = (p: string) => Number(/app/i.test(baseOf(p)));
  const shared = [...input.files].filter(([p, t]) => p.endsWith(".kt") && SHARED_RULES.test(p) && ownCode(p) && /\b(?:gradle|Project)\b/.test(t)).sort((a, b) => about(b[0]) - about(a[0]));
  const asked = shortNames([...files, ...shared]);
  const add = (name: string, version: string | null, from: string) => { if (!libraries.has(name)) libraries.set(name, { version: version && /^\d/.test(version) ? version : null, from }); };
  for (const [path, text] of files) {
    for (const m of text.matchAll(DEPENDENCY)) add(m[1], m[2] ?? null, path);
    for (const m of text.matchAll(PLUGIN)) add(m[1], m[2] ?? null, path);
  }
  for (const [path, text] of input.files) if (CATALOGUE.test(path)) for (const m of text.matchAll(/^([\w.-]{1,120}) {0,20}= {0,20}\[([^\]]{1,4000})\]/gm)) if (asked.has(`bundles.${short(m[1])}`)) for (const n of m[2].matchAll(/"([\w.-]{1,120})"/g)) asked.add(short(n[1]));
  for (const [path, text] of input.files) {
    if (!CATALOGUE.test(path)) continue;
    let section = "";
    for (const raw of text.split("\n").slice(0, 3_000)) {
      const line = raw.slice(0, 400);
      const head = /^\[(\w{1,30})\]/.exec(line);
      if (head) { section = head[1]; continue; }
      const entry = /^([\w.-]{1,120}) {0,20}= {0,20}(.{1,380})/.exec(line);
      if (!entry) continue;
      if (section === "versions") { const v = /"([\w.+-]{1,40})"/.exec(entry[2])?.[1]; if (v) versions.set(entry[1], v); continue; }
      const name = section === "plugins" ? /\bid {0,4}= {0,4}"([\w.-]{1,120})"/.exec(entry[2])?.[1]
        : /\bmodule {0,4}= {0,4}"([\w.-]{1,120}:[\w.-]{1,120})"/.exec(entry[2])?.[1] ?? [/\bgroup {0,4}= {0,4}"([\w.-]{1,120})"/.exec(entry[2])?.[1], /\bname {0,4}= {0,4}"([\w.-]{1,120})"/.exec(entry[2])?.[1]].filter(Boolean).join(":");
      if (!name || (section !== "plugins" && !name.includes(":"))) continue;
      // Listed is not used: something has to ask for it by its short name.
      if (section === "plugins") plugins.set(short(entry[1]), name);
      if (!asked.has(`${section === "plugins" ? "plugins." : ""}${short(entry[1])}`)) continue;
      const v = /version\.ref {0,4}= {0,4}"([\w.-]{1,80})"/.exec(entry[2])?.[1];
      add(name, (v ? versions.get(v) : /\bversion {0,4}= {0,4}"([\w.-]{1,40})"/.exec(entry[2])?.[1]) ?? null, path);
    }
  }
  // A plugin the shared rules turn on is used, though no module names it.
  for (const [path, text] of shared) for (const m of text.matchAll(APPLIED)) add(m[1], null, path);
  return { files, shared, plugins, libraries, versions };
}

/** `minSdk = 24`, `minSdkVersion 24`, or a name kept in the shared rules, the root file or the version list. */
function sdk(name: "minSdk" | "compileSdk", app: string, gradle: Gradle): string | null {
  const read = (text: string): string | null => {
    const number = new RegExp(`\\b${name}(?:Version)?\\b[ =(]{1,6}(?:\\{\\s{0,40}version = release\\()?(\\d{2})\\b`).exec(text)?.[1];
    if (number) return number;
    const listed = new RegExp(`\\b${name}(?:Version)?\\b[ =(]{1,6}libs\\.(?:versions\\.([\\w.]{1,80}?)\\.get|findVersion\\("([\\w.-]{1,80})"\\))`).exec(text);
    const v = listed ? [...gradle.versions].find(([k]) => short(k) === short(listed[1] ?? listed[2]))?.[1] : undefined;
    return v && /^\d{2}$/.test(v) ? v : null;
  };
  const own = read(app);
  // Said here in a way that can't be read, so another module's number would be a guess.
  if (own || (new RegExp(`\\b${name}`).test(app) && !new RegExp(`\\b${name}(?:Version)?\\b[ =(]{1,6}(?:rootProject|project)\\.`).test(app))) return own;
  for (const [, t] of [...gradle.shared, ...gradle.files]) { const v = t === app ? null : read(t); if (v) return v; }
  return null;
}

/** Versions of the app built side by side: free and paid, staging and live. */
export function flavoursOf(app: string): string[] | null {
  const open = app.search(/\bproductFlavors {0,4}\{/);
  if (open < 0) return [];
  const body = inside(app, app.indexOf("{", open));
  if ((app.match(/\bflavorDimensions\b[^\n]{0,200}/)?.[0].match(/["']/g)?.length ?? 0) > 2) return null;
  const names: string[] = [];
  let depth = 0;
  for (const line of body.split("\n").slice(0, 400)) {
    const m = depth === 0 ? /^[ \t]{0,40}(?:(?:create|register)\(["'](\w{1,40})["']\)|(\w{1,40})) {0,4}\{/.exec(line) : null;
    if (m) names.push(m[1] ?? m[2]);
    for (const c of line) depth += c === "{" ? 1 : c === "}" ? -1 : 0;
  }
  return names.length ? names : null;
}

/** The shared rules a module turns on, by the plugins it names. */
function rulesFor(app: string, gradle: Gradle): string[] {
  const named = new Set([...app.matchAll(PLUGIN)].map((m) => m[1]));
  for (const m of app.matchAll(/\blibs\.plugins\.([\w.]{1,160})/g)) { const id = gradle.plugins.get(m[1]); if (id) named.add(id); }
  const out = new Set<string>();
  for (const [, text] of gradle.files) {
    if (!text.includes("implementationClass")) continue;
    for (const { body } of blocks(text, /\b(?:register|create)\("[\w.-]{1,80}"\) {0,4}\{/g)) {
      const cls = /\bimplementationClass {0,4}= {0,4}"([\w.]{1,200})"/.exec(body)?.[1].split(".").pop();
      const id = /\bid {0,4}= {0,4}(?:"([\w.-]{1,120})"|libs\.plugins\.([\w.]{1,160}))/.exec(body);
      const full = id?.[1] ?? gradle.plugins.get(id?.[2].replace(/\.(?:asProvider|get)$/, "") ?? "");
      const file = cls && full && named.has(full) ? gradle.shared.find(([, t]) => new RegExp(`\\bclass ${cls}\\b`).test(t)) : undefined;
      if (file) out.add(file[1]);
    }
  }
  // One written as a Gradle file is called after that file.
  for (const [path, text] of gradle.files) if (SHARED_RULES.test(path) && named.has(baseOf(path).replace(/\.gradle(?:\.kts)?$/, ""))) out.add(text);
  return [...out];
}

/** The app's own flavours, or the ones the shared rules give it. Null when it has some and their names can't be read. */
function allFlavours(app: string, rules: string[], gradle: Gradle): string[] | null {
  if (/\bproductFlavors\b/.test(app)) return flavoursOf(app);
  for (const text of [...gradle.shared, ...gradle.files.filter(([p]) => SHARED_RULES.test(p))].map(([, t]) => t)) {
    if (!/\bproductFlavors {0,4}\{/.test(text)) continue;
    const makes = [...text.matchAll(/\bfun (?:\w{1,60}\.)?(\w{1,80})\(/g)].map((m) => m[1]);
    if (!rules.includes(text) && !rules.some((r) => makes.some((f) => r.includes(`${f}(`)))) continue;
    const kinds = /\b([A-Z]\w{0,60})\.(?:entries|values\(\))[^\n]{0,60}\{[^}]{0,200}\b(?:register|create)\(/.exec(text)?.[1];
    if (!kinds) return flavoursOf(text);
    const list = [...gradle.shared].map(([, t]) => { const at = t.search(new RegExp(`\\benum class ${kinds}\\b`)); return at < 0 ? "" : inside(t, t.indexOf("{", at), 4_000); }).find(Boolean) ?? "";
    // Two kinds of difference multiply together, so no one name would be a version of the app.
    if (new Set([...list.matchAll(/dimension\w{0,20}\.(\w{1,40})/gi)].map((m) => m[1])).size > 1) return null;
    const names = [...list.split(";")[0].matchAll(/^[ \t]{0,20}([A-Za-z]\w{0,40}) {0,2}(?:\(|,|$)/gm)].map((m) => m[1]);
    return names.length ? names : null;
  }
  return [];
}

const COMPOSABLE = /@Composable\s{1,40}(?:@\w{1,40}(?:\([^)\n]{0,200}\))?\s{1,40}){0,3}(?:(?:internal|public) )?fun ([A-Z]\w{0,80})\(/g;
/** What Compose supplies itself, so the first thing a route draws that is not one of these is the screen. */
const COMPOSE_OWN = /^(?:Scaffold|Column|Row|Box|Surface|Text|LaunchedEffect|DisposableEffect|SideEffect|CompositionLocalProvider|MaterialTheme|Unit|Modifier|NavHost|AnimatedVisibility|Intent)$|Theme$/;

function screensOf(input: PlatformInput, manifests: [string, string][], code: [string, string][]): { screens: MapRoute[]; first: string | null; application: string | null } {
  const files = byStem(input.paths, /\.(?:kt|java)$/);
  const drawn = new Map<string, string>();
  for (const [p, text] of code) if (text.includes("@Composable")) for (const m of text.matchAll(COMPOSABLE)) if (!drawn.has(m[1])) drawn.set(m[1], p);

  const screens: MapRoute[] = [];
  const add = (path: string, file: string) => screens.push({ path, file, methods: null });
  let first: string | null = null;
  let application: string | null = null;
  for (const [, text] of manifests) {
    application ??= files.get((/<application\s[^>]{0,3000}?\bandroid:name="([\w.$]{1,200})"/.exec(text)?.[1] ?? "").split(".").pop()!) ?? null;
    for (const part of text.split(/<activity\s/).slice(1, 400)) {
      const tag = part.slice(0, part.indexOf(">") < 0 ? 3_000 : Math.min(part.indexOf(">"), 3_000));
      const name = /\bandroid:name="([\w.$]{1,200})"/.exec(tag)?.[1].split(".").pop();
      // One from a library is in the manifest too, but has no file here.
      const file = name ? files.get(name) : undefined;
      if (!name || !file) continue;
      add(name, file);
      const end = part.indexOf("</activity>");
      if (!first && !tag.endsWith("/") && part.slice(0, end < 0 ? 3_000 : end).includes("android.intent.category.LAUNCHER")) first = file;
    }
  }
  for (const [path, text] of input.files) {
    if (!/\/res\/navigation[\w-]*\/[^/]+\.xml$/.test(path) || !ownCode(path)) continue;
    for (const m of text.matchAll(/<(?:fragment|dialog|activity)\s[^>]{0,2000}?\bandroid:name="([\w.$]{1,200})"/g)) { const n = m[1].split(".").pop()!; add(n, files.get(n) ?? path); }
  }
  let routed = false;
  for (const [path, text] of code) {
    if (!/\bNavHost\b|\bNavGraphBuilder\b|\bcomposable\b/.test(text)) continue;
    for (const m of text.matchAll(/\b(?:composable|dialog|bottomSheet)(?:<([\w.]{1,120})>)?\(/g)) {
      const after = text.slice(m.index, m.index + 1_200);
      const args = inside(after, after.indexOf("("), 800);
      const body = after.slice(after.indexOf("(") + args.length + 2);
      const route = m[1]?.split(".").pop() ?? /["']([^"'\n]{1,120})["']/.exec(args)?.[1] ?? /\b(?:\w{1,60}\.)?([A-Z]\w{0,60})\.\w{0,20}[rR]oute\b/.exec(args)?.[1];
      if (!route || !/^\s{0,40}\{/.test(body)) continue;
      const screen = [...body.slice(0, 700).split(/\b(?:composable|dialog|bottomSheet)(?:<|\()/)[0].matchAll(/\b([A-Z]\w{0,80})\(/g)].map((c) => c[1]).find((c) => drawn.has(c) && !COMPOSE_OWN.test(c));
      routed = true;
      add(screen ?? route, (screen && drawn.get(screen)) ?? path);
    }
  }
  // The newer way to say the same: `entry<SearchKey> { SearchScreen(…) }`.
  for (const [path, text] of code) {
    if (!/\b(?:EntryProviderScope|EntryProviderBuilder|entryProvider)\b/.test(text)) continue;
    for (const m of text.matchAll(/\bentry<([\w.]{1,120})>\s{0,4}[({]/g)) {
      const after = text.slice(m.index + m[0].length - 1, m.index + m[0].length + 3_000);
      const body = after[0] === "{" ? after : after.slice(inside(after, 0, 2_000).length + 2);
      const open = body.indexOf("{");
      if (open < 0) continue;
      const screen = [...inside(body, open, 2_000).matchAll(/\b([A-Z]\w{0,80})\(/g)].map((c) => c[1]).find((c) => drawn.has(c) && !COMPOSE_OWN.test(c));
      routed = true;
      add(screen ?? m[1].split(".").pop()!.replace(/(?:Nav)?Key$/, ""), (screen && drawn.get(screen)) ?? path);
    }
  }
  // A feature that opens over the top and not as a screen: `feature/settings` draws `SettingsDialog`.
  for (const [name, file] of drawn) {
    const what = /^(\w{2,60}?)(?:Dialog|BottomSheet|Sheet)$/.exec(name)?.[1];
    if (what && /(?:^|\/)features?\/([\w-]{1,60})\//.exec(file)?.[1].replace(/[-_]/g, "").toLowerCase() === what.toLowerCase()) add(name, file);
  }
  // With no routes to read, a function that calls itself a screen is one. With them, the rest are parts.
  for (const [name, file] of drawn) if (/(?:Screen|Page)$/.test(name) || (!routed && /Route$/.test(name))) add(name, file);
  return { screens: uniq(screens, (r) => r.path), first, application };
}

/** Room's tables. */
function modelsOf(input: PlatformInput): MapModel[] {
  const out: MapModel[] = [];
  for (const [file, text] of input.files) {
    if (!/\.(?:kt|java)$/.test(file) || !ownCode(file) || !/androidx\.room\b/.test(text)) continue;
    for (const part of text.split("@Entity").slice(1, 60)) {
      const cls = /\bclass (\w{1,80}) {0,4}(\()?/.exec(part.slice(0, 1_500));
      if (!cls?.[2]) continue;
      const body = inside(part, cls.index + cls[0].length - 1);
      const fields = [...body.matchAll(/\bva[lr] (\w{1,80}) {0,4}:/g)].map((f) => f[1]);
      const links = [...part.slice(0, cls.index).matchAll(/\bentity {0,4}= {0,4}(\w{1,80})::class/g)].map((l) => l[1]);
      out.push({ name: cls[1], fields: fields.length, links: uniq(links.filter((l) => l !== cls[1])), file, personal: personalKinds(fields) });
    }
  }
  return out;
}

/** Modules for trying or testing the app's parts, which nobody using the app sees. */
const HELPER = /(?:^|\/)(?:[\w-]{0,60}-)?(?:testing|test|benchmarks?|macrobenchmark|baselineprofile|catalog(?:ue)?|showcase|playground)(?:-[\w-]{0,60})?\/src\//;

/** A value used when nobody gives one, so there is nothing to ask for. An empty one is no use to anybody. */
const hasDefault = (after: string) => /^\s{0,4},\s{0,4}(?!["']{2})\S|\.(?:orElse|getOrElse)\(\s{0,10}(?!["']{2})\S|\.(?:orNull|isPresent)\b|\?:\s{0,10}(?!["']{2}|error\b|throw\b|null\b)\S/.test(after.split(/\n\s{0,40}\n/)[0].slice(0, 160));

/** Filled in by the build, not by a person. */
const BUILD_SETS = /^(?:applicationId|packageName|JAVA_HOME|ANDROID_HOME|ANDROID_SDK_ROOT|CI|BUILD_NUMBER|GITHUB_\w+)$/;

export function readAndroid(everything: PlatformInput): PlatformFound | null {
  let input = everything;
  let gradle = readGradle(input);
  // A project with many modules turns the app plugin on in its shared rules, under a name of its own.
  const APP = /["']com\.android\.application["']|\blibs\.plugins\.android\.application\b/;
  const isApp = ([p, t]: [string, string]) => /\b(?:applicationId|namespace|defaultConfig)\b/.test(t) && !SHARED_RULES.test(p) && (APP.test(t) || rulesFor(t, gradle).some((rule) => APP.test(rule)));
  const appPath = nearest(gradle.files.filter(isApp).map(([p]) => p));
  if (!appPath) return null;
  const app = input.files.get(appPath)!;
  const moduleDir = dirOf(appPath);
  const wrapper = nearest(input.paths.filter((p) => /(?:^|\/)gradlew$/.test(p) && ownCode(p)));
  const root = wrapper !== undefined ? dirOf(wrapper) : dirOf(nearest(input.paths.filter((p) => /(?:^|\/)settings\.gradle(?:\.kts)?$/.test(p))) ?? "") || dirOf(moduleDir);
  // A repository may hold other Gradle projects, a library or a server, and those are not this app.
  if (root) { input = { paths: input.paths.filter((p) => under(p, root)), files: new Map([...input.files].filter(([p]) => under(p, root))) }; gradle = readGradle(input); }
  const manifests = [...input.files].filter(([p]) => /(?:^|\/)AndroidManifest\.xml$/.test(p) && ownCode(p) && !HELPER.test(p) && !/\/src\/(?:debug|test|androidTest|profile)\//.test(p)).map(([p, t]) => [p, withoutXmlComments(t)] as [string, string]);

  const out = nothing();
  const min = sdk("minSdk", app, gradle);
  const built = sdk("compileSdk", app, gradle);
  out.stack.push({ name: min ? `Android (SDK ${min} or later)` : "Android", version: null, what: "Mobile platform" });
  const kotlin = input.paths.some((p) => p.endsWith(".kt") && ownCode(p));
  if (kotlin) {
    const v = [...gradle.libraries].find(([n, l]) => /^org\.jetbrains\.kotlin(?:\.android|:kotlin-gradle-plugin)?$/.test(n) && l.version)?.[1].version
      ?? gradle.versions.get("kotlin") ?? gradle.files.map(([, t]) => /\bkotlin_?[vV]ersion\b {0,4}= {0,4}["']([\d.]{1,20})/.exec(t)?.[1] ?? /\bkotlin\("android"\) version "([\d.]{1,20})/.exec(t)?.[1]).find(Boolean) ?? null;
    out.stack.push({ name: "Kotlin", version: v, what: "Language" });
  } else if (input.paths.some((p) => p.endsWith(".java") && ownCode(p))) out.stack.push({ name: "Java", version: null, what: "Language" });
  if ([...gradle.libraries.keys()].some((n) => n.startsWith("androidx.compose"))) out.stack.push({ name: "Jetpack Compose", version: null, what: "Interface" });
  else if (input.paths.some((p) => /\/res\/layout[\w-]*\/[^/]+\.xml$/.test(p) && ownCode(p))) out.stack.push({ name: "XML layouts", version: null, what: "Interface" });
  for (const [name, lib] of gradle.libraries) {
    out.libraries.push({ name, from: lib.from });
    const s = ANDROID_LIBRARIES.find(([re]) => re.test(name));
    if (s && !out.stack.some((x) => x.name === s[1])) out.stack.push({ name: s[1], version: lib.version, what: s[2] });
  }

  const code = [...input.files].filter(([p]) => /\.(?:kt|java)$/.test(p) && ownCode(p) && !HELPER.test(p) && !SHARED_RULES.test(p));
  const { screens, first, application } = screensOf(input, manifests, code);
  out.screens = screens;
  out.models = modelsOf(input);
  if (first) out.start.push({ path: first, why: "The first screen to open" });
  if (application) out.start.push({ path: application, why: "Runs when the app starts" });
  const manifest = nearest(manifests.map(([p]) => p));
  if (manifest) out.start.push({ path: manifest, why: "What it is made of and what it asks permission for" });
  const router = code.find(([, t]) => /\b(?:NavDisplay|NavHost)\(/.test(t));
  if (router) out.start.push({ path: router[0], why: "Which screen opens when" });
  for (const [path, text] of manifests) for (const m of text.matchAll(/<uses-permission[\w-]{0,10}\s([^>]{0,600})>/g)) {
    // One a library adds, taken out again.
    if (/\btools:node {0,2}= {0,2}"remove"/.test(m[1])) continue;
    out.permissions.push(...permission(/\bandroid:name="([\w.]{1,120})"/.exec(m[1])?.[1] ?? "", path));
  }

  const settings = new Settings();
  for (const [path, text] of gradle.files) {
    for (const m of text.matchAll(/\bbuildConfigField\b[ (]{1,4}["'][\w.]{1,40}["'], {0,4}["']([A-Z]\w{1,80})["']([^\n]{0,200})/g)) {
      // One with its value beside it is in the repository already.
      if (/getProperty|\[["']|getenv|findProperty|propert/i.test(m[2])) settings.add(m[1], /getenv/.test(m[2]) ? "an environment variable" : "local.properties or gradle.properties", path);
    }
    const local = /\blocal\.properties\b/.test(text);
    if (local) for (const m of text.matchAll(/\b\w{0,40}[pP]rop\w{0,30}(?:\.getProperty\(|\[)["']([\w.]{3,80})["']/g)) if (!hasDefault(text.slice(m.index + m[0].length, m.index + m[0].length + 200)) && !BUILD_SETS.test(m[1]) && !/^sdk\.dir$|^flutter\./.test(m[1])) settings.add(m[1], "local.properties", path);
    for (const m of text.matchAll(/\b(?:findProperty|providers\.gradleProperty)\(["']([\w.]{3,80})["']\)/g)) if (!hasDefault(text.slice(m.index + m[0].length, m.index + m[0].length + 200))) settings.add(m[1], "gradle.properties", path);
    for (const m of text.matchAll(/\bSystem\.getenv\(["']([A-Z][A-Z0-9_]{2,80})["']\)/g)) if (!hasDefault(text.slice(m.index + m[0].length, m.index + m[0].length + 200)) && !BUILD_SETS.test(m[1])) settings.add(m[1], "an environment variable", path);
  }
  const secrets = [...gradle.libraries.keys()].some((n) => n.startsWith("com.google.android.libraries.mapsplatform.secrets-gradle-plugin"));
  if (secrets) for (const [path, text] of manifests) for (const m of text.matchAll(/\$\{([A-Za-z]\w{2,80})\}/g)) if (!BUILD_SETS.test(m[1])) settings.add(m[1], "local.properties", path);
  out.settings = settings.list();

  if (gradle.libraries.has("com.google.gms.google-services") && !input.paths.some((p) => /(?:^|\/)google-services\.json$/.test(p))) {
    out.missing.push({ path: join(moduleDir, "google-services.json"), what: "Firebase settings for the Android app, and it will not build without them. Download it from the Firebase console, or ask for it" });
  }
  const local = out.settings.filter((s) => s.how?.startsWith("local.properties")).map((s) => s.name);
  if (local.length) out.missing.push({ path: join(root, "local.properties"), what: `Holds ${local.slice(0, 6).join(", ")}${local.length > 6 ? ` and ${local.length - 6} more` : ""}. Android Studio makes the file; add these lines to it` });

  const atLeast = gradle.files.map(([, t]) => /\bisCompatibleWith\(\s{0,20}JavaVersion\.VERSION_(\d{1,2})\b/.exec(t)?.[1]).find(Boolean);
  const java = atLeast ?? /\bjvmToolchain\((\d{1,2})\)/.exec(app)?.[1] ?? /\bJavaVersion\.VERSION_(?:1_)?(\d{1,2})\b/.exec(app)?.[1];
  out.needs.push(`Android Studio${built ? `, with Android SDK ${built}` : ""}${java && Number(java) >= 11 ? ` and Java ${java}${atLeast ? " or later" : ""}` : ""}`);
  const g = wrapper !== undefined ? "./gradlew" : "gradle";
  const flavours = allFlavours(app, rulesFor(app, gradle), gradle);
  const one = flavours?.length ? flavours.find((f) => /^(?:demo|dev|stag|test|qa|mock)/i.test(f)) ?? flavours[0] : null;
  const variant = one ? `${one[0].toUpperCase()}${one.slice(1)}Debug` : null;
  if (flavours === null) out.run.push({ command: at(root, `${g} tasks --group install`), what: "Lists the versions of the app you can install. It has several" });
  else out.run.push({ command: at(root, `${g} install${variant ?? "Debug"}`), what: `Builds it and puts it on a connected phone or emulator${flavours.length > 1 ? `. There are other versions too: ${flavours.filter((f) => f !== one).slice(0, 4).join(", ")}` : ""}` });
  const unit = input.paths.some((p) => /\/src\/test\w{0,20}\/.{1,300}Test\w{0,10}\.(?:kt|java)$/.test(p));
  const onDevice = input.paths.some((p) => /\/src\/androidTest\/.{1,300}\.(?:kt|java)$/.test(p));
  out.tests = unit || onDevice;
  if (unit) out.other.push({ command: at(root, `${g} ${variant ? `test${variant}UnitTest` : "test"}`), what: one ? `Runs the tests of the ${one} version` : "Runs the tests" });
  if (onDevice) out.other.push({ command: at(root, `${g} connected${variant ?? ""}AndroidTest`), what: "Runs the tests that need a phone or emulator" });

  const modules = uniq(gradle.files.filter(([p]) => /(?:^|\/)settings\.gradle(?:\.kts)?$/.test(p)).flatMap(([p, t]) =>
    t.split("\n").filter((l) => /^\s{0,20}(?:include\b|["']:)/.test(l.slice(0, 300))).flatMap((l) => [...l.slice(0, 2_000).matchAll(/["']:([\w:.-]{1,120})["']/g)].map((m) => ({ name: `:${m[1]}`, path: join(dirOf(p), m[1].replace(/:/g, "/")), what: "Package" })))), (m) => m.path)
    .filter((m) => input.paths.some((p) => p.startsWith(`${m.path}/`)));
  // The app, then its parts, then what only helps to build and test it, so a long list loses those first.
  const rank = (m: { path: string }) => (m.path === moduleDir ? 0 : SHARED_RULES.test(`${m.path}/`) || HELPER.test(`${m.path}/src/`) ? 2 : 1);
  if (modules.length > 1) out.apps = modules.sort((a, b) => rank(a) - rank(b)).slice(0, 30);
  if (out.screens.length === 0) out.unread = NO_SCREENS;
  return out;
}

const ANDROID_LIBRARIES: [RegExp, string, string][] = [
  [/^com\.google\.dagger[:.]hilt|^com\.google\.dagger\.hilt/, "Hilt", "App structure"],
  [/^io\.insert-koin:/, "Koin", "App structure"],
  [/^androidx\.room(?::|$)/, "Room", "Data on the device"],
  [/^androidx\.datastore:/, "DataStore", "Data on the device"],
  [/^com\.squareup\.retrofit2:/, "Retrofit", "Calling the API"],
  [/^io\.ktor:ktor-client/, "Ktor", "Calling the API"],
  [/^com\.apollographql\.apollo/, "Apollo", "API"],
  [/^io\.coil-kt/, "Coil", "Interface"],
  [/^com\.github\.bumptech\.glide:/, "Glide", "Interface"],
  [/^io\.reactivex/, "RxJava", "App structure"],
  [/^androidx\.work:work-runtime/, "WorkManager", "Background jobs"],
];
