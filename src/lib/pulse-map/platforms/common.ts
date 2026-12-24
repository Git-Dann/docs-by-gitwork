/**
 * What every platform reader shares: the shape each one answers in, and the few bounded ways they
 * read a stranger's code. Every pattern in this folder is linear: no repeat inside a repeat, and a
 * limit on anything that could run on.
 */
import type { MapFile, MapJob, MapModel, MapPermission, MapRoute, MapSetting, ProductMap } from "@/types/pulse-map";

export type Command = { command: string; what: string };

export interface PlatformInput {
  paths: readonly string[];
  files: ReadonlyMap<string, string>;
}

/** What one platform adds to the map. Anything it could not prove is left out. */
export interface PlatformFound {
  stack: ProductMap["stack"];
  /** Library names as their own package manager writes them, for `APP_SERVICE_RULES`. */
  libraries: { name: string; from: string }[];
  services: { name: string; what: string; because: string }[];
  screens: MapRoute[];
  /** Named by address, like a website's pages, so they group the same way. */
  addressed?: boolean;
  api: MapRoute[];
  models: MapModel[];
  jobs: MapJob[];
  settings: MapSetting[];
  /** Files it needs that are not in the repository. */
  missing: MapFile[];
  permissions: MapPermission[];
  start: ProductMap["start"];
  needs: string[];
  install: Command[];
  setup: Command[];
  run: Command[];
  other: Command[];
  tests: boolean;
  about: string | null;
  apps: ProductMap["apps"];
  /** What this platform has that Pulse does not read, in words that finish "Pulse does not read …". */
  unread: string | null;
}

/** An app always has a screen, so finding none means Pulse could not see them and not that there are none. */
export const NO_SCREENS = "how this app draws its screens";

export const nothing = (): PlatformFound => ({
  stack: [], libraries: [], services: [], screens: [], api: [], models: [], jobs: [], settings: [], missing: [], permissions: [],
  start: [], needs: [], install: [], setup: [], run: [], other: [], tests: false, about: null, apps: [], unread: null,
});

/** Libraries and what a build makes: never the product's own code. */
export const MADE_OR_BORROWED = /(?:^|\/)(?:node_modules|vendor|Pods|Carthage|\.build|DerivedData|\.dart_tool|\.gradle|\.symlinks|ephemeral|build|dist|out|third_party|wp-admin|wp-includes)\/|\.(?:g|freezed|gr|mocks)\.dart$|\.(?:pb|generated)\.(?:swift|kt|dart)$|(?:^|\/)GeneratedPluginRegistrant\.\w+$/;
const TEST_FOLDER = /(?:^|\/)(?:[\w-]*Tests?|androidTest|tests?|integration_test|e2e|__tests__|__mocks__|Preview Content|fixtures|examples?|samples?)\//;

/** The product's own source. A Java or Kotlin package may be called `example`, so only what comes before it is looked at. */
export function ownCode(path: string): boolean {
  if (MADE_OR_BORROWED.test(path)) return false;
  const before = /(?:^|\/)src\/\w{1,40}\/(?:java|kotlin)\//.exec(path);
  return !TEST_FOLDER.test(before ? path.slice(0, before.index + before[0].length) : path);
}

export const dirOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const stem = (path: string) => baseOf(path).replace(/\.[^.]{1,20}$/, "");
export const join = (...parts: string[]) => parts.filter(Boolean).join("/");
export const under = (path: string, dir: string) => dir === "" || path.startsWith(`${dir}/`);
/** The one nearest the top of the repository. */
export const nearest = (paths: readonly string[]) => [...paths].sort((a, b) => a.split("/").length - b.split("/").length || a.length - b.length || a.localeCompare(b))[0] as string | undefined;

/** A path or name out of a repository, safe to paste into a shell. */
export const sh = (s: string) => (/^[\w./@:+,=-]+$/.test(s) ? s : `'${s.replace(/['\u0000-\u001f]/g, "")}'`);
/** `cd ios && pod install`, or just the command at the top. */
export const at = (dir: string, command: string) => (dir ? `cd ${sh(dir)} && ${command}` : command);

export const uniq = <T>(list: readonly T[], key: (t: T) => string = String): T[] => {
  const seen = new Set<string>();
  return list.filter((t) => { const k = key(t); return !seen.has(k) && Boolean(seen.add(k)); });
};

