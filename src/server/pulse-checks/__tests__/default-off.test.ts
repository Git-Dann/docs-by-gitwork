import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PulseScanCheckInput } from "@/types/pulse";
import { PULSE_FRAMEWORK, PULSE_EXECUTABLE_CHECK_TOTAL } from "@/config/pulse-framework";
import { CATEGORIES } from "../categories";
import { decideRelevance, relevanceRuleFor, type ScanContext } from "../check-relevance";
import type { PulsePlatform } from "../platform-applicability";
import { evaluateFlutterChecks } from "../flutter-app";
import { loadsRemoteImages, movesLargeFiles } from "../heavy-use";
import { evaluateIosChecks } from "../ios-app";
import type { RepoSnapshot } from "../native-mobile";

const rows: Record<string, unknown>[] = [];
const upsert = vi.fn(async (args: { create: { enabled: boolean } }) => args);
vi.mock("@/lib/prisma", () => ({ prisma: { pulseCheckConfig: { findMany: async () => rows, upsert: (a: { create: { enabled: boolean } }) => upsert(a) } } }));

const { applyCheckPolicy, listCheckConfigs, loadCheckPolicy, saveCheckConfig } = await import("@/server/check-config");
const { CHECKS_REGISTRY, DEFAULT_OFF_KEYS, LIVE_CHECKS } = await import("@/server/checks-registry");

const row = (checkKey: string, enabled: boolean) => ({ checkKey, enabled, labelOverride: null, severityOverride: null, isCustom: false, customConfig: null, sortOrder: 0 });
const check = (checkKey: string): PulseScanCheckInput => ({ checkKey, category: CATEGORIES.SECURITY, label: checkKey, status: "WARN" });
beforeEach(() => { rows.length = 0; upsert.mockClear(); });

describe("checks that are off by default", () => {
  it("are these ten, and stay in the registry", () => {
    expect([...DEFAULT_OFF_KEYS].sort()).toEqual([
      "bnpl_options", "cross_origin_opener_policy", "dark_mode_supported", "http3_quic_support", "ios_cert_pinning", "ipv6_dns_record",
      "social_community_link", "social_headline_length", "social_twitter_site", "vary_header",
    ]);
  });

  it("leave no row at all, with or without a policy (the free public scan has none)", async () => {
    const batch = [check("vary_header"), check("hsts_header")];
    expect(applyCheckPolicy(batch).map((c) => c.checkKey)).toEqual(["hsts_header"]);
    expect(applyCheckPolicy(batch, await loadCheckPolicy("w")).map((c) => c.checkKey)).toEqual(["hsts_header"]);
    rows.push(row("vary_header", false));
    expect(applyCheckPolicy(batch, await loadCheckPolicy("w")).map((c) => c.checkKey)).toEqual(["hsts_header"]);
  });

  it("run as normal once a business switches them on", async () => {
    rows.push(row("vary_header", true));
    expect(applyCheckPolicy([check("vary_header")], await loadCheckPolicy("w"))).toEqual([check("vary_header")]);
  });

  it("a check switched off by hand still shows as not tested", async () => {
    rows.push(row("hsts_header", false));
    expect(applyCheckPolicy([check("hsts_header")], await loadCheckPolicy("w"))[0]).toMatchObject({ status: "NOT_TESTED", detectorStatus: "WARN" });
  });

  it("Settings shows them as off, and a saved choice wins", async () => {
    const find = async (key: string) => (await listCheckConfigs("w")).find((c) => c.checkKey === key);
    expect(await find("vary_header")).toMatchObject({ enabled: false, defaultOff: true });
    expect(await find("hsts_header")).toMatchObject({ enabled: true, defaultOff: false });
    rows.push(row("vary_header", true));
    expect(await find("vary_header")).toMatchObject({ enabled: true, defaultOff: true });
  });

  it("renaming one does not switch it on", async () => {
    await saveCheckConfig("w", { checkKey: "vary_header", labelOverride: "Vary" });
    expect(upsert.mock.calls[0]![0].create.enabled).toBe(false);
    await saveCheckConfig("w", { checkKey: "hsts_header", labelOverride: "HSTS" });
    expect(upsert.mock.calls[1]![0].create.enabled).toBe(true);
  });

  it("are not counted in what Pulse says it checks", () => {
    expect(LIVE_CHECKS.some((c) => c.defaultOff)).toBe(false);
    expect(PULSE_EXECUTABLE_CHECK_TOTAL).toBe(CHECKS_REGISTRY.filter((c) => !c.key.startsWith("standards_") && !c.defaultOff).length);
    expect(PULSE_FRAMEWORK.reduce((n, c) => n + c.count, 0)).toBe(CHECKS_REGISTRY.length - DEFAULT_OFF_KEYS.size);
  });
});

