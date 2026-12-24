import { describe, expect, it } from "vitest";
import type { RepoSnapshot } from "../native-mobile";
import { evaluateAndroidChecks } from "../android-app";
import { evaluateAndroidExtendedChecks } from "../android-app-extended";
import { evaluateBackendServiceChecks } from "../backend-service";
import { evaluateChromeExtensionChecks } from "../chrome-extension";
import { evaluateExtensionExtendedChecks } from "../chrome-extension-extended";
import { evaluateCrossPlatformExtendedChecks } from "../cross-platform-extended";
import { evaluateDesktopChecks } from "../desktop-app";
import { evaluateDesktopExtendedChecks } from "../desktop-app-extended";
import { evaluateFlutterChecks } from "../flutter-app";
import { evaluateIosChecks } from "../ios-app";
import { evaluateIosExtendedChecks } from "../ios-app-extended";
import { evaluateReactNativeChecks } from "../react-native-app";
import type { PulseScanCheckInput } from "@/types/pulse";

// Two-sided tests for the December 2026 accuracy pass over the app families: the healthy app
// that used to be accused, and the faulty one that must still be caught.

function snap(files: Record<string, string>, extraPaths: string[] = []): RepoSnapshot {
  return {
    owner: "o",
    repo: "r",
    paths: [...Object.keys(files), ...extraPaths],
    files: new Map(Object.entries(files)),
    truncated: false,
    accessible: true,
  } as unknown as RepoSnapshot;
}
const pick = (checks: PulseScanCheckInput[], key: string) => checks.find((c) => c.checkKey === key);

const MANIFEST = "app/src/main/AndroidManifest.xml";
const perm = (p: string, attrs = "") => `<uses-permission android:name="android.permission.${p}"${attrs}/>`;

describe("Android", () => {
  const android = (files: Record<string, string>, key: string, extra: string[] = []) => pick(evaluateAndroidChecks(snap(files, extra)), key);
  const sdk = (n: number) => ({ "app/build.gradle": `android { targetSdk = ${n} }` });
  const LAUNCH = `<activity android:name=".Main"><intent-filter><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity>`;

  it("holds phone apps to 36 and watch and TV apps to their own lower floor", () => {
    const key = "android_target_sdk_current";
    expect(android(sdk(36), key)?.status).toBe("PASS");
    expect(android(sdk(35), key)?.status).toBe("FAIL");
    const watch = `<uses-feature android:name="android.hardware.type.watch"/>${LAUNCH}`;
    expect(android({ ...sdk(35), [MANIFEST]: watch }, key)?.status).toBe("PASS");
    expect(android({ ...sdk(34), [MANIFEST]: watch }, key)?.status).toBe("FAIL");
    expect(android({ ...sdk(34), [MANIFEST]: `<uses-feature android:name="android.software.leanback"/>` }, key)?.status).toBe("PASS");
    // A phone app that can also run on a TV is a phone app.
    expect(android({ ...sdk(35), [MANIFEST]: `<uses-feature android:name="android.software.leanback" android:required="false"/>` }, key)?.status).toBe("FAIL");
    // A phone app and a watch app in one repository: which one is at 35 is not known.
    expect(android({ ...sdk(35), [MANIFEST]: LAUNCH, "wear/src/main/AndroidManifest.xml": watch }, key)?.status).toBe("INCONCLUSIVE");
  });

  it("does not warn about a permission the app uses, removes or only needs on old phones", () => {
    const key = "android_sensitive_permissions";
    const camera = { "app/src/main/java/A.kt": "launcher.launch(Manifest.permission.RECORD_AUDIO)" };
    expect(android({ [MANIFEST]: perm("RECORD_AUDIO"), ...camera }, key)?.status).toBe("PASS");
    expect(android({ [MANIFEST]: perm("READ_CONTACTS", ` tools:node="remove"`), ...camera }, key)).toBeUndefined();
    expect(android({ [MANIFEST]: perm("READ_EXTERNAL_STORAGE", ` android:maxSdkVersion="32"`), ...camera }, key)).toBeUndefined();
  });
  it("still warns about one nothing uses, and about those Play wants declared", () => {
    const key = "android_sensitive_permissions";
    const src = { "app/src/main/java/A.kt": "class A" };
    expect(android({ [MANIFEST]: perm("READ_CONTACTS"), ...src }, key)?.status).toBe("WARN");
    expect(android({ [MANIFEST]: perm("READ_SMS"), "app/src/main/java/A.kt": "Manifest.permission.READ_SMS" }, key)?.status).toBe("WARN");
    const unread = Array.from({ length: 30 }, (_, i) => `app/src/main/java/B${i}.kt`);
    expect(android({ [MANIFEST]: perm("READ_CONTACTS"), ...src }, key, unread)?.status).toBe("INCONCLUSIVE");
  });

  it("task hijacking: minSdk 30 settles it, singleTask does not", () => {
    const key = "android_task_hijacking";
    const single = LAUNCH.replace(`".Main"`, `".Main" android:launchMode="singleTask"`);
    expect(android({ [MANIFEST]: LAUNCH, "app/build.gradle": "android { minSdk = 30\n targetSdk = 36 }" }, key)?.status).toBe("PASS");
    expect(android({ [MANIFEST]: single, "app/build.gradle": "android { minSdk = 24\n targetSdk = 36 }" }, key)?.status).toBe("WARN");
  });

  it("says a PendingIntent without a flag crashes at run time, not at build time", () => {
    const c = pick(evaluateAndroidExtendedChecks(snap({ "app/src/main/java/A.kt": "val p = PendingIntent.getActivity(this, 0, i, 0)" })), "android_x_pending_intent_mutable");
    expect(c?.status).toBe("FAIL");
    expect(c?.detail).toMatch(/IllegalArgumentException/);
    expect(c?.detail).not.toMatch(/fails to build/);
  });
});