/** What is between the bracket at `open` and its partner, up to a limit. */
export function inside(text: string, open: number, max = 20_000): string {
  const a = text[open];
  const b = a === "{" ? "}" : a === "[" ? "]" : ")";
  let depth = 0;
  const end = Math.min(text.length, open + max);
  for (let i = open; i < end; i++) {
    if (text[i] === a) depth++;
    else if (text[i] === b && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1, end);
}

/** Each match of a pattern that ends on `{`, with what the braces hold. Carries on after them, so a file is read once however many there are. */
export function blocks(text: string, pattern: RegExp, max = 20_000): { match: RegExpExecArray; body: string }[] {
  const re = new RegExp(pattern.source, pattern.flags);
  const out: { match: RegExpExecArray; body: string }[] = [];
  for (let match = re.exec(text); match; match = re.exec(text)) {
    const open = match.index + match[0].length - 1;
    const body = inside(text, open, max);
    out.push({ match, body });
    re.lastIndex = open + 1 + body.length;
  }
  return out;
}

/** XML without its comments. By hand, so a file of nothing but `<!--` costs one pass. */
export function withoutXmlComments(text: string): string {
  let out = "";
  let from = 0;
  for (;;) {
    const start = text.indexOf("<!--", from);
    if (start < 0) return out + text.slice(from);
    out += text.slice(from, start);
    const end = text.indexOf("-->", start + 4);
    if (end < 0) return out;
    from = end + 3;
  }
}

export const versionIn = (s: string | undefined | null) => /\d+(?:\.\d+){0,3}/.exec((s ?? "").slice(0, 200))?.[0] ?? null;

/** Folders that say how the code is arranged, not what the screens in them are for. */
const ARRANGEMENT = /^(?:views?|screens?|pages?|ui|sources?|src|main|java|kotlin|lib|libs|apps?|modules?|presentation|features?|scenes?|controllers?|viewcontrollers?|view_?controllers?|components?|containers?|navigation|routes?|routing|router|common|core|shared|classes|swift|ios|android|mobile|packages|base|widgets?|activit(?:y|ies)|fragments?|compose|com|org|net|io|co|uk|dev)$/i;
/** A small app reads best as one list. A bigger one is split by the folder each feature lives in. */
export function screenAreas(all: readonly MapRoute[]): (route: MapRoute) => string {
  if (all.length <= 12) return () => "All screens";
  // What every one of them sits inside is the project's own folder, so it tells them apart from nothing.
  const dirs = all.map((r) => dirOf(r.file).split("/"));
  let same = 0;
  while (same < dirs[0].length && dirs.every((d) => d[same] === dirs[0][same])) same++;
  return (route) => dirOf(route.file).split("/").slice(same).reverse().find((d) => d && !ARRANGEMENT.test(d)) ?? "The rest";
}

/** File by the name of the type it is called after, for a language where the two match. */
export function byStem(paths: readonly string[], ext: RegExp): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of paths) if (ext.test(p) && ownCode(p) && !out.has(stem(p))) out.set(stem(p), p);
  return out;
}

/** One setting per name, with every file that reads it. */
export class Settings {
  private readonly by = new Map<string, { how: string; files: Set<string>; documented: boolean }>();
  add(name: string, how: string, file: string) {
    const had = this.by.get(name) ?? { how, files: new Set<string>(), documented: false };
    had.files.add(file);
    if (this.by.size < 200 || this.by.has(name)) this.by.set(name, had);
  }
  list(listed: ReadonlySet<string> = new Set()): MapSetting[] {
    return [...this.by].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, s]) => ({ name, documented: listed.has(name), inBrowser: false, files: [...s.files].slice(0, 3), how: s.how }));
  }
}

const PERMISSION_WORDS: [RegExp, string][] = [
  [/CAMERA|NSCamera/i, "Camera"],
  [/RECORD_AUDIO|NSMicrophone/i, "Microphone"],
  [/NSPhotoLibrary|READ_MEDIA_(?:IMAGES|VIDEO|VISUAL)/i, "Photos"],
  [/LOCATION|NSLocation/i, "Location"],
  [/CONTACTS|NSContacts/i, "Contacts"],
  [/CALENDAR|NSCalendars/i, "Calendar"],
  [/NSReminders/i, "Reminders"],
  [/POST_NOTIFICATIONS/, "Notifications"],
  [/BLUETOOTH|NSBluetooth/i, "Bluetooth"],
  [/BIOMETRIC|FINGERPRINT|NSFaceID/i, "Face or fingerprint"],
  [/HEALTH|NSHealth/i, "Health data"],
  [/NSUserTracking|\.AD_ID$/, "Tracking for adverts"],
  [/NSMotion|ACTIVITY_RECOGNITION|BODY_SENSORS/i, "Movement"],
  [/NSSpeech/i, "Speech recognition"],
  [/NSLocalNetwork/i, "Devices on the same network"],
  [/_SMS$/, "Text messages"],
  [/CALL_PHONE|READ_PHONE|CALL_LOG/, "Phone calls"],
  [/(?:READ|WRITE|MANAGE)_EXTERNAL_STORAGE/, "Files"],
];
/** What a person is asked to allow. One nobody is asked about, like the internet, has no words here. */
export function permission(key: string, file: string): MapPermission[] {
  const name = PERMISSION_WORDS.find(([re]) => re.test(key))?.[1];
  return name ? [{ name, file }] : [];
}
