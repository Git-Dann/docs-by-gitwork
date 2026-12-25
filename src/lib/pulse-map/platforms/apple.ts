/**
 * An iPhone, iPad or Mac app: what it is built with, its screens, and how to open it. Read from the
 * Xcode project, the package lists and the Swift itself.
 */
import { personalKinds } from "../personal";
import type { MapModel, MapRoute } from "@/types/pulse-map";
import { at, baseOf, blocks, dirOf, join, nearest, NO_SCREENS, nothing, ownCode, permission, sh, Settings, stem, under, uniq, versionIn, type PlatformFound, type PlatformInput } from "./common";

const PROJECT = ".xcodeproj/project.pbxproj";
/** Settings Xcode fills in itself, so nobody has to be told about them. */
const XCODE_SETS = /^(?:PRODUCT_\w+|EXECUTABLE_\w+|DEVELOPMENT_\w+|MARKETING_VERSION|CURRENT_PROJECT_VERSION|\w+_DEPLOYMENT_TARGET|FLUTTER_\w+|TARGET_\w+|CONFIGURATION\w*|SRCROOT|SDKROOT|PROJECT_\w+|INFOPLIST_\w+|CODE_SIGN\w+|SWIFT_\w+|ASSETCATALOG_\w+|DART_\w+|BUILT_PRODUCTS_DIR|TeamIdentifierPrefix|AppIdentifierPrefix|CFBundle\w+|CAPACITOR_\w+|inherited)$/;
/** A piece of a screen, going by what it is called. */
const PART = /(?:Row|Cell|Button|Card|Header|Footer|Label|Badge|Modifier|Previews?|Item|Icon|Bar|Chip|Tile|Shape|Style|Overlay|Indicator|Placeholder|Background|Toast|Banner|Divider|Representable|Wrapper)(?:View)?$/;

