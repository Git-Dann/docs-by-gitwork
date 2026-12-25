/**
 * A React Native or Expo app. Its libraries and settings are read with everything else in a
 * package.json; this adds its screens, and how to put it on a phone.
 */
import { escapeRegex } from "@/lib/escape-regex";
import type { MapRoute } from "@/types/pulse-map";
import { at, blocks, byStem, inside, join, NO_SCREENS, nothing, ownCode, permission, under, uniq, type PlatformFound, type PlatformInput } from "./common";

export interface NodePackage { path: string; dir: string; json: Record<string, unknown> }
const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The app itself: not a library that is only tested against React Native. */
export function reactNativeApps(input: PlatformInput, pkgs: readonly NodePackage[]): NodePackage[] {
  return pkgs.filter((p) => "react-native" in record(p.json.dependencies)
    && input.paths.some((x) => under(x, p.dir) && /^(?:app\.(?:json|config\.[cm]?[jt]s)|index(?:\.\w{1,10})?\.[jt]sx?|App\.[jt]sx?|(?:ios|android)\/.{1,300}|(?:src\/)?app\/_layout\.[jt]sx?)$/.test(p.dir ? x.slice(p.dir.length + 1) : x)));
}

/** expo-router turns files into screens, the way Next.js does. */
function routerScreens(input: PlatformInput, dir: string): MapRoute[] {
  const out: MapRoute[] = [];
  const base = [join(dir, "src/app"), join(dir, "app")].find((b) => input.paths.some((p) => p.startsWith(`${b}/`) && /\/_layout\.[jt]sx?$/.test(p)));
  if (!base) return out;
  for (const p of input.paths) {
    if (!p.startsWith(`${base}/`) || !/\.[jt]sx?$/.test(p) || !ownCode(p)) continue;
    const at = p.slice(base.length + 1).replace(/(?:\.(?:ios|android|native|web))?\.[jt]sx?$/, "");
    if (/(?:^|\/)(?:_layout|\+[\w-]{1,40}|[^/]{1,80}\+api)$/.test(at)) continue;
    const parts = at.split("/").filter((s) => !/^\(.*\)$/.test(s)).map((s) => s.replace(/^\[\.\.\.[^\]]{1,80}\]$/, "*").replace(/\[([^\]]{1,80})\]/g, ":$1"));
    if (parts[parts.length - 1] === "index") parts.pop();
    out.push({ path: `/${parts.join("/")}`, file: p, methods: null });
  }
  return uniq(out, (r) => r.path);
}