describe("pages only a software service is expected to have", () => {
  const ctx = (platform: PulsePlatform): ScanContext => ({ platform, target: { kind: "website" }, features: new Set() });
  const shown = (key: string, platform: PulsePlatform) => decideRelevance({ checkKey: key, status: "WARN", confidence: "HIGH" }, relevanceRuleFor(key), ctx(platform)).show;
  it.each(["status_page", "changelog", "documentation", "security_trust_page"])("%s", (key) => {
    expect(shown(key, "SAAS")).toBe(true);
    for (const p of ["OTHER", "WEB_APP", "MARKETING_SITE", "IOS_APP"] as const) expect(shown(key, p), p).toBe(false);
  });
  it("pwa_manifest is for web apps too", () => {
    expect(shown("pwa_manifest", "SAAS") && shown("pwa_manifest", "WEB_APP")).toBe(true);
    expect(shown("pwa_manifest", "OTHER") || shown("pwa_manifest", "MARKETING_SITE")).toBe(false);
  });
});

describe("caching and mobile-data questions wait for something to cache or hold back", () => {
  it("knows a picture from the internet", () => {
    for (const s of ["AsyncImage(url: item.photo)", "Image.network(user.avatar)", "let d = try await URLSession.shared.data(from: u)\nUIImage(data: d)", "view.kf.setImage(with: url)"]) expect(loadsRemoteImages(s), s).toBe(true);
    for (const s of ["Image(\"logo\")", "Image.asset('logo.png')", "UIImage(named: \"logo\")", "UIImage(data: picked)"]) expect(loadsRemoteImages(s), s).toBe(false);
  });
  it("the iOS and Flutter checks stay quiet until then", () => {
    const snap = (files: Record<string, string>): RepoSnapshot => ({ owner: "acme", repo: "app", paths: Object.keys(files), files: new Map(Object.entries(files)), truncated: false, accessible: true });
    const ios = (code: string) => (key: string) => evaluateIosChecks(snap({ "App/Main.swift": code, "App/Info.plist": "<plist></plist>" })).find((c) => c.checkKey === key)?.status;
    expect(ios("struct Main: View { var body: some View { Text(\"Hello\") } }")("ios_image_cache")).toBe("SKIPPED");
    expect(ios("struct Main: View { var body: some View { Text(\"Hello\") } }")("ios_low_data_mode")).toBe("SKIPPED");
    expect(ios("struct Main: View { var body: some View { AsyncImage(url: item.photo) } }")("ios_image_cache")).toBe("WARN");
    expect(ios("let player = AVPlayer(url: film)")("ios_low_data_mode")).toBe("WARN");
    const flutter = (code: string) => (key: string) => evaluateFlutterChecks(snap({ "pubspec.yaml": "name: acme\ndependencies:\n  flutter:\n    sdk: flutter\n", "lib/main.dart": code })).find((c) => c.checkKey === key)?.status;
    expect(flutter("Widget build(c) => Text('Hello');")("flutter_image_cache")).toBe("SKIPPED");
    expect(flutter("Widget build(c) => Image.network(user.photo);")("flutter_image_cache")).toBe("WARN");
    expect(flutter("Widget build(c) => Text('Hello');")("flutter_metered_network")).toBe("SKIPPED");
  });
  it("knows a large transfer", () => {
    for (const s of ["let p = AVPlayer(url: u)", "session.downloadTask(with: u)", "ExoPlayer.Builder(ctx)", "await dio.download(url, path)", "video_player: ^2.7.2", "MultipartFile.fromPath('f', p)"]) expect(movesLargeFiles(s), s).toBe(true);
    for (const s of ["URLSession.shared.data(from: u)", "http.get(uri)", "val download = 3", "class Player {}"]) expect(movesLargeFiles(s), s).toBe(false);
  });
});