/** Views something navigates to, opens over the top, or starts the app with. */
const DESTINATIONS = [
  /\bNavigationLink\(\s{0,40}destination:\s{0,40}([A-Z]\w{0,80})\(/g,
  /\bWindowGroup[^{\n]{0,120}\{\s{0,200}([A-Z]\w{0,80})\(/g,
  /\.(?:sheet|fullScreenCover|navigationDestination|popover)\([^{}]{0,300}\)\s{0,20}\{\s{0,100}(?:\$?\w{1,40} in\s{1,100})?([A-Z]\w{0,80})\(/g,
  /\bUIHostingController\(\s{0,40}rootView:\s{0,40}([A-Z]\w{0,80})\(/g,
];
const IN_A_SWITCH = /\bcase \.\w{1,60}[^:\n]{0,120}:\s{0,100}([A-Z]\w{0,80})\(/g;
const SWIFT_VIEW = /^[ \t]{0,20}(?:(?:public|internal|final|@MainActor) ){0,3}struct (\w{1,80})(?:<[^>\n]{0,120}>)? {0,4}: {0,4}([^{\n]{0,200})\{/gm;
const SWIFT_CONTROLLER = /^[ \t]{0,20}(?:(?:public|internal|final|open|@MainActor) ){0,3}class (\w{1,80})(?:<[^>\n]{0,120}>)? {0,4}: {0,4}(\w{0,60}ViewController|UITabBarController|UIHostingController)\b/gm;
const DRAWS_A_WHOLE_SCREEN = /\.navigationTitle\(|\.navigationBarTitle\(|\bNavigation(?:Stack|View|SplitView)\b|\bTabView\b/;

function screensOf(swift: [string, string][]): MapRoute[] {
  const goneTo = new Set<string>();
  for (const [, text] of swift) {
    for (const re of DESTINATIONS) for (const m of text.matchAll(re)) goneTo.add(m[1]);
    if (/\.navigationDestination\(|\bTabView\b|\bcoordinator\b/i.test(text)) for (const m of text.matchAll(IN_A_SWITCH)) goneTo.add(m[1]);
  }
  const found: MapRoute[] = [];
  for (const [file, text] of swift) {
    for (const { match: m, body } of blocks(text, SWIFT_VIEW)) {
      if (!/(?:^|[\s,&])View\b/.test(m[2])) continue;
      const name = m[1];
      const whole = /(?:Screen|Page)$/.test(name) || goneTo.has(name) || (!PART.test(name) && DRAWS_A_WHOLE_SCREEN.test(body));
      if (whole) found.push({ path: name, file, methods: null });
    }
    for (const m of text.matchAll(SWIFT_CONTROLLER)) {
      if (!/^(?:Base|Abstract|Generic)/.test(m[1])) found.push({ path: m[1], file, methods: null });
    }
  }
  return uniq(found, (r) => r.path);
}

/** SwiftData classes and Core Data entities. */
function modelsOf(input: PlatformInput, swift: [string, string][]): MapModel[] {
  const out: MapModel[] = [];
  const MODEL = /@Model\s{1,20}(?:(?:public|final) ){0,2}class (\w{1,80})[^{\n]{0,120}\{/g;
  const kept = new Set(swift.flatMap(([, text]) => (text.includes("@Model") ? [...text.matchAll(MODEL)].map((m) => m[1]) : [])));
  for (const [file, text] of swift) {
    if (!text.includes("@Model")) continue;
    for (const { match: m, body } of blocks(text, MODEL)) {
      const fields = [...body.matchAll(/^[ \t]{0,20}(?:@\w{1,30}(?:\([^)\n]{0,200}\))? {0,4})?(?:public )?var (\w{1,80}) {0,4}: {0,4}\[?(\w{1,80})/gm)];
      const own = fields.filter((f) => !kept.has(f[2])).map((f) => f[1]);
      out.push({ name: m[1], fields: own.length, links: fields.map((f) => f[2]), file, personal: personalKinds(own) });
    }
  }
  for (const [file, text] of input.files) {
    if (!/\.xcdatamodel\/contents$/.test(file) || !ownCode(file)) continue;
    for (const part of text.split("<entity ").slice(1, 200)) {
      const name = /\bname="(\w{1,80})"/.exec(part.slice(0, 600))?.[1];
      const fields = [...part.matchAll(/<attribute name="(\w{1,80})"/g)].map((f) => f[1]);
      if (name) out.push({ name, fields: fields.length, links: [...part.matchAll(/\bdestinationEntity="(\w{1,80})"/g)].map((l) => l[1]), file, personal: personalKinds(fields) });
    }
  }
  const names = new Set(out.map((m) => m.name));
  return out.map((m) => ({ ...m, links: uniq(m.links.filter((l) => l !== m.name && names.has(l))) }));
}

/** The oldest system the app itself runs on. An extension may ask for a newer one, so the app's own settings win. */
function oldest(pbx: string, key: string): string | null {
  const sets = pbx.split("isa = XCBuildConfiguration").slice(1, 400).map((s) => s.slice(0, 8_000)).map((s) => ({
    v: new RegExp(`\\b${key} = "?([\\d.]{1,10})`).exec(s)?.[1],
    app: s.includes("ASSETCATALOG_COMPILER_APPICON_NAME"), project: !s.includes("PRODUCT_BUNDLE_IDENTIFIER"),
  })).filter((s): s is { v: string; app: boolean; project: boolean } => Boolean(s.v));
  const from = sets.some((s) => s.app) ? sets.filter((s) => s.app) : sets.some((s) => s.project) ? sets.filter((s) => s.project) : sets;
  return from.map((s) => s.v).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))[0] ?? null;
}

const identity = (url: string) => baseOf(url.replace(/\/$/, "").replace(/\.git$/, "")).toLowerCase();

function librariesOf(input: PlatformInput, pbxPath: string | undefined): { name: string; version: string | null; from: string }[] {
  const out: { name: string; version: string | null; from: string }[] = [];
  const pinned = new Map<string, string>();
  for (const [path, text] of input.files) {
    if (!ownCode(path)) continue;
    if (/(?:^|\/)Package\.resolved$/.test(path)) {
      for (const m of text.matchAll(/"(?:identity|package)" {0,4}: {0,4}"([^"\n]{1,120})"/g)) {
        const v = /"version" {0,4}: {0,4}"([\w.+-]{1,60})"/.exec(text.slice(m.index, m.index + 900))?.[1];
        if (v) pinned.set(m[1].toLowerCase(), v);
      }
    } else if (/(?:^|\/)Podfile\.lock$/.test(path)) {
      for (const m of text.matchAll(/^ {2}- "?([\w+/.-]{1,120})"? \(([\d][\w.-]{0,40})\)/gm)) pinned.set(m[1], m[2]);
    }
  }
  for (const [path, text] of input.files) {
    if (!ownCode(path)) continue;
    if (/(?:^|\/)Podfile$/.test(path)) for (const m of text.matchAll(/^[ \t]{0,40}pod {1,4}["']([\w+/.-]{1,120})["'](?: {0,4}, {0,4}["']([^"'\n]{1,60})["'])?/gm)) out.push({ name: m[1], version: pinned.get(m[1]) ?? versionIn(m[2]), from: path });
    else if (/(?:^|\/)Package\.swift$/.test(path)) for (const m of text.matchAll(/\.package\([^)\n]{0,120}\burl: {0,4}"([^"\n]{1,300})"([^)\n]{0,120})/g)) out.push({ name: identity(m[1]), version: pinned.get(identity(m[1])) ?? versionIn(m[2]), from: path });
    else if (path === pbxPath) {
      for (const m of text.matchAll(/\brepositoryURL = "?([^";\n]{1,300})"?;([^}]{0,400})/g)) {
        const id = identity(m[1]);
        out.push({ name: id, version: pinned.get(id) ?? versionIn(/\b(?:minimumVersion|version) = ([\d.]{1,30})/.exec(m[2])?.[1]), from: path });
      }
    }
  }
  return uniq(out, (l) => l.name);
}

/** Files the project lists by name that are not in the repository: keys and settings, left out on purpose. */
const HANDED_OVER = /(?:Secrets?|Keys?|Credentials|Config(?:uration)?|Environment|Env|GoogleService-Info)[\w-]*\.(?:swift|plist|xcconfig|json)$/i;
function missingFiles(input: PlatformInput, pbx: string, dir: string, app: string, firebase: boolean): PlatformFound["missing"] {
  const have = new Set(input.paths.map(baseOf));
  const folder = input.paths.some((p) => p.startsWith(`${join(dir, app)}/`)) ? join(dir, app) : dir;
  const names = uniq([...pbx.matchAll(/\bpath = "?([^";\n]{1,200})"?;/g)].map((m) => baseOf(m[1]))).filter((n) => HANDED_OVER.test(n) && !/^Pods-|^Generated\.|^capacitor\./.test(n) && !have.has(n));
  if (firebase && !names.includes("GoogleService-Info.plist") && !have.has("GoogleService-Info.plist")) names.push("GoogleService-Info.plist");
  return names.slice(0, 8).map((n) => {
    const s = stem(n).toLowerCase();
    const example = input.paths.find((p) => ownCode(p) && /example|sample|template/i.test(baseOf(p)) && baseOf(p).toLowerCase().startsWith(s));
    return {
      path: join(folder, n),
      what: n === "GoogleService-Info.plist" ? "Firebase settings for the iPhone app. Download it from the Firebase console, or ask for it"
        : `The Xcode project uses it and it is not in the repository.${example ? ` Start from ${example}` : " Ask for it"}`,
    };
  });
}

export function readApple(input: PlatformInput): PlatformFound | null {
  const projects = input.paths.filter((p) => p.endsWith(PROJECT) && ownCode(p) && !/(?:^|\/)Pods\.xcodeproj\//.test(p));
  const pbxPath = nearest(projects);
  const pkgPath = nearest(input.paths.filter((p) => /(?:^|\/)Package\.swift$/.test(p) && ownCode(p)));
  const madeBy = nearest(input.paths.filter((p) => ownCode(p) && (/(?:^|\/)project\.ya?ml$/.test(p) ? /^targets:/m.test(input.files.get(p) ?? "") : /(?:^|\/)Project\.swift$/.test(p))));
  // On its own, a Swift package further down is a part of something else and not the product.
  if (!pbxPath && !madeBy && pkgPath !== "Package.swift") return null;

  const out = nothing();
  const pbx = pbxPath ? input.files.get(pbxPath) ?? "" : "";
  const dir = pbxPath ? dirOf(dirOf(pbxPath)) : dirOf(madeBy ?? pkgPath ?? "");
  const app = pbxPath ? stem(dirOf(pbxPath)) : "";
  const swift = [...input.files].filter(([p]) => p.endsWith(".swift") && ownCode(p) && !/(?:^|\/)Package\.swift$/.test(p));
  const isMine = (p: string) => ownCode(p) && under(p, dir);
  const found = input.paths.filter(isMine);

  // ── What it is built with ──
  const manifest = pkgPath ? input.files.get(pkgPath) ?? "" : "";
  const spec = madeBy ? input.files.get(madeBy) ?? "" : "";
  const ios = oldest(pbx, "IPHONEOS_DEPLOYMENT_TARGET") ?? (/\biOS: {0,4}"?([\d.]{1,10})/.exec(spec)?.[1] ?? /\.iOS\(\.v([\d_]{1,8})\)/.exec(pbx ? "" : manifest)?.[1]?.replace("_", ".")) ?? null;
  const mac = oldest(pbx, "MACOSX_DEPLOYMENT_TARGET") ?? (/\bmacOS: {0,4}"?([\d.]{1,10})/.exec(spec)?.[1] ?? /\.macOS\(\.v([\d_]{1,8})\)/.exec(pbx ? "" : manifest)?.[1]?.replace("_", ".")) ?? null;
  const forIos = Boolean(ios);
  // Xcode writes a Mac version into some iPhone projects, so the project has to say it is for the Mac.
  const forMac = Boolean(mac) && (!pbx || /SDKROOT = macosx|SUPPORTED_PLATFORMS = "[^"\n]{0,200}macosx/.test(pbx));
  if (forIos) out.stack.push({ name: `iOS (${ios} or later)`, version: null, what: "Mobile platform" });
  if (forMac) out.stack.push({ name: `macOS (${mac} or later)`, version: null, what: "Desktop platform" });
  // The iPhone app can also be built for these, which is a choice made on the app itself.
  const appSets = pbx.split("isa = XCBuildConfiguration").slice(1, 400).filter((s) => s.slice(0, 8_000).includes("ASSETCATALOG_COMPILER_APPICON_NAME")).join("\n");
  if (forIos && !forMac && /\bSUPPORTS_MACCATALYST = YES\b/.test(appSets)) out.stack.push({ name: "macOS (the iPhone app, through Mac Catalyst)", version: null, what: "Desktop platform" });
  if (/\bSUPPORTED_PLATFORMS = "[^"\n]{0,200}\bxros\b/.test(appSets)) out.stack.push({ name: "visionOS", version: null, what: "Headset platform" });
  if (swift.length > 0) out.stack.push({ name: "Swift", version: /\bSWIFT_VERSION = "?([\d.]{1,8})/.exec(pbx)?.[1] ?? /swift-tools-version: ?([\d.]{1,8})/.exec(manifest.slice(0, 300))?.[1] ?? null, what: "Language" });
  if (swift.some(([, t]) => /^import SwiftUI\b/m.test(t))) out.stack.push({ name: "SwiftUI", version: null, what: "Interface" });
  if (swift.some(([, t]) => /^import UIKit\b/m.test(t) && /\bUI\w{0,40}ViewController\b/.test(t))) out.stack.push({ name: "UIKit", version: null, what: "Interface" });
  const libraries = librariesOf(input, pbxPath);
  out.libraries.push(...libraries.map((l) => ({ name: l.name, from: l.from })));
  for (const l of libraries) { const s = APPLE_LIBRARIES.find(([re]) => re.test(l.name)); if (s && !out.stack.some((x) => x.name === s[1])) out.stack.push({ name: s[1], version: l.version, what: s[2] }); }

  const uses = (re: RegExp, name: string, what: string) => { const f = swift.find(([, t]) => re.test(t)); if (f && !out.services.some((s) => s.name === name)) out.services.push({ name, what, because: f[0] }); };
  // Written in the code and not a library, so nothing in a package list shows it.
  uses(/^\s{0,8}import TelemetryDeck\b/m, "TelemetryDeck", "Product analytics");
  uses(/["/]api\.openai\.com\b/, "OpenAI", "AI models");
  uses(/["/.]deepl\.com\/v2\b/, "DeepL", "Translation");
  for (const [path, text] of input.files) {
    if (!path.endsWith(".entitlements") || !ownCode(path)) continue;
    const add = (key: string, name: string, what: string) => { if (text.includes(key) && !out.services.some((s) => s.name === name)) out.services.push({ name, what, because: `${baseOf(path)}` }); };
    add("com.apple.developer.applesignin", "Sign in with Apple", "Sign-in");
    add("aps-environment", "Apple push notifications", "Notifications");
    add("com.apple.developer.icloud-services", "iCloud", "Storage on the person's own Apple account");
    add("com.apple.developer.in-app-payments", "Apple Pay", "Payments");
  }

  // ── What it is made of ──
  out.screens = screensOf(swift);
  out.models = modelsOf(input, swift);
  for (const [path, text] of input.files) {
    if (!ownCode(path)) continue;
    if (/Info\.plist$/.test(path)) for (const m of text.matchAll(/<key>(NS\w{1,60}UsageDescription)<\/key>/g)) out.permissions.push(...permission(m[1], path));
  }
  if (pbxPath) for (const m of pbx.matchAll(/\bINFOPLIST_KEY_(NS\w{1,60}UsageDescription)\b/g)) out.permissions.push(...permission(m[1], pbxPath));

  const settings = new Settings();
  const listed = new Set<string>();
  for (const [path, text] of input.files) {
    if (!ownCode(path)) continue;
    if (path.endsWith(".xcconfig") || /\.xcconfig\.\w{1,12}$/.test(path)) for (const m of text.matchAll(/^[ \t]{0,20}([A-Z][A-Z0-9_]{2,80})[ \t]{0,20}=/gm)) listed.add(m[1]);
    else if (/Info\.plist$/.test(path)) { for (const m of text.matchAll(/<string>[^<$]{0,200}\$[({](\w{3,80})(?::[^<)}]{0,60})?[)}]/g)) if (!XCODE_SETS.test(m[1])) settings.add(m[1], "the build settings (.xcconfig)", path); }
    else if (path.endsWith(".swift")) for (const m of text.matchAll(/\bprocessInfo\.environment\["([A-Z][A-Z0-9_]{2,80})"\](?!\s{0,10}\?\?\s{0,10}(?!"")\S)/g)) settings.add(m[1], "the Xcode scheme", path);
  }
  out.settings = settings.list(listed);
  out.missing = pbxPath ? missingFiles(input, pbx, dir, app, libraries.some((l) => /^firebase/i.test(l.name)) && swift.some(([, t]) => t.includes("FirebaseApp.configure("))) : [];

  // ── Where to look first ──
  const main = swift.find(([, t]) => /^@main\b/m.test(t) && /\bstruct \w{1,80}(?:<[^>\n]{0,80}>)? {0,4}: {0,4}(?:SwiftUI\.)?App\b/.test(t)) ?? swift.find(([, t]) => /^(?:@main|@UIApplicationMain)\b/m.test(t));
  if (main) out.start.push({ path: main[0], why: "The app starts here" });
  const scene = swift.find(([p, t]) => /(?:^|\/)SceneDelegate\.swift$/.test(p) && /\brootViewController\b/.test(t));
  if (scene) out.start.push({ path: scene[0], why: "Chooses the first screen" });

  // ── How to run it ──
  const podfile = nearest(input.paths.filter((p) => /(?:^|\/)Podfile$/.test(p) && isMine(p)));
  const gemfile = nearest([...input.files].filter(([p, t]) => /(?:^|\/)Gemfile$/.test(p) && /["']cocoapods["']/.test(t)).map(([p]) => p));
  const said = input.files.get(".xcode-version")?.trim();
  if (pbxPath || madeBy) out.needs.push(`a Mac with Xcode${said && /^[\d.]{1,10}$/.test(said) ? ` ${said}` : ""}`);
  else out.needs.push("Swift, from Xcode or swift.org");
  if (!pbxPath && madeBy) out.install.push(/\.ya?ml$/.test(madeBy) ? { command: at(dir, "xcodegen generate"), what: "Makes the Xcode project. Needs XcodeGen" } : { command: at(dir, "tuist generate"), what: "Makes the Xcode project. Needs Tuist" });
  if (podfile) {
    out.needs.push("CocoaPods");
    if (gemfile) out.install.push({ command: at(dirOf(gemfile), "bundle install"), what: "Installs the right version of CocoaPods" });
    out.install.push({ command: at(dirOf(podfile), gemfile ? "bundle exec pod install" : "pod install"), what: "Installs the iPhone libraries" });
  }
  const example = found.find((p) => /\.xcconfig(?:\.\w{1,12})?$/.test(p) && /example|sample|template/i.test(baseOf(p)));
  if (example) {
    const real = baseOf(example).replace(/[._-]?(?:example|sample|template)/i, "");
    if (/\w\.xcconfig$/.test(real) && !input.paths.includes(join(dirOf(example), real))) {
      out.setup.push({ command: `cp ${sh(example)} ${sh(join(dirOf(example), real))}`, what: "Makes your settings file. Ask for the values" });
      out.missing = out.missing.filter((m) => baseOf(m.path) !== real);
    }
  }
  if (pbxPath) {
    const spaces = found.filter((p) => p.endsWith(".xcworkspace/contents.xcworkspacedata") && !p.includes(".xcodeproj/")).map(dirOf);
    const named = podfile ? /^[ \t]{0,8}workspace {1,4}["']([^"'\n]{1,120})["']/m.exec(input.files.get(podfile) ?? "")?.[1] : undefined;
    const workspace = nearest(spaces) ?? (podfile ? join(dirOf(podfile), named ? `${named.replace(/\.xcworkspace$/, "")}.xcworkspace` : `${app}.xcworkspace`) : undefined);
    const open = workspace ?? dirOf(pbxPath);
    out.run.push({ command: `open ${sh(open)}`, what: `Opens it in Xcode. Choose a ${forIos ? "simulator" : "target"} and press Run${workspace ? `. Use this, not ${app}.xcodeproj` : ""}` });
    out.tests = input.paths.some((p) => /(?:^|\/)[\w-]*Tests?\/.{0,300}\.(?:swift|m)$/.test(p) && under(p, dir));
    const schemes = input.paths.filter((p) => under(p, dir) && p.endsWith(".xcscheme") && !p.includes("/Pods/"));
    // A scheme with no tests in it refuses to run any. The tests may be in the app's own packages, each with a scheme.
    const empty = (p: string) => { const t = input.files.get(p) ?? ""; return t.includes("<TestAction") && !t.includes("<TestableReference"); };
    const testing = uniq(schemes.filter((p) => !empty(p)).map(stem));
    const scheme = testing.find((s) => s === app) ?? testing[0];
    const more = !testing.includes(app) && input.files.has(schemes[0] ?? "") ? testing.filter((s) => s !== scheme).slice(0, 8) : [];
    if (out.tests && schemes.length > 0 && !scheme) {
      out.other.push({ command: `open ${sh(open)}`, what: "Runs the tests: add them to a scheme first, because none has any, then press Command-U" });
    } else if (out.tests) {
      out.other.push(scheme
        ? { command: `xcodebuild test ${workspace ? "-workspace" : "-project"} ${sh(open)} -scheme ${sh(scheme)}${forIos ? " -destination 'platform=iOS Simulator,name=iPhone 16'" : ""}`, what: `Runs the tests${forIos ? ". Name a simulator you have" : ""}. ${more.length ? `There are more in ${more.join(", ")}` : "Or press Command-U in Xcode"}` }
        : { command: `open ${sh(open)}`, what: "Runs the tests: press Command-U once it is open" });
    }
  } else if (madeBy) {
    out.run.push({ command: at(dir, "xed ."), what: "Opens it in Xcode. Choose a target and press Run" });
  } else if (pkgPath) {
    out.run.push(/\.executableTarget\(/.test(manifest) ? { command: at(dir, "swift run"), what: "Runs it on your machine" } : { command: at(dir, "swift build"), what: "Builds it" });
    out.tests = /\.testTarget\(/.test(manifest);
    if (out.tests) out.other.push({ command: at(dir, "swift test"), what: "Runs the tests" });
  }
  const objc = input.paths.filter((p) => /\.mm?$/.test(p) && isMine(p)).length;
  if (objc > swift.length) out.unread = "the screens this app writes in Objective-C";
  else if (main && out.screens.length === 0) out.unread = NO_SCREENS;
  return out;
}

/** The main building blocks, by pod or package name. */
const APPLE_LIBRARIES: [RegExp, string, string][] = [
  [/^(?:swift-composable-architecture|ComposableArchitecture)$/i, "Composable Architecture", "App structure"],
  [/^(?:Alamofire)$/i, "Alamofire", "Calling the API"],
  [/^(?:Moya)$/i, "Moya", "Calling the API"],
  [/^(?:apollo-ios|Apollo)$/i, "Apollo", "API"],
  [/^(?:RxSwift)$/i, "RxSwift", "App structure"],
  [/^(?:SnapKit)$/i, "SnapKit", "Interface"],
  [/^Kingfisher$/i, "Kingfisher", "Loading pictures"],
  [/^SDWebImage$/i, "SDWebImage", "Loading pictures"],
  [/^Nuke$/i, "Nuke", "Loading pictures"],
  [/^(?:lottie-(?:ios|spm)|lottie)$/i, "Lottie", "Interface"],
  [/^(?:RealmSwift|realm-swift|Realm)$/i, "Realm", "Data on the device"],
  [/^(?:GRDB\.swift|GRDB)$/i, "GRDB", "Data on the device"],
  [/^(?:vapor)$/i, "Vapor", "Server"],
];