describe("iOS", () => {
  const xi = (swift: string, key: string) => pick(evaluateIosExtendedChecks(snap({ "App/A.swift": swift })), key);
  const ios = (files: Record<string, string>, key: string) => pick(evaluateIosChecks(snap(files)), key);
  const pbx = (v: string) => ({ "App.xcodeproj/project.pbxproj": `IPHONEOS_DEPLOYMENT_TARGET = ${v};`, "App/A.swift": "import SwiftUI" });

  it("ios_x_data_protection: reading a file is not writing one", () => {
    expect(xi(`let d = try Data(contentsOf: url)`, "ios_x_data_protection")?.status).toBe("SKIPPED");
    expect(xi(`try data.write(to: url)`, "ios_x_data_protection")?.status).toBe("WARN");
  });

  it("ios_x_main_thread_io: only a blocking network request counts", () => {
    const key = "ios_x_main_thread_io";
    for (const ok of [
      `let d = try Data(contentsOf: URL(fileURLWithPath: path))`,
      `await semaphore.wait()`,
      `DispatchQueue.global(qos: .utility).async { let d = try? Data(contentsOf: URL(string: s)!) }`,
      `queue.sync { }\nsemaphore.wait()`,
    ]) expect(xi(ok, key)?.status, ok).toBe("PASS");
    for (const bad of [
      `let d = try! Data(contentsOf: URL(string: "https://a.dev")!)`,
      `URLSession.shared.dataTask(with: r) { _, _, _ in semaphore.signal() }.resume()\nsemaphore.wait()`,
    ]) expect(xi(bad, key)?.status, bad).toBe("WARN");
  });

  it("ios_offline_cache_fallback: a local store counts, waiting for a connection does not", () => {
    const key = "ios_offline_cache_fallback";
    expect(ios({ "App/A.swift": "import SwiftData\nimport Foundation" }, key)?.status).toBe("PASS");
    expect(ios({ "App/A.swift": "let c = NSPersistentContainer(name: \"A\")" }, key)?.status).toBe("PASS");
    expect(ios({ "App/A.swift": "config.waitsForConnectivity = true\nURLSession.shared.dataTask(with: r)" }, key)?.status).toBe("WARN");
  });

  it("the two deployment-target checks agree on iOS 15", () => {
    for (const [v, status] of [["15.0", "PASS"], ["14.0", "WARN"]] as const) {
      expect(ios(pbx(v), "ios_deployment_target")?.status).toBe(status);
      expect(pick(evaluateIosExtendedChecks(snap(pbx(v))), "ios_x_deployment_target")?.status).toBe(status);
    }
    expect(ios(pbx("12.0"), "ios_deployment_target")?.status).toBe("FAIL");
  });

  it("ios_cert_pinning reads NSPinnedDomains", () => {
    const src = { "App/A.swift": "URLSession.shared" };
    expect(ios({ ...src, "App/Info.plist": "<key>NSAppTransportSecurity</key><dict><key>NSPinnedDomains</key><dict/></dict>" }, "ios_cert_pinning")?.status).toBe("PASS");
    expect(ios({ ...src, "App/Info.plist": "<dict/>" }, "ios_cert_pinning")?.status).toBe("WARN");
  });
});

