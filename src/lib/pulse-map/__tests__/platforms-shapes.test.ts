import { describe, expect, it } from "vitest";
import type { ProductMap } from "@/types/pulse-map";
import { buildProductMap } from "../build";
import { systemDiagram } from "../diagram";
import * as REPOS from "./fixtures/repos";

/** Shapes that real public projects have and the first readers got wrong. Every repository here is invented. */
const mapOf = (files: Record<string, string>): ProductMap =>
  buildProductMap({ owner: "acme", repo: "app", paths: Object.keys(files), files: new Map(Object.entries(files)), truncated: false });
const screens = (m: ProductMap) => m.pages.flatMap((a) => a.routes.map((r) => r.path)).sort();
const stack = (m: ProductMap) => m.stack.map((s) => `${s.name}${s.version ? ` ${s.version}` : ""}`);
const services = (m: ProductMap) => m.services.map((s) => s.name).sort();
const steps = (m: ProductMap) => m.run.steps.map((s) => s.command);
const missing = (m: ProductMap) => m.settings.filter((s) => !s.documented).map((s) => s.name);
const json = JSON.stringify;

describe("an Android app whose build rules are plugins of its own", () => {
  const m = mapOf(REPOS.ANDROID_MODULAR);
  it("finds the SDK levels, versions and services the rules and the catalogue hold", () => {
    expect(stack(m)).toEqual(["Android (SDK 24 or later)", "Jetpack Compose", "Kotlin 2.3.0", "WorkManager 2.10.0", "Hilt 2.59", "Room 2.8.3"]);
    expect(m.run.needs).toEqual(["Android Studio, with Android SDK 37 and Java 17 or later"]);
    expect(services(m)).toEqual(["Firebase"]);
  });
  it("lists the screens its navigation keys open, and not a catalogue's or a test helper's", () => {
    expect(screens(m)).toEqual(["BirdDetail", "MainActivity", "SettingsDialog", "SightingsScreen"]);
  });
  it("installs and tests a version that exists, since the plain task does not", () => {
    expect(steps(m)).toEqual(["./gradlew installDemoDebug"]);
    expect(m.run.steps[0].what).toContain("There are other versions too: prod");
    expect(m.run.other).toEqual([
      { command: "./gradlew testDemoDebugUnitTest", what: "Runs the tests of the demo version" },
      { command: "./gradlew connectedDemoDebugAndroidTest", what: "Runs the tests that need a phone or emulator" },
    ]);
  });
  it("starts in the app and not in the catalogue beside it", () => {
    expect(m.start.map((s) => s.path)).toEqual(["app/src/main/kotlin/test/kestrel/MainActivity.kt", "app/src/main/kotlin/test/kestrel/KestrelApplication.kt", "app/src/main/AndroidManifest.xml", "app/src/main/kotlin/test/kestrel/ui/KestrelApp.kt"]);
    expect(m.apps[0].path).toBe("app");
  });
  it("asks for nothing it was given, has a default for, or takes out again", () => {
    expect(m.settings).toEqual([]);
    expect(m.run.files ?? []).toEqual([]);
    expect(m.permissions?.map((p) => p.name)).toEqual(["Notifications"]);
    expect(m.gaps).toEqual([]);
  });
  it("says what it is from the words under the title, not the title or an invitation to read more", () => {
    expect(m.about).toBe("Kestrel lets volunteers count birds together and share what they saw.");
  });
  it("lists the install tasks instead of guessing one when it can't tell which versions there are", () => {
    const path = "build-logic/convention/src/main/kotlin/test/kestrel/KestrelFlavor.kt";
    const two = mapOf({ ...REPOS.ANDROID_MODULAR, [path]: REPOS.ANDROID_MODULAR[path].replace("  prod(FlavorDimension.contentType),", "  prod(FlavorDimension.contentType),\n  play(FlavorDimension.store),") });
    expect(steps(two)).toEqual(["./gradlew tasks --group install"]);
  });
});

