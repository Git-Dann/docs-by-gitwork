/**
 * Everything that is not a website in JavaScript: phone apps, and the servers whose commands and
 * data have to be read their own way. Each reader answers only for what it recognises, and this puts
 * their answers together. Pure, so it runs the same from a checkout or a sample.
 */
import type { MapRoute } from "@/types/pulse-map";
import { readAndroid } from "./android";
import { readApple } from "./apple";
import { baseOf, dirOf, join, under, uniq, type PlatformFound, type PlatformInput } from "./common";
import { readFlutter } from "./flutter";
import { readLaravel, readWordPress } from "./php";
import { reactNativeApps, readCapacitor, readReactNative, type NodePackage } from "./react-native";
import { readGo, readPythonServer, readRails, readSpring } from "./servers";

export interface Platforms {
  found: PlatformFound[];
  /** Folders whose package.json is a React Native app, so "start" means the bundler and not a website. */
  bundled: string[];
  /** A PHP or Ruby site, whose package.json only builds its styles and scripts. */
  assets: boolean;
  /** One of its commands already runs those too. */
  runsAssets: boolean;
  /** Its server commands are here, so the general Python ones are not needed. */
  python: boolean;
  screens: MapRoute[];
  addressed: MapRoute[];
}

const only = (input: PlatformInput, keep: (path: string) => boolean): PlatformInput => ({ paths: input.paths.filter(keep), files: new Map([...input.files].filter(([p]) => keep(p))) });

export function readPlatforms(input: PlatformInput, pkgs: readonly NodePackage[], call: (dir: string, script: string) => string): Platforms {
  const found: PlatformFound[] = [];
  const add = (f: PlatformFound | null) => { if (f) found.push(f); return f; };
  const flutter = add(readFlutter(input));
  const native = reactNativeApps(input, pkgs);
  for (const p of native) add(readReactNative(input, p, (s) => call(p.dir, s)));
  const wrapped = pkgs.filter((p) => input.paths.some((x) => dirOf(x) === p.dir && /^capacitor\.config\.(?:json|[jt]s)$/.test(baseOf(x))));
  for (const p of wrapped) add(readCapacitor(input, p));

  // Flutter, React Native and Capacitor each keep an Xcode and a Gradle project of their own. Those are
  // read for versions, permissions and keys, and not for screens or commands, which are the framework's.
  const flutterDirs = flutter ? input.paths.filter((p) => baseOf(p) === "pubspec.yaml").map(dirOf) : [];
  const shells = [...native.map((p) => p.dir), ...wrapped.map((p) => p.dir), ...flutterDirs]
    .flatMap((d) => ["ios", "android", "macos"].map((x) => join(d, x)));
  const inShell = (p: string) => shells.some((s) => under(p, s));
  if (shells.length) {
    const shell = only(input, inShell);
    for (const f of [readApple(shell), readAndroid(shell)]) {
      if (f) found.push({ ...f, stack: f.stack.filter((s) => s.what === "Mobile platform"), screens: [], models: [], start: [], needs: [], install: [], setup: [], run: [], other: [], tests: false, apps: [], unread: null });
    }
  }
  const rest = shells.length ? only(input, (p) => !inShell(p)) : input;
  add(readApple(rest));
  add(readAndroid(rest));
  const laravel = add(readLaravel(input));
  const wordpress = laravel ? null : add(readWordPress(input));
  const rails = add(readRails(input));
  const python = add(readPythonServer(input));
  add(readSpring(rest));
  add(readGo(input));

  return {
    found, bundled: native.map((p) => p.dir), python: Boolean(python),
    assets: Boolean(laravel ?? wordpress ?? rails),
    runsAssets: [laravel, rails].some((f) => f?.run.some((r) => /composer run dev$|bin\/dev$/.test(r.command))),
    screens: uniq(found.filter((f) => !f.addressed).flatMap((f) => f.screens), (r) => `${r.path} ${r.file}`),
    addressed: uniq(found.filter((f) => f.addressed).flatMap((f) => f.screens), (r) => `${r.path} ${r.file}`),
  };
}