/** React Navigation's screens, which are named in code. */
function navigatorScreens(input: PlatformInput, dir: string): MapRoute[] {
  const code = [...input.files].filter(([p, t]) => under(p, dir) && /\.[jt]sx?$/.test(p) && ownCode(p) && /\.Screen\b|\bcreate\w{1,40}Navigator\b/.test(t));
  const files = byStem(input.paths.filter((p) => under(p, dir)), /\.[jt]sx?$/);
  const out: MapRoute[] = [];
  // Named after its file, or after the folder an index file sits in.
  const home = (component: string | undefined) => component && (files.get(component) ?? input.paths.find((p) => under(p, dir) && new RegExp(`/${component}/index\\.[jt]sx?$`).test(p) && ownCode(p)));
  const add = (name: string, component: string | undefined, from: string) => { if (!/Stack$|Tabs?$|Navigator$|Drawer$/.test(component ?? "")) out.push({ path: name, file: home(component) || from, methods: null }); };
  for (const [path, text] of code) {
    for (const m of text.matchAll(/<\w{1,40}\.Screen\b/g)) {
      const tag = text.slice(m.index, m.index + 600).split(/<\w{1,40}\.Screen\b/)[1] ?? "";
      const name = /\bname=\{?["'`]([^"'`\n]{1,80})["'`]/.exec(tag)?.[1] ?? /\bname=\{(?:\w{1,40}\.){0,2}(\w{1,80})\}/.exec(tag)?.[1];
      if (name) add(name, /\bcomponent=\{(\w{1,80})\}/.exec(tag)?.[1], path);
    }
    // The newer way: createNativeStackNavigator({ screens: { Home: HomeScreen } }).
    for (const { body: config } of blocks(text, /\bcreate\w{1,40}Navigator\(\s{0,40}\{/g, 8_000)) {
      const open = /\bscreens:\s{0,20}\{/.exec(config);
      if (!open) continue;
      let depth = 0;
      for (const line of inside(config, open.index + open[0].length - 1, 8_000).split("\n").slice(0, 300)) {
        const one = depth === 0 ? /^\s{0,40}["']?([A-Za-z]\w{0,80})["']?:\s{0,10}(?:(\w{1,80})\b|\{(?:\s{0,10}screen: {0,4}(\w{1,80}))?)/.exec(line.slice(0, 300)) : null;
        if (one) add(one[1], one[2] ?? one[3], path);
        for (const c of line.slice(0, 2_000)) depth += c === "{" || c === "(" ? 1 : c === "}" || c === ")" ? -1 : 0;
      }
    }
  }
  return uniq(out, (r) => r.path);
}

/** `call` runs a script from the app's own package.json, with the package manager the project uses. */
export function readReactNative(input: PlatformInput, pkg: NodePackage, call: (script: string) => string): PlatformFound {
  const out = nothing();
  const { dir } = pkg;
  const deps = { ...record(pkg.json.dependencies), ...record(pkg.json.devDependencies) };
  const scripts = record(pkg.json.scripts);
  const expo = "expo" in deps;
  const has = (re: RegExp) => input.paths.some((p) => under(p, dir) && re.test(dir ? p.slice(dir.length + 1) : p));

  const byFile = "expo-router" in deps ? routerScreens(input, dir) : [];
  out.screens = byFile.length ? byFile : navigatorScreens(input, dir);
  out.addressed = byFile.length > 0;
  if (out.screens.length === 0) out.unread = NO_SCREENS;

  const first = input.paths.filter((p) => under(p, dir) && ownCode(p));
  const add = (re: RegExp, why: string) => { const p = first.find((x) => re.test(dir ? x.slice(dir.length + 1) : x)); if (p) out.start.push({ path: p, why }); };
  if (byFile.length) add(/^(?:src\/)?app\/_layout\.[jt]sx?$/, "Every screen is drawn inside this");
  else add(/^(?:src\/)?App\.[jt]sx?$/, "The app starts here");
  add(/^app\.config\.[cm]?[jt]s$|^app\.json$/, "The app's name, icons and permissions");
  const config = [...input.files].filter(([p]) => under(p, dir) && /^app\.(?:json|config\.[cm]?[jt]s)$/.test(dir ? p.slice(dir.length + 1) : p));
  for (const [path, text] of config) for (const m of text.matchAll(/\b(NS\w{1,60}UsageDescription|android\.permission\.[A-Z_]{3,60})\b/g)) out.permissions.push(...permission(m[1], path));

  const onIos = expo || has(/^ios\//);
  const onAndroid = expo || has(/^android\//);
  if (onIos) out.needs.push(`a Mac with Xcode${onAndroid ? " for the iPhone app" : ""}`);
  if (onAndroid) out.needs.push(`Android Studio${onIos ? " for the Android app" : ""}`);
  if (has(/^ios\/Podfile$/)) {
    const gem = /["']cocoapods["']/.test(input.files.get(join(dir, "Gemfile")) ?? "");
    out.needs.push("CocoaPods");
    if (gem) out.setup.push({ command: at(dir, "bundle install"), what: "Installs the right version of CocoaPods" });
    out.setup.push({ command: at(join(dir, "ios"), gem ? "bundle exec pod install" : "pod install"), what: "Installs the iPhone libraries" });
  }
  // The project's own command comes first. What it does is its business: some build, some only open.
  const way = (platform: "ios" | "android", where: string) => out.run.push(platform in scripts ? { command: call(platform), what: `Opens it ${where}` }
    : { command: at(dir, expo ? `npx expo run:${platform}` : `npx react-native run-${platform}`), what: `Builds it and opens it ${where}` });
  if (onIos) way("ios", "in the iPhone simulator");
  if (onAndroid) way("android", "on an Android emulator or phone");
  if ("start" in scripts) out.other.push({ command: call("start"), what: "Starts the bundler, for a build you already have" });

  const firebase = Object.keys(deps).some((d) => d.startsWith("@react-native-firebase/"));
  const text = config.map(([, t]) => t).join("\n");
  const missing = (name: string, platform: "ios" | "android", where: string, what: string) => {
    if (input.paths.some((p) => baseIs(p, name)) || !firebase) return;
    const said = new RegExp(`["'\`](?:\\./)?([\\w./-]{0,120}${escapeRegex(name)})["'\`]`).exec(text)?.[1];
    if (said || has(new RegExp(`^${platform}/`))) out.missing.push({ path: join(dir, said ?? where), what });
  };
  missing("GoogleService-Info.plist", "ios", "ios/GoogleService-Info.plist", "Firebase settings for the iPhone app. Download it from the Firebase console, or ask for it");
  missing("google-services.json", "android", "android/app/google-services.json", "Firebase settings for the Android app. Download it from the Firebase console, or ask for it");
  return out;
}
const baseIs = (path: string, name: string) => path === name || path.endsWith(`/${name}`);

/** A website wrapped as an app. Its screens are the website's pages. */
export function readCapacitor(input: PlatformInput, pkg: NodePackage): PlatformFound {
  const out = nothing();
  const has = (p: "ios" | "android") => input.paths.some((x) => x.startsWith(`${join(pkg.dir, p)}/`));
  const [ios, android] = [has("ios"), has("android")];
  if (ios) out.needs.push(`a Mac with Xcode${android ? " for the iPhone app" : ""}`);
  if (android) out.needs.push(`Android Studio${ios ? " for the Android app" : ""}`);
  if (ios || android) out.other.push({ command: at(pkg.dir, "npx cap sync"), what: "Copies the built website into the phone apps" });
  if (ios) out.other.push({ command: at(pkg.dir, "npx cap open ios"), what: "Opens the iPhone app in Xcode" });
  if (android) out.other.push({ command: at(pkg.dir, "npx cap open android"), what: "Opens the Android app in Android Studio" });
  return out;
}