describe("Flutter", () => {
  const app = (files: Record<string, string>) => snap({ "lib/main.dart": "void main() {}", ...files });
  const fl = (files: Record<string, string>, key: string) => pick(evaluateFlutterChecks(app(files)), key);
  const xp = (files: Record<string, string>, key: string) => pick(evaluateCrossPlatformExtendedChecks(app(files), "flutter"), key);
  const INHERIT = { "android/app/build.gradle.kts": "android { defaultConfig { targetSdk = flutter.targetSdkVersion } }" };

  it("flutter_target_sdk resolves the version Flutter supplies", () => {
    const key = "flutter_target_sdk";
    expect(fl({ ...INHERIT, ".fvmrc": `{"flutter":"3.50.0"}` }, key)?.status).toBe("PASS");
    expect(fl({ ...INHERIT, "pubspec.yaml": `name: a\nenvironment:\n  sdk: ^3.9.0\n  flutter: ">=3.35.0"\n` }, key)?.status).toBe("PASS");
    expect(fl({ ...INHERIT, ".fvmrc": `{"flutter":"3.29.0"}` }, key)?.status).toBe("FAIL");
    // The oldest version allowed is not the version used.
    expect(fl({ ...INHERIT, "pubspec.yaml": `name: a\nenvironment:\n  sdk: ^3.5.0\n  flutter: ">=3.24.0"\n` }, key)?.status).toBe("INCONCLUSIVE");
    expect(fl(INHERIT, key)?.status).toBe("INCONCLUSIVE");
    expect(fl({ "android/app/build.gradle": "targetSdk 33" }, key)?.status).toBe("FAIL");
  });

  it("flutter_sdk_currency counts stable releases, not minor numbers", () => {
    const at = (v: string) => fl({ ".fvmrc": `{"flutter":"${v}"}` }, "flutter_sdk_currency")?.status;
    expect(at("3.50.2")).toBe("PASS");
    expect(at("3.44.0")).toBe("PASS");
    expect(at("3.38.1")).toBe("WARN");
    expect(at("2.10.5")).toBe("WARN");
  });

  it("flutter_release_logging: log() does nothing in release, print() does", () => {
    const many = (l: string) => ({ "lib/main.dart": Array.from({ length: 14 }, () => l).join("\n") });
    expect(fl(many("  log('x');"), "flutter_release_logging")?.status).toBe("PASS");
    expect(fl(many("  print('x');"), "flutter_release_logging")?.status).toBe("FAIL");
  });

  const PLIST = (keys: string[]) => ({ "ios/Runner/Info.plist": keys.map((k) => `<key>NS${k}UsageDescription</key><string>x</string>`).join("") });
  const AM = (perms: string[]) => ({ "android/app/src/main/AndroidManifest.xml": `<manifest>${perms.map((p) => perm(p)).join("")}</manifest>` });
  it("xp_platform_parity_permissions looks for a missing iOS description, not a count", () => {
    const key = "xp_platform_parity_permissions";
    // Six ordinary Android permissions with no iOS counterpart; an iOS photo picker with none on Android.
    expect(xp({ ...PLIST(["PhotoLibrary", "Camera"]), ...AM(["INTERNET", "VIBRATE", "WAKE_LOCK", "ACCESS_NETWORK_STATE", "POST_NOTIFICATIONS", "FOREGROUND_SERVICE", "RECEIVE_BOOT_COMPLETED"]) }, key)?.status).toBe("PASS");
    const c = xp({ ...PLIST(["PhotoLibrary"]), ...AM(["RECORD_AUDIO"]) }, key);
    expect(c?.status).toBe("WARN");
    expect(c?.detail).toMatch(/microphone/);
  });

  it("xp_platform_parity_version ignores Flutter's own framework plist", () => {
    const key = "xp_platform_parity_version";
    const v = (n: string) => `<key>CFBundleShortVersionString</key><string>${n}</string>`;
    const files = { "pubspec.yaml": "name: a\nversion: 2.4.0+7\n", "ios/Flutter/AppFrameworkInfo.plist": v("1.0") };
    expect(xp({ ...files, "ios/Runner/Info.plist": `<key>CFBundleShortVersionString</key><string>$(FLUTTER_BUILD_NAME)</string>` }, key)?.status).toBe("SKIPPED");
    expect(xp({ ...files, "ios/Runner/Info.plist": v("2.4.0") }, key)?.status).toBe("PASS");
    expect(xp({ ...files, "ios/Runner/Info.plist": v("2.1.0") }, key)?.status).toBe("WARN");
  });

  it("xp_ota_rollback does not warn about a rollback done from Shorebird's console", () => {
    expect(xp({ "shorebird.yaml": "app_id: x", "pubspec.yaml": "name: a\ndependencies:\n  shorebird_code_push: ^2.0.0\n" }, "xp_ota_rollback")?.status).toBe("SKIPPED");
  });

  it("xp_dependency_maintenance: only a bound from before null safety blocks Dart 3", () => {
    const at = (sdk: string) => xp({ "pubspec.yaml": `name: a\nenvironment:\n  sdk: ${sdk}\n` }, "xp_dependency_maintenance")?.status;
    expect(at(`">=2.17.0 <4.0.0"`)).toBe("PASS");
    expect(at(`">=2.12.0 <3.0.0"`)).toBe("PASS");
    expect(at(`"^3.9.0"`)).toBe("PASS");
    expect(at(`">=2.7.0 <3.0.0"`)).toBe("WARN");
    expect(at(`'>=2.10.0 <3.0.0'`)).toBe("WARN");
  });
});

