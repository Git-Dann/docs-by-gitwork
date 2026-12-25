/** A Flutter app: its screens, settings and how to run it, from the pubspec and the Dart. */
import { personalKinds } from "../personal";
import type { MapModel, MapRoute } from "@/types/pulse-map";
import { at, blocks, dirOf, inside, join, nearest, NO_SCREENS, nothing, ownCode, sh, Settings, stem, under, uniq, versionIn, type PlatformFound, type PlatformInput } from "./common";
import { flavoursOf } from "./android";

interface Pubspec { path: string; dir: string; text: string; deps: Map<string, string | null> }

function pubspecs(input: PlatformInput): Pubspec[] {
  return [...input.files].filter(([p]) => /(?:^|\/)pubspec\.yaml$/.test(p) && ownCode(p)).map(([path, text]) => {
    const deps = new Map<string, string | null>();
    let section = "";
    for (const raw of text.split("\n").slice(0, 3_000)) {
      const line = raw.slice(0, 300);
      if (/^\S/.test(line)) section = /^(\w{1,40}):/.exec(line)?.[1] ?? "";
      else if (/^(?:dev_)?dependencies$/.test(section)) { const m = /^ {2}(\w{1,80}):(.{0,200})/.exec(line); if (m) deps.set(m[1], versionIn(m[2])); }
    }
    return { path, dir: dirOf(path), text, deps };
  });
}