describe("settings the code has a default for", () => {
  it("does not call one of Laravel's missing, and still calls one with none", () => {
    const m = mapOf({ ...REPOS.LARAVEL, "config/ledger.php": `<?php return [
      'a' => env('LEDGER_LIMIT', 50), 'b' => env('LEDGER_NAME', 'Ledger'), 'c' => env('LEDGER_NOTHING', null), 'd' => env('LEDGER_TOKEN'), 'e' => (bool) env('CHARITY_API_KEY', 'x'),
    ];` });
    expect(missing(m)).toEqual(["LEDGER_NOTHING", "LEDGER_TOKEN"]);
    expect(m.settings.map((s) => s.name)).toEqual(["APP_KEY", "CHARITY_API_KEY", "DB_CONNECTION", "LEDGER_NOTHING", "LEDGER_TOKEN"]);
  });
  it("does the same in FastAPI, Rails, Spring, Flutter and Gradle", () => {
    expect(missing(mapOf({ ...REPOS.FASTAPI, "ferry/extra.py": "import os\na = os.getenv('FERRY_LIMIT', '5')\nb = os.environ.get('FERRY_TOKEN')\nc = os.environ['FERRY_SECRET']\n" }))).toEqual(expect.arrayContaining(["FERRY_SECRET", "FERRY_TOKEN"]));
    expect(missing(mapOf({ ...REPOS.FASTAPI, "ferry/extra.py": "import os\na = os.getenv('FERRY_LIMIT', '5')\n" }))).not.toContain("FERRY_LIMIT");
    const rails = missing(mapOf({ ...REPOS.RAILS, "config/extra.rb": "a = ENV.fetch('CHOIR_LIMIT', 5)\nb = ENV.fetch('CHOIR_POOL') { 5 }\nc = ENV['CHOIR_TOKEN']\n" }));
    expect(rails).toContain("CHOIR_TOKEN");
    expect(rails).not.toEqual(expect.arrayContaining(["CHOIR_LIMIT"]));
    expect(rails).not.toEqual(expect.arrayContaining(["CHOIR_POOL"]));
    expect(missing(mapOf(REPOS.SPRING))).toEqual(["DEPOT_DB_PASSWORD"]);
    const flutter = missing(mapOf({ ...REPOS.FLUTTER, "lib/env.dart": "const a = String.fromEnvironment('SHED_NAME', defaultValue: 'Shed');\nconst b = String.fromEnvironment('SHED_KEY');\n" }));
    expect(flutter).toContain("SHED_KEY");
    expect(flutter).not.toContain("SHED_NAME");
  });
  it("counts one a theme's build script sets for itself as given", () => {
    const m = mapOf({ ...REPOS.WORDPRESS_THEME, "package.json": json({ private: true, scripts: { dev: "vite" }, devDependencies: { vite: "^7" } }), "vite.config.js": "if (! process.env.SHOP_URL) {\n  process.env.SHOP_URL = 'http://shop.test';\n}\nif (process.env.SHOP_KEY === 'x') run();\n" });
    expect(missing(m)).toEqual(["SHOP_KEY"]);
  });
  it("leaves a plain JavaScript project as it was: a default there still belongs in the example file", () => {
    expect(missing(mapOf({ "package.json": json({ dependencies: { next: "15" } }), "src/a.ts": "const a = process.env.PIER_LIMIT ?? '5';\n" }))).toEqual(["PIER_LIMIT"]);
  });
});