describe("React Native", () => {
  const link = (line: string) => pick(evaluateReactNativeChecks(snap({
    "package.json": `{"dependencies":{"react-native":"0.89.0"}}`,
    "src/links.ts": `Linking.addEventListener("url", open);\n${line}`,
  })), "rn_deeplink_credentials")?.status;
  it("an API address with a token parameter is not a deep link", () => {
    expect(link("const u = `https://api.acme.dev/files?token=${t}`;")).toBe("PASS");
    expect(link("const u = `${API}/files?token=${t}`;")).toBe("PASS");
  });
  it("still fails a token in the app's own scheme", () => {
    expect(link("const u = `acme://login?token=${t}`;")).toBe("FAIL");
    expect(link(`const u = Linking.createURL("login", { queryParams: { token: t } });`)).toBe("FAIL");
  });
});

describe("Backend services", () => {
  const svc = (files: Record<string, string>, key: string) => pick(evaluateBackendServiceChecks(snap(files)), key);
  it("svc_spring_h2_console reads nested YAML, and ignores a comment", () => {
    const yml = (t: string) => svc({ "pom.xml": "<project/>", "src/main/resources/application.yml": t }, "svc_spring_h2_console")?.status;
    expect(yml("spring:\n  h2:\n    console:\n      enabled: true\n")).toBe("FAIL");
    expect(yml("spring:\n  h2:\n    console:\n      enabled: false\n")).toBe("PASS");
    expect(yml("# spring.h2.console.enabled: true\nserver:\n  port: 80\n")).toBe("PASS");
    expect(svc({ "pom.xml": "<project/>", "src/main/resources/application.properties": "spring.h2.console.enabled=true" }, "svc_spring_h2_console")?.status).toBe("FAIL");
  });
  it("svc_rails_eager_load reads live lines only and makes no thread-safety claim", () => {
    const rb = (t: string) => svc({ Gemfile: `gem "rails"`, "config/environments/production.rb": t }, "svc_rails_eager_load");
    expect(rb("config.eager_load = true")?.status).toBe("PASS");
    expect(rb("# config.eager_load = true")?.status).toBe("WARN");
    expect(rb("config.eager_load = false")?.detail).not.toMatch(/thread-safe/);
  });
});