/** One that starts with an underscore is private to its file: a part of a screen, or a helper. */
const WIDGET = /^class ([A-Z]\w{0,79})(?:<[^>\n]{0,80}>)? extends (?:\w{0,40}(?:Stateless|Stateful|Consumer|Hook)\w{0,40})\b/gm;
/** Where the app goes: by a router, a table of routes, or by hand. */
const OPENS = [
  /["']\/[\w\-/:]{0,100}["'] {0,3}: {0,3}\([\w, ]{1,40}\)\s{0,20}=>\s{0,20}(?:const )?([A-Z]\w{0,80})(?:\.\w{1,40})?\(/g,
  /\b(?:Material|Cupertino)PageRoute(?:<[^>\n]{0,60}>)?\(\s{0,40}builder:\s{0,10}\([\w, ]{1,40}\)\s{0,20}=>\s{0,20}(?:const )?([A-Z]\w{0,80})\(/g,
  /\bhome:\s{0,20}(?:const )?([A-Z]\w{0,80})\(/g,
];

function screensOf(dart: [string, string][]): MapRoute[] {
  const widgets = new Map<string, string>();
  for (const [path, text] of dart) for (const m of text.matchAll(WIDGET)) if (!widgets.has(m[1])) widgets.set(m[1], path);
  const out: MapRoute[] = [];
  const add = (name: string, file: string) => out.push({ path: name, file, methods: null });
  for (const [name, path] of widgets) if (/(?:Screen|Page)$/.test(name)) add(name, path);
  // Some projects give the router's route a class of their own, with the address and the screen given in order.
  const routes = ["GoRoute", ...uniq(dart.flatMap(([, text]) => [...text.matchAll(/^class (\w{1,60}) extends GoRoute\b/gm)].map((m) => m[1]))).slice(0, 5)].join("|");
  for (const [path, text] of dart) {
    for (const re of OPENS) for (const m of text.matchAll(re)) if (widgets.has(m[1])) add(m[1], widgets.get(m[1])!);
    for (const m of text.matchAll(new RegExp(`\\b(?:${routes})\\(`, "g"))) {
      const own = inside(text, m.index + m[0].length - 1, 1_500).split(new RegExp(`\\b(?:${routes})\\(`))[0];
      const where = /\bpath: {0,10}["']([^"'\n]{1,120})["']/.exec(own)?.[1];
      const screen = [...own.matchAll(/\b([A-Z]\w{0,80})\(/g)].map((c) => c[1]).find((c) => widgets.has(c));
      if (screen) add(screen, widgets.get(screen)!);
      // A redirect draws nothing, so it is not a screen.
      else if (where && /\b(?:builder|pageBuilder):/.test(own)) add(where, path);
    }
  }
  return uniq(out, (r) => r.path);
}

/** A value to use when nobody gives one. An empty one is no use to anybody. */
const GIVEN_ONE = /(?:\b(?:defaultValue|fallback):|\?\?)\s{0,20}(?!["']{2})\S/;

/** Drift's tables. */
function modelsOf(dart: [string, string][]): MapModel[] {
  const out: MapModel[] = [];
  for (const [file, text] of dart) {
    if (!/package:drift\//.test(text)) continue;
    for (const { match: m, body } of blocks(text, /^class (\w{1,80}) extends Table\b[^{\n]{0,80}\{/gm)) {
      const fields = [...body.matchAll(/^[ \t]{1,20}(?:late final )?(?:\w{1,40}Column|Column<\w{1,40}>) (?:get )?(\w{1,80})\b/gm)].map((f) => f[1]);
      out.push({ name: m[1], fields: fields.length, links: uniq([...body.matchAll(/\breferences\((\w{1,80}),/g)].map((l) => l[1]).filter((l) => l !== m[1])), file, personal: personalKinds(fields) });
    }
  }
  return out;
}

export function readFlutter(input: PlatformInput): PlatformFound | null {
  const all = pubspecs(input);
  const isApp = (p: Pubspec) => p.deps.has("flutter") && input.paths.some((x) => under(x, p.dir) && /^(?:lib\/main\w{0,40}\.dart|(?:android|ios)\/.{1,200})$/.test(p.dir ? x.slice(p.dir.length + 1) : x));
  const spec = all.find((p) => p.path === nearest(all.filter(isApp).map((x) => x.path)));
  if (!spec) return null;

  const out = nothing();
  const has = (re: RegExp) => input.paths.some((p) => under(p, spec.dir) && re.test(spec.dir ? p.slice(spec.dir.length + 1) : p));
  const asked = /^environment:[^\n]{0,80}\n((?:[ \t][^\n]{0,200}\n?){1,8})/m.exec(spec.text)?.[1] ?? "";
  const wants = /^[ \t]{1,8}flutter: {0,4}["']?([^"'\n#]{1,60})/m.exec(asked)?.[1].trim() ?? null;
  const sdk = /^[ \t]{1,8}sdk: {0,4}["']?([^"'\n#]{1,60})/m.exec(asked)?.[1].trim() ?? null;
  const fvm = /"flutter(?:SdkVersion)?" {0,4}: {0,4}"([\d.]{1,20})"/.exec(input.files.get(join(spec.dir, ".fvmrc")) ?? input.files.get(join(spec.dir, ".fvm/fvm_config.json")) ?? "")?.[1] ?? null;
  const flutter = fvm ?? (wants === "any" ? null : wants);
  out.stack.push({ name: "Flutter", version: flutter, what: "Mobile framework" }, { name: "Dart", version: sdk, what: "Language" });
  for (const p of all.filter((x) => under(x.path, spec.dir))) {
    for (const [name, version] of p.deps) {
      out.libraries.push({ name, from: p.path });
      const s = FLUTTER_LIBRARIES.find(([re]) => re.test(name));
      if (s && !out.stack.some((x) => x.name === s[1])) out.stack.push({ name: s[1], version, what: s[2] });
    }
  }

  const dart = [...input.files].filter(([p]) => p.endsWith(".dart") && ownCode(p) && /(?:^|\/)lib\//.test(p));
  out.screens = screensOf(dart);
  out.models = modelsOf(dart);

  const settings = new Settings();
  const listed = new Set<string>();
  for (const [path, text] of input.files) if (/(?:^|\/)\.?env\.(?:example|sample|template)$|(?:^|\/)\.env\.\w{1,20}\.(?:example|sample)$/.test(path)) for (const m of text.matchAll(/^[ \t]{0,20}([A-Za-z]\w{1,80})[ \t]{0,20}=/gm)) listed.add(m[1]);
  for (const [path, text] of dart) {
    for (const m of text.matchAll(/\b(?:String|int|bool)\.fromEnvironment\(\s{0,40}["']([A-Za-z]\w{1,80})["']([^)]{0,200})/g)) if (!/^(?:dart|flutter)\./.test(m[1]) && !GIVEN_ONE.test(m[2])) settings.add(m[1], "--dart-define", path);
    for (const m of text.matchAll(/\b(?:dotenv|DotEnv\(\))\.(?:env\[|get\(|maybeGet\()["']([A-Za-z]\w{1,80})["']([^;\n]{0,200})/g)) if (!GIVEN_ONE.test(m[2])) settings.add(m[1], ".env", path);
  }
  out.settings = settings.list(listed);

  // ── Where to look first, and how to run it ──
  const mains = input.paths.filter((p) => under(p, spec.dir) && /^lib\/main\w{0,40}\.dart$/.test(spec.dir ? p.slice(spec.dir.length + 1) : p)).sort((a, b) => a.length - b.length || a.localeCompare(b));
  const whole = mains.find((p) => p.endsWith("/main.dart") || p === "lib/main.dart");
  const main = whole ?? mains.find((p) => /_dev/.test(p)) ?? mains[0];
  if (main) out.start.push({ path: main, why: "The app starts here" });
  const router = dart.find(([, t]) => /\bGoRouter\(|\$AppRouter\b|@AutoRouterConfig\b/.test(t));
  if (router) out.start.push({ path: router[0], why: "Which screen opens when" });

  out.needs.push(`Flutter${flutter ? ` ${flutter}` : ""}`);
  const ios = has(/^ios\//);
  const android = has(/^android\//);
  if (ios) out.needs.push(`a Mac with Xcode${android ? " for the iPhone app" : ""}`);
  if (android) out.needs.push(`Android Studio${ios ? " for the Android app" : ""}`);
  const f = fvm ? "fvm flutter" : "flutter";
  if (fvm) out.install.push({ command: at(spec.dir, "fvm install"), what: `Gets Flutter ${fvm}. Needs FVM` });
  out.install.push({ command: at(spec.dir, `${f} pub get`), what: "Installs the libraries" });
  const generated = dart.some(([, t]) => /^part ["'][\w./]{1,120}\.(?:g|freezed|gr)\.dart["']/m.test(t));
  if (spec.deps.has("build_runner") && generated && !input.paths.some((p) => /\.(?:g|freezed|gr)\.dart$/.test(p))) {
    out.setup.push({ command: at(spec.dir, `${fvm ? "fvm dart" : "dart"} run build_runner build --delete-conflicting-outputs`), what: "Makes the generated code, which is not in the repository" });
  }
  const gradlePath = ["build.gradle.kts", "build.gradle"].map((n) => join(spec.dir, "android/app", n)).find((p) => input.files.has(p));
  const flavours = gradlePath ? flavoursOf(input.files.get(gradlePath)!) ?? [] : [];
  const forMain = main ? stem(main).replace(/^main_?/, "") : "";
  const flavour = flavours.length ? flavours.find((x) => x === forMain) ?? flavours.find((x) => /^dev/i.test(x)) ?? flavours[0] : null;
  const defines = settings.list().filter((s) => s.how === "--dart-define").map((s) => s.name);
  const definesFile = input.paths.find((p) => under(p, spec.dir) && ownCode(p) && /(?:example|sample|template).{0,30}\.json$|\.json\.(?:example|sample)$/i.test(p) && /dart|env|define|config/i.test(p));
  const target = main && main !== whole ? ` -t ${sh(spec.dir ? main.slice(spec.dir.length + 1) : main)}` : "";
  out.run.push({
    command: at(spec.dir, `${f} run${flavour ? ` --flavor ${sh(flavour)}` : ""}${target}${defines.slice(0, 4).map((d) => ` --dart-define=${d}=…`).join("")}`),
    what: `Runs it on a simulator or a connected phone${defines.length ? `. Fill in ${defines.length === 1 ? "the value" : "each value"}${defines.length > 4 ? `, and add the other ${defines.length - 4} listed in the settings` : ""}` : ""}${definesFile ? `. ${definesFile} shows what they look like` : ""}`,
  });
  out.tests = has(/^test\/.{1,300}_test\.dart$/);
  if (out.tests) out.other.push({ command: at(spec.dir, `${f} test`), what: "Runs the tests" });
  if (has(/^integration_test\/.{1,300}\.dart$/)) { out.tests = true; out.other.push({ command: at(spec.dir, `${f} test integration_test`), what: "Runs the tests that need a phone or simulator" }); }

  const about = /^description: {0,4}["']?([^"'\n>|]{10,400})/m.exec(spec.text)?.[1].trim();
  out.about = about && !/^A new Flutter/i.test(about) ? about : null;
  if (out.screens.length === 0) out.unread = NO_SCREENS;
  const others = all.filter((p) => p.dir && p.path !== spec.path);
  if (others.length) out.apps = [spec, ...others].filter((p) => p.dir).slice(0, 30).map((p) => ({ name: /^name: {0,4}(\w{1,80})/m.exec(p.text)?.[1] ?? p.dir, path: p.dir, what: isApp(p) ? "App" : "Package" }));
  return out;
}

const FLUTTER_LIBRARIES: [RegExp, string, string][] = [
  [/^(?:flutter_|hooks_)?riverpod$/, "Riverpod", "App structure"],
  [/^(?:flutter_)?bloc$/, "Bloc", "App structure"],
  [/^provider$/, "Provider", "App structure"],
  [/^get$/, "GetX", "App structure"],
  [/^go_router$/, "go_router", "Moving between screens"],
  [/^auto_route$/, "auto_route", "Moving between screens"],
  [/^dio$/, "Dio", "Calling the API"],
  [/^(?:graphql_flutter|ferry)$/, "GraphQL", "API"],
  [/^drift$/, "Drift", "Data on the device"],
  [/^(?:hive|hive_ce|hive_flutter)$/, "Hive", "Data on the device"],
  [/^sqflite$/, "sqflite", "Data on the device"],
  [/^isar$/, "Isar", "Data on the device"],
];