describe("a Laravel project's own arrangements", () => {
  const compose = "services:\n  laravel.test:\n    build: .\n  mysql:\n    image: mysql:8\n";
  it("puts what its own scheduler runs in words", () => {
    const m = mapOf({ ...REPOS.LARAVEL, "routes/console.php": "<?php\nSchedule::command('gifts:chase')->dailyAt('08:30');\nSchedule::job(new CloseBooks)->hourly();\n// Schedule::command('old:thing')->daily();\n" });
    expect(m.jobs).toEqual([{ name: "gifts:chase", when: "Every day at 08:30", file: "routes/console.php" }, { name: "CloseBooks", when: "Every hour", file: "routes/console.php" }]);
  });
  it("starts Sail only when Docker's own first file has it", () => {
    expect(steps(mapOf({ ...REPOS.LARAVEL, "docker-compose.yml": compose }))).toContain("./vendor/bin/sail up -d");
    expect(steps(mapOf({ ...REPOS.LARAVEL, "docker-compose.sail.yml": compose })).join()).not.toContain("vendor/bin/sail");
  });
  it("starts no database when its settings use a file", () => {
    const db = { "compose.yaml": "services:\n  db:\n    image: mysql:8\n" };
    expect(steps(mapOf({ ...REPOS.LARAVEL, ...db })).join()).toContain("docker compose");
    const m = mapOf({ ...REPOS.LARAVEL, ...db, ".env.example": "APP_KEY=\nDB_CONNECTION=sqlite\nCHARITY_API_KEY=\n" });
    expect(steps(m).join()).not.toContain("docker");
    expect(m.run.needs.join()).not.toContain("Docker");
  });
  it("asks for Bun and not Node when Bun is what it uses", () => {
    const m = mapOf({ ...REPOS.LARAVEL, "bun.lock": "{}", "package.json": json({ private: true, packageManager: "bun@1.5.0", scripts: { dev: "vite" }, devDependencies: { vite: "^5" } }) });
    expect(m.run.needs).toEqual(["PHP ^8.2", "Composer", "Bun 1.5.0"]);
    expect(steps(m)).toContain("bun install");
  });
  it("gives a build tool no number when it is another package under that name", () => {
    const vite = (v: string) => stack(mapOf({ ...REPOS.LARAVEL, "package.json": json({ private: true, devDependencies: { vite: v } }) })).find((s) => s.startsWith("Vite"));
    expect(vite("npm:rolldown-vite@7.3.1")).toBe("Vite");
    expect(vite("^7.1.0")).toBe("Vite 7.1.0");
  });
  it("writes each address whole: the groups around it, the /api Laravel adds, and routes written another way", () => {
    const m = mapOf({
      ...REPOS.LARAVEL,
      "routes/web.php": "<?php\nRoute::get('/', X::class);\nRoute::prefix('books')->middleware('auth')->group(function () {\n  Route::get('years/{year}', X::class);\n  Route::post('years/{year}/close', X::class);\n});\nRoute::view('about', 'about');\n// Route::get('old', X::class);\n",
      "routes/api.php": "<?php\nRoute::post('ping', X::class);\nRoute::group(['prefix' => 'v1'], function () {\n  Route::post('gifts', X::class);\n  Route::match(['GET', 'QUERY'], 'gifts', X::class);\n  Route::apiResource('donors', DonorController::class);\n});\nRoute::prefix('v2')->group(function () {\n  Route::post('gifts', X::class);\n});\n",
    });
    expect(screens(m)).toEqual(["/", "/about", "/books/years/{year}"]);
    expect([...new Set(m.api.flatMap((a) => a.routes.map((r) => r.path)))].sort()).toEqual(["/api/ping", "/api/v1/donors", "/api/v1/gifts", "/api/v2/gifts", "/books/years/{year}/close"]);
    expect(m.api.flatMap((a) => a.routes).filter((r) => r.path === "/api/v1/gifts").flatMap((r) => r.methods).sort()).toEqual(["GET", "POST", "QUERY"]);
  });
  it("groups a long list by the words in an address, never by a blank in it", () => {
    const list = Array.from({ length: 14 }, (_, i) => `Route::get('halls/{hall}/${i % 2 ? "rooms" : "keys"}/${i}', X::class);\n`).join("");
    const m = mapOf({ ...REPOS.LARAVEL, "routes/web.php": `<?php\n${list}` });
    expect(m.pages.map((a) => a.name)).toEqual(["keys", "rooms"]);
  });
  it("links tables made with foreignIdFor, which names the model", () => {
    const m = mapOf({ ...REPOS.LARAVEL, "database/migrations/2025_02_01_000000_create_receipts_table.php": "<?php\nreturn new class extends Migration {\n  public function up(): void {\n    Schema::create('receipts', function (Blueprint $table) {\n      $table->id();\n      $table->foreignIdFor(Donation::class)->constrained()->cascadeOnDelete();\n      $table->foreignIdFor(Donor::class, 'signed_by')->nullable()->constrained('donors');\n    });\n  }\n};\n" });
    expect(m.models.find((x) => x.name === "receipts")?.links.sort()).toEqual(["donations", "donors"]);
  });
  it("names the services its PHP packages are for, and lists its setup guide", () => {
    const m = mapOf({ ...REPOS.LARAVEL, "composer.json": json({ require: { "laravel/framework": "^11.0", "laravel/cashier": "^15", "resend/resend-laravel": "^1", "aws/aws-sdk-php": "^3" } }), "docs/DEVELOPER_SETUP.md": "# Setup\n" });
    expect(services(m)).toEqual(["Amazon Web Services", "Resend", "Stripe"]);
    expect(m.start.concat(m.docs?.map((d) => ({ path: d.path, why: "" })) ?? []).map((x) => x.path)).toContain("docs/DEVELOPER_SETUP.md");
  });
});