describe("Desktop and browser extensions", () => {
  const dx = (main: string, key: string) => pick(evaluateDesktopExtendedChecks(snap({ "package.json": `{"devDependencies":{"electron":"^45.0.0"}}`, "src/main.ts": main }), "electron"), key)?.status;
  it("electron: 43 to 45 are supported and 42 is not", () => {
    const at = (v: string) => pick(evaluateDesktopChecks(snap({ "package.json": `{"devDependencies":{"electron":"${v}"}}`, "src/main.ts": "x" }), "electron"), "electron_version_supported")?.status;
    expect(at("^43.1.0")).toBe("PASS");
    expect(at("^42.0.0")).toBe("FAIL");
  });
  it("electron: switching the remote module off is not using it", () => {
    expect(dx("new BrowserWindow({ webPreferences: { enableRemoteModule: false } })", "desk_x_remote_module")).toBe("PASS");
    expect(dx("new BrowserWindow({ webPreferences: { enableRemoteModule: true } })", "desk_x_remote_module")).toBe("FAIL");
  });
  it("electron: a handler for the removed new-window event is no guard", () => {
    expect(dx(`w.webContents.on("new-window", (e) => e.preventDefault())`, "desk_x_new_window_guard")).toBe("WARN");
    expect(dx(`w.webContents.setWindowOpenHandler(() => ({ action: "deny" }))`, "desk_x_new_window_guard")).toBe("PASS");
  });
  const mv3 = (o: Record<string, unknown>) => JSON.stringify({ manifest_version: 3, name: "A", version: "1.0.0", ...o });
  it("extension: watching requests is allowed, blocking them is not", () => {
    const at = (permissions: string[]) => pick(evaluateExtensionExtendedChecks(snap({ "manifest.json": mv3({ permissions }) })), "ext_x_declarative_net_request")?.status;
    expect(at(["webRequest"])).toBe("SKIPPED");
    expect(at(["webRequest", "webRequestBlocking"])).toBe("WARN");
  });
  it("extension: storage.session elsewhere does not excuse a token in storage.local", () => {
    const at = (js: string) => pick(evaluateChromeExtensionChecks(snap({ "manifest.json": mv3({}), "src/a.js": js })), "ext_token_storage")?.status;
    expect(at("chrome.storage.session.set({ theme: 1 }); chrome.storage.local.set({ access_token: t });")).toBe("WARN");
    expect(at("chrome.storage.session.set({ access_token: t });")).toBeUndefined();
  });
});