describe("a WordPress theme built on Laravel's templates", () => {
  it("lists the Blade templates and not the file that only loads them", () => {
    const m = mapOf({ ...REPOS.WORDPRESS_THEME, "composer.json": json({ require: { "roots/acorn": "^5.0" } }), "resources/views/index.blade.php": "", "resources/views/single.blade.php": "", "resources/views/partials/entry.blade.php": "" });
    expect(screens(m)).toEqual(expect.arrayContaining(["index.blade.php", "single.blade.php"]));
    expect(screens(m)).not.toEqual(expect.arrayContaining(["index.php"]));
    expect(screens(m).join()).not.toContain("entry");
    expect(stack(m).join()).toContain("Acorn");
  });
});

describe("a Flutter app's screens", () => {
  it("leaves private classes out, and finds the ones a route class of its own opens", () => {
    const m = mapOf({ ...REPOS.FLUTTER, "lib/paged.dart": "class _Page extends StatelessWidget {}\nclass _SplashScreen extends StatelessWidget {}\n", "lib/shed_route.dart": "class ShedRoute extends GoRoute {\n  ShedRoute(String path, Widget Function(GoRouterState s) builder) : super(path: path);\n}\nfinal more = [\n  ShedRoute('/tools', (_) => ToolWall()),\n];\n", "lib/tools.dart": "class ToolWall extends StatelessWidget {}\n" });
    expect(screens(m).filter((s) => s.startsWith("_"))).toEqual([]);
    expect(screens(m)).toContain("ToolWall");
  });
  it("names Google Maps by its own name", () => {
    const m = mapOf({ ...REPOS.FLUTTER, "pubspec.yaml": REPOS.FLUTTER["pubspec.yaml"].replace("dependencies:\n", "dependencies:\n  google_maps_flutter: ^2.9.0\n") });
    expect(services(m)).toContain("Google Maps");
  });
});

describe("an iOS app", () => {
  it("says which other devices it is for", () => {
    const path = Object.keys(REPOS.IOS).find((p) => p.endsWith("project.pbxproj"))!;
    const m = mapOf({ ...REPOS.IOS, [path]: `${REPOS.IOS[path]}\nisa = XCBuildConfiguration; buildSettings = {\nASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;\nSUPPORTED_PLATFORMS = "iphoneos iphonesimulator xros xrsimulator";\nSUPPORTS_MACCATALYST = YES;\n` });
    expect(stack(m)).toEqual(expect.arrayContaining(["macOS (the iPhone app, through Mac Catalyst)", "visionOS"]));
  });
  it("names libraries and services by their own names, from the project or the code", () => {
    const m = mapOf({ ...REPOS.IOS, "Podfile": `${REPOS.IOS.Podfile}pod 'Nuke', '~> 12.0'\npod 'WishKit'\n`, "Podfile.lock": `${REPOS.IOS["Podfile.lock"]}  - Nuke (12.8.0)\n`, "Harbour/Telemetry.swift": "import Foundation\nimport TelemetryDeck\n", "Harbour/Translate.swift": 'let url = "https://api.deepl.com/v2/translate"\n' });
    expect(stack(m)).toContain("Nuke 12.8.0");
    expect(services(m)).toEqual(expect.arrayContaining(["DeepL", "TelemetryDeck", "WishKit"]));
  });
  it("tests with a scheme that has tests in it", () => {
    const at = (name: string) => `Harbour.xcodeproj/xcshareddata/xcschemes/${name}.xcscheme`;
    const m = mapOf({ ...REPOS.IOS, [at("Harbour")]: "<Scheme><TestAction><Testables></Testables></TestAction></Scheme>", [at("HarbourChecks")]: "<Scheme><TestAction><Testables><TestableReference skipped = \"NO\"></TestableReference></Testables></TestAction></Scheme>" });
    expect(m.run.other.map((s) => s.command).find((c) => c.startsWith("xcodebuild test"))).toContain("-scheme HarbourChecks ");
  });
  it("says a scene delegate chooses the first screen only when it does", () => {
    const why = (body: string) => mapOf({ ...REPOS.IOS, "Harbour/SceneDelegate.swift": body }).start.find((s) => s.path.endsWith("SceneDelegate.swift"))?.why;
    expect(why("class SceneDelegate: UIResponder { func scene() { window?.rootViewController = Home() } }\n")).toBe("Chooses the first screen");
    expect(why("class SceneDelegate: NSObject { var windowWidth = 0.0 }\n")).toBeUndefined();
  });
});

it("stays quick on text written to be slow", () => {
  const n = 20_000;
  const t = performance.now();
  mapOf({
    ...REPOS.LARAVEL, "routes/api.php": `${"Route::prefix('a')->group(function () {".repeat(n)}${"Route::post('a', X);".repeat(n)}`, "routes/web.php": `${"Route::match([".repeat(n)}${"['prefix' => 'a'".repeat(n)}${" ".repeat(n)}//`,
    "routes/console.php": `${"Schedule::command('a'".repeat(n)}${"->dailyAt(".repeat(n)}`, "config/a.php": `${"env('A_B', ".repeat(n)}${"env('A_B'".repeat(n)}`, "vite.config.js": `${"process.env.A_B ".repeat(n)}${"process.env.A_B || ".repeat(n)}`,
    "database/migrations/2025_03_01_000000_a.php": `Schema::create('a', function () {${"$table->foreignIdFor(A::class)".repeat(n)}`, "resources/views/a.blade.php": "{{-- ".repeat(n), "compose.yaml": " laravel.test".repeat(n),
  });
  mapOf({
    ...REPOS.ANDROID_MODULAR, "build-logic/convention/src/main/kotlin/Slow.kt": `import org.gradle.api.Project\n${"productFlavors {".repeat(n)}${"fun a(".repeat(n)}${"A.entries.forEach {".repeat(n)}${"enum class A(".repeat(n)}${"findLibrary(\"a\"".repeat(n)}`,
    "feature/a/impl/src/main/kotlin/A.kt": `${"entry<ANavKey>(".repeat(n)}${"@Composable fun ADialog(".repeat(n)}`, "gradle/libs.versions.toml": `[bundles]\n${"a = [\"b\", ".repeat(n)}\n[plugins]\n${"a = { id = \"b\", ".repeat(n)}`,
  });
  mapOf({ ...REPOS.FLUTTER, "lib/slow.dart": `${"class A extends GoRoute { A(".repeat(n)}${"String.fromEnvironment('A', ".repeat(n)}` });
  expect(performance.now() - t).toBeLessThan(6_000);
});

it("keeps the apostrophe in a service's words when it draws it", () => {
  expect(systemDiagram(mapOf(REPOS.ANDROID_MODULAR))).toContain("Google's app backend");
});
