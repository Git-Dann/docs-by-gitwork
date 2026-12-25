import { describe, expect, it } from "vitest";
import { buildProductMap } from "../build";
import { handoverMarkdown } from "../handover";
import { unmappedWords } from "../unmapped";
import type { ProductMap } from "@/types/pulse-map";
import * as REPOS from "./fixtures/repos";
import unchanged from "./fixtures/unchanged.json";

const mapOf = (files: Record<string, string>, more: string[] = []): ProductMap =>
  buildProductMap({ owner: "acme", repo: "app", paths: [...Object.keys(files), ...more], files: new Map(Object.entries(files)), truncated: false });
const screens = (m: ProductMap) => m.pages.flatMap((a) => a.routes.map((r) => r.path)).sort();
const stack = (m: ProductMap) => m.stack.map((s) => `${s.name}${s.version ? ` ${s.version}` : ""}`);
const services = (m: ProductMap) => m.services.map((s) => s.name).sort();
const steps = (m: ProductMap) => m.run.steps.map((s) => s.command);
const other = (m: ProductMap) => m.run.other.map((s) => s.command);
const starts = (m: ProductMap) => m.start.map((s) => s.path);
const gaps = (m: ProductMap) => m.gaps.map((g) => g.title);
const doc = (map: ProductMap) => handoverMarkdown({ projectName: "Acme", url: null, repo: "acme/app", score: null, scannedAt: null, issues: [], health: null, origin: "https://foundry.test", scanId: "s1", map });

describe("the projects it already read", () => {
  // Written by the map as it was before it read phone apps and other servers.
  it.each(["NEXT", "DJANGO"] as const)("says exactly what it said about %s", (name) => expect(mapOf(REPOS[name])).toEqual(unchanged[name]));
});

describe("an iPhone app", () => {
  const m = mapOf(REPOS.IOS);
  it("says what it is built with, from the app's own settings and not its widget's", () => {
    expect(stack(m)).toEqual(["iOS (16.0 or later)", "SwiftUI", "UIKit", "SnapKit 5.6.0", "Swift 5.9"]);
    expect(services(m)).toEqual(["Apple push notifications", "Firebase", "RevenueCat", "Sentry", "Sign in with Apple"]);
  });
  it("lists whole screens, and not rows, cells, charts, base classes or a pod's", () => {
    expect(screens(m)).toEqual(["LogbookViewController", "NewPassageView", "PassageDetailView", "PassageListView", "RootView", "SettingsView"]);
    expect(m.pageWord).toBe("Screens");
  });
  it("opens the workspace, after the pods and the settings file", () => {
    expect(steps(m)).toEqual(["pod install", "cp Harbour/Secrets.example.xcconfig Harbour/Secrets.xcconfig", "open Harbour.xcworkspace"]);
    expect(other(m)).toEqual(["xcodebuild test -workspace Harbour.xcworkspace -scheme Harbour -destination 'platform=iOS Simulator,name=iPhone 16'"]);
    expect(m.run.files?.map((f) => f.path)).toEqual(["Harbour/GoogleService-Info.plist"]);
    expect(m.run.needs).toEqual(["a Mac with Xcode", "CocoaPods"]);
  });
  it("opens the project when there is no workspace, and names a setting nobody wrote down", () => {
    const { Podfile: _p, "Podfile.lock": _l, "Harbour.xcworkspace/contents.xcworkspacedata": _w, "Harbour/Secrets.example.xcconfig": _s, ...rest } = REPOS.IOS;
    const plain = mapOf(rest);
    expect(steps(plain)).toEqual(["open Harbour.xcodeproj"]);
    expect(plain.run.files?.map((f) => f.path)).toEqual(["Harbour/GoogleService-Info.plist", "Harbour/Secrets.xcconfig"]);
    expect(gaps(plain)).toEqual(["1 setting is not written down"]);
  });
  it("knows its data, permissions and where it starts, and that its README covers running it", () => {
    expect(m.models.map((x) => [x.name, x.fields, x.links, x.personal])).toEqual([["Leg", 1, [], []], ["Passage", 2, ["Leg"], ["email"]]]);
    expect(m.permissions?.map((p) => p.name)).toEqual(["Location", "Camera"]);
    expect(starts(m)[0]).toBe("Harbour/HarbourApp.swift");
    expect(m.settings.map((s) => [s.name, s.documented])).toEqual([["TIDES_API_KEY", true]]);
    expect(gaps(m)).toEqual([]);
  });
  it("never calls a screen it could not find a screen it does not have", () => {
    const m2 = mapOf({ "README.md": "# A\n\n```\nxed .\n```", "A.xcodeproj/project.pbxproj": "", "A/AppDelegate.swift": "@main\nclass AppDelegate: UIResponder {}\n", "A/Main.storyboard": "" });
    expect(m2.pageCount).toBe(0);
    expect(m2.unread).toBe("how this app draws its screens");
    expect(doc(m2)).toContain("Pulse does not read how this app draws its screens yet");
  });
});

describe("an Android app", () => {
  const m = mapOf(REPOS.ANDROID);
  it("reads versions and libraries through the version catalogue, and only the ones used", () => {
    expect(stack(m)).toEqual(["Android (SDK 26 or later)", "Jetpack Compose", "Kotlin 2.0.21", "Retrofit 2.11.0", "Room 2.6.1"]);
    expect(services(m)).toEqual(["Firebase", "Sentry"]);
    expect(m.run.needs).toEqual(["Android Studio, with Android SDK 35 and Java 17"]);
  });
  it("lists its own activities and the screens its routes open, not a library's or a part of one", () => {
    expect(screens(m)).toEqual(["LicencesActivity", "MainActivity", "MapScreen", "RoadScreen", "SettingsScreen"]);
    expect(m.pages[0].routes.find((r) => r.path === "RoadScreen")?.file).toBe("app/src/main/java/test/lantern/app/road/RoadScreen.kt");
  });
  it("installs a flavour that exists, and says which files to ask for", () => {
    expect(steps(m)).toEqual(["./gradlew installStagingDebug"]);
    expect(other(m)).toEqual(["./gradlew testStagingDebugUnitTest"]);
    expect(m.run.files?.map((f) => f.path)).toEqual(["app/google-services.json", "local.properties"]);
    expect(m.settings.map((s) => s.name)).toEqual(["MAPS_KEY"]);
  });
  it("starts at the launcher, and does not count a permission that is commented out or never asked", () => {
    expect(starts(m).slice(0, 2)).toEqual(["app/src/main/java/test/lantern/app/MainActivity.kt", "app/src/main/java/test/lantern/app/LanternApplication.kt"]);
    expect(m.permissions).toEqual([{ name: "Location", file: "app/src/main/AndroidManifest.xml" }]);
    expect(m.models.map((x) => [x.name, x.fields])).toEqual([["Road", 2]]);
    expect(m.apps.map((a) => a.path)).toEqual(["app", "core/network"]);
  });
  it("reads an older app in Groovy, Java and XML", () => {
    const old = mapOf({
      "gradlew": "", "settings.gradle": "include ':app'\n", "app/build.gradle": "apply plugin: 'com.android.application'\nandroid {\n  compileSdkVersion 33\n  defaultConfig {\n    applicationId 'test.old'\n    minSdkVersion 21\n  }\n}\ndependencies {\n  implementation 'com.android.billingclient:billing:6.0.0'\n}\n",
      "app/src/main/AndroidManifest.xml": "<manifest><application><activity android:name=\".Home\"/></application></manifest>",
      "app/src/main/java/com/example/old/Home.java": "public class Home extends Activity {}\n", "app/src/main/java/com/example/old/ListFragment.java": "class ListFragment extends Fragment {}\n",
      "app/src/main/res/layout/home.xml": "", "app/src/main/res/navigation/nav.xml": "<navigation><fragment android:id=\"@+id/list\" android:name=\"com.example.old.ListFragment\"/></navigation>",
    });
    expect(stack(old)).toEqual(["Android (SDK 21 or later)", "XML layouts", "Java"]);
    expect(screens(old)).toEqual(["Home", "ListFragment"]);
    expect(steps(old)).toEqual(["./gradlew installDebug"]);
    expect(services(old)).toEqual(["Google Play billing"]);
  });
});

describe("a Flutter app", () => {
  const m = mapOf(REPOS.FLUTTER);
  it("says what it is built with, and reads its phone projects only for versions and permissions", () => {
    expect(stack(m)).toEqual(["iOS (13.0 or later)", "Android (SDK 23 or later)", "Flutter >=3.24.0", "Dart ^3.5.0", "go_router 14.2.0", "Riverpod 2.5.1"]);
    expect(services(m)).toEqual(["Firebase", "RevenueCat", "Sentry"]);
    expect(m.permissions?.map((p) => p.name)).toEqual(["Photos", "Notifications"]);
  });
  it("lists the screens its routes open and the ones named as pages", () => {
    expect(screens(m)).toEqual(["HomeScreen", "PlantDetails", "SettingsPage"]);
    expect(starts(m)).toEqual(["lib/main.dart", "lib/router.dart"]);
  });
  it("runs with its generated code and its settings", () => {
    expect(steps(m)).toEqual(["flutter pub get", "dart run build_runner build --delete-conflicting-outputs", "flutter run --dart-define=API_URL=…"]);
    expect(other(m)).toEqual(["flutter test"]);
    expect(m.run.files?.map((f) => f.path)).toEqual(["android/app/google-services.json"]);
    expect(gaps(m)).toEqual(["The README does not say how to run it", "1 setting is not written down"]);
  });
});

describe("a React Native app", () => {
  it("turns expo-router's files into screens and says how to put it on a phone", () => {
    const m = mapOf(REPOS.EXPO);
    expect(screens(m)).toEqual(["/", "/cafe/:id", "/saved"]);
    expect(m.pageWord).toBe("Screens");
    expect(steps(m)).toEqual(["npm install", "cp .env.example .env", "npx expo run:ios", "npx expo run:android"]);
    expect(m.run.files?.map((f) => f.path)).toEqual(["GoogleService-Info.plist", "google-services.json"]);
    expect(services(m)).toEqual(["Firebase", "RevenueCat", "Sentry"]);
    expect(m.permissions?.map((p) => p.name)).toEqual(["Location", "Camera"]);
    expect(starts(m)[0]).toBe("app/_layout.tsx");
  });
  it("reads React Navigation's screens, both ways of writing them, without the menus around them", () => {
    const m = mapOf(REPOS.REACT_NATIVE);
    expect(m.pages.flatMap((a) => a.routes.map((r) => [r.path, r.file]))).toEqual([["Lessons", "src/screens/LessonsScreen.tsx"], ["Chat", "src/screens/ChatScreen.tsx"], ["Profile", "src/screens/ProfileScreen.tsx"], ["Help", "src/screens/HelpScreen.tsx"]]);
    expect(steps(m)).toEqual(["yarn install", "bundle install", "cd ios && bundle exec pod install", "yarn ios", "npx react-native run-android"]);
    expect(stack(m)).toEqual(["iOS (15.1 or later)", "Android (SDK 24 or later)", "React Native 0.76.3", "React 18.3.1"]);
    expect(starts(m)).toEqual(["App.tsx"]);
  });
  it("leaves a component library alone, and a website beside an app keeps its pages", () => {
    const lib = mapOf({ "package.json": JSON.stringify({ peerDependencies: { "react-native": "*" }, devDependencies: { "react-native": "0.76" } }), "src/index.tsx": "" });
    expect(lib.pageWord).toBeUndefined();
    expect(steps(lib)).toEqual(["npm install"]);
    const both = mapOf({
      "package.json": JSON.stringify({ private: true, packageManager: "pnpm@9", scripts: { dev: "turbo dev" } }),
      "apps/web/package.json": JSON.stringify({ dependencies: { next: "15" } }), "apps/web/app/page.tsx": "",
      "apps/phone/package.json": JSON.stringify({ dependencies: { "react-native": "0.76", expo: "52", "expo-router": "4" } }), "apps/phone/app.json": "{}", "apps/phone/app/_layout.tsx": "", "apps/phone/app/chat.tsx": "",
    });
    expect(both.pageWord).toBe("Pages and screens");
    expect(screens(both)).toEqual(["/", "/chat"]);
    expect(steps(both)).toEqual(["pnpm install", "pnpm dev", "cd apps/phone && npx expo run:ios", "cd apps/phone && npx expo run:android"]);
  });
});

describe("Laravel", () => {
  const m = mapOf(REPOS.LARAVEL);
  it("gives every step in order, and knows it has tests", () => {
    expect(steps(m)).toEqual(["composer install", "npm install", "cp .env.example .env", "php artisan key:generate", "php artisan migrate", "php artisan serve", "npm run dev"]);
    expect(other(m)).toContain("php artisan test");
    expect(m.run.needs.slice(0, 2)).toEqual(["PHP ^8.2", "Composer"]);
    expect(gaps(m)).toEqual(["It does not say which Node.js version it needs"]);
  });
  it("reads its tables from what the migrations do, not undo, without Laravel's own", () => {
    expect(m.models.map((x) => [x.name, x.fields, x.links, x.personal])).toEqual([["donors", 2, [], ["email", "name"]], ["donations", 2, ["donors"], []]]);
  });
  it("uses the project's own run command, or Sail, when it has one", () => {
    const dev = mapOf({ ...REPOS.LARAVEL, "composer.json": JSON.stringify({ require: { "laravel/framework": "^11.0" }, scripts: { dev: ["x"] } }) });
    expect(steps(dev)).toContain("composer run dev");
    expect(steps(dev)).not.toContain("npm run dev");
    const sail = mapOf({ ...REPOS.LARAVEL, "docker-compose.yml": "services:\n  laravel.test:\n    build: .\n  mysql:\n    image: mysql:8\n" });
    expect(steps(sail)).toEqual(["composer install", "npm install", "cp .env.example .env", "./vendor/bin/sail up -d", "./vendor/bin/sail artisan key:generate", "./vendor/bin/sail artisan migrate", "npm run dev"]);
  });
  it("still says so when there really are no tests", () => {
    const { "tests/Feature/DonationTest.php": _t, ...rest } = REPOS.LARAVEL;
    expect(gaps(mapOf(rest))).toContain("There are no tests");
  });
});

describe("WordPress", () => {
  it("reads a theme's templates and what it needs", () => {
    const m = mapOf(REPOS.WORDPRESS_THEME);
    expect(stack(m)).toEqual(["WordPress (6.4 or later)", "PHP 8.1", "WooCommerce"]);
    expect(m.pageWord).toBe("Templates");
    expect(m.pages[0].routes.map((r) => [r.path, r.note])).toEqual([["index.php", "Anything with no template of its own"], ["front-page.php", "The front page"], ["single-variety.php", "One post"], ["landing.php", 'The "Landing" layout']]);
    expect(steps(m)[1]).toMatch(/^wp theme activate /);
    expect(starts(m)[0]).toBe("functions.php");
  });
  it("reads a plugin's addresses and timers, and what it says of itself", () => {
    const m = mapOf(REPOS.WORDPRESS_PLUGIN);
    expect(m.about).toBe("Shows when each shop is open, and closes it on bank holidays.");
    expect(m.api.flatMap((a) => a.routes.map((r) => [r.path, r.methods]))).toEqual([["/wp-json/opening-hours/v1/shops", ["GET"]], ["/wp-json/opening-hours/v1/shops/(?P<id>\\d+)", ["POST"]], ["/wp-admin/admin-ajax.php?action=opening_hours_save", null]]);
    expect(m.jobs).toEqual([{ name: "opening_hours_refresh", when: "Every day", file: "opening-hours.php" }]);
    expect(steps(m)).toEqual(['ln -s "$(pwd)" /path/to/wordpress/wp-content/plugins/opening-hours', "wp plugin activate opening-hours"]);
    expect(other(m)).toEqual(["vendor/bin/phpunit"]);
    expect(starts(m)).toEqual(["opening-hours.php"]);
  });
});

describe("other servers", () => {
  it("starts FastAPI from the file that makes it, and reads its tables", () => {
    const m = mapOf(REPOS.FASTAPI);
    expect(steps(m)).toEqual(["uv sync", "uv run alembic upgrade head", "uv run uvicorn ferry.main:app --reload"]);
    expect(other(m)).toEqual(["uv run pytest"]);
    expect(m.models.map((x) => [x.name, x.fields, x.links])).toEqual([["Parcel", 2, ["Sender"]], ["Sender", 2, ["Parcel"]]]);
    expect(gaps(m)).toEqual([]);
  });
  it("counts the columns a SQLModel table takes from the class it is built on", () => {
    const m = mapOf({ "api/requirements.txt": "fastapi[standard]\nsqlmodel\n", "api/main.py": "from fastapi import FastAPI\napp = FastAPI()\n", "api/models.py": "from sqlmodel import SQLModel, Field\n\nclass UserBase(SQLModel):\n    email: str\n    full_name: str | None = None\n\nclass User(UserBase, table=True):\n    id: int = Field(primary_key=True)\n\nclass UserOut(UserBase):\n    id: int\n" });
    expect(m.models.map((x) => [x.name, x.fields, x.personal])).toEqual([["User", 3, ["email", "name"]]]);
    expect(steps(m)).toEqual(["cd api && pip install -r requirements.txt", "cd api && uvicorn main:app --reload"]);
  });
  it("runs Rails, Spring and Go, and says what it does not read in them", () => {
    const rails = mapOf(REPOS.RAILS);
    expect([steps(rails), other(rails), rails.run.needs]).toEqual([["bundle install", "bin/rails db:prepare", "bin/dev"], ["bundle exec rspec"], ["Ruby 3.3.4"]]);
    expect(rails.models.map((x) => [x.name, x.fields, x.links])).toEqual([["voices", 1, []], ["singers", 3, ["voices"]]]);
    const spring = mapOf(REPOS.SPRING);
    expect([steps(spring), other(spring), stack(spring), starts(spring)[0]]).toEqual([["./mvnw spring-boot:run"], ["./mvnw test"], ["Spring Boot 3.3.2", "Java 21"], "src/main/java/test/depot/DepotApplication.java"]);
    expect(spring.settings.map((s) => s.name)).toEqual(["DEPOT_DB_PASSWORD"]);
    const go = mapOf(REPOS.GO);
    expect([steps(go), other(go), services(go)]).toEqual([["go mod download", "go run ./cmd/server"], ["go run ./cmd/backfill", "go test ./..."], ["Sentry"]]);
    expect([rails.unread, spring.unread, go.unread]).toEqual(["a Rails project's addresses", "a Spring project's addresses or data", "a Go project's addresses or data"]);
    expect(doc(go)).toContain("Pulse does not read a Go project's addresses or data yet");
  });
});

describe("a project Pulse can't map", () => {
  const m = mapOf(REPOS.DOTNET);
  it("says so, what it read and where to look, instead of an empty map", () => {
    expect(m.unmapped).toEqual({ kind: "C#", all: true, read: ["README.md", "Quarry.sln", "Quarry.Web/Program.cs"] });
    const said = unmappedWords(m)!;
    expect(said.title).toBe("Pulse can't map this kind of project yet");
    expect(said.body).toMatch(/^Most of its code is C#\. Pulse read 8 files .* Open README\.md to see what it is and how to run it\.$/);
    expect(gaps(m)).toEqual([]);
  });
  it("says it in the document too, with no drawing and no empty sections", () => {
    const text = doc(m);
    expect(text).toContain("## Pulse can't map this kind of project yet");
    expect(text).not.toMatch(/## (?:Run it|How it fits together|Pages)/);
    expect(text).toContain("`README.md`");
  });
  it("does not blame the project when it only read some of it", () => {
    const said = unmappedWords({ ...m, read: { files: 8, of: 900, truncated: true } })!;
    expect(said.title).toBe("Pulse could not map this project");
    expect(said.body).toContain("Pulse read only 8 of 900 files");
  });
  it("says when most of a project is something it does not read", () => {
    const part = mapOf({ ...REPOS.DOTNET, "package.json": JSON.stringify({ dependencies: { react: "19" } }) });
    expect(part.unmapped?.all).toBe(false);
    expect(unmappedWords(part)!.body).toContain("covers only the rest of it");
    expect(doc(part)).toContain("## Run it");
  });
  it("recognises an empty map kept by an older scan, and never a full one", () => {
    const { unmapped: _u, ...old } = m;
    expect(unmappedWords(old)?.body).toContain("scan it again");
    for (const name of ["IOS", "ANDROID", "FLUTTER", "EXPO", "REACT_NATIVE", "LARAVEL", "WORDPRESS_THEME", "WORDPRESS_PLUGIN", "FASTAPI", "RAILS", "SPRING", "GO"] as const) expect([name, unmappedWords(mapOf(REPOS[name]))]).toEqual([name, null]);
  });
});

describe("the README check", () => {
  const says = (readme: string) => !gaps(mapOf({ ...REPOS.GO, "README.md": `# A\n\n${readme}\n` })).includes("The README does not say how to run it");
  it.each(["Run pod install first.", "Open Acme.xcworkspace.", "Open the project in Android Studio.", "Use ./gradlew installDebug", "flutter run", "npx expo run:ios", "php artisan serve", "bin/rails server", "uvicorn app.main:app", "python manage.py runserver", "./mvnw spring-boot:run", "Copy it to wp-content/plugins"])("takes %j as saying how", (text) => expect(says(text)).toBe(true));
  it.each(["A Flutter app for people who like Python.", "It opens on rails of steel.", "We expose a pod of whales to the public."])("does not take %j as saying how", (text) => expect(says(text)).toBe(false));
});

describe("a stranger's repository", () => {
  it("can't put a command of its own in one of ours, or break out of the document", () => {
    const nasty = "$(touch x) `id`";
    const m = mapOf({ [`${nasty}.xcodeproj/project.pbxproj`]: `C1 = {\npath = "Secrets\`\n# Heading.xcconfig";\n`, "A/A.swift": "@main\nstruct A: App {}\n", "pubspec.yaml": "name: x\ndependencies:\n  flutter:\n    sdk: flutter\n", "lib/main_$(id).dart": "", "lib/main_a.dart": "" });
    expect(steps(m).find((s) => s.startsWith("open "))).toBe("open '$(touch x) `id`.xcodeproj'");
    expect(doc({ ...m, run: { ...m.run, files: [{ path: "a`\n# no", what: "x\n# no <img src=x>" }] }, permissions: [{ name: "Camera", file: "a" }], pages: [{ name: "a", more: 0, routes: [{ path: "x`\n# no", file: "f`", methods: null, note: "<b>\n# no" }] }] })).not.toMatch(/^# no|(?<!\\)<img|(?<!\\)<b>/m);
  });
  it("stays quick on text written to be slow", () => {
    const n = 20_000;
    const t = performance.now();
    mapOf({
      "A.xcodeproj/project.pbxproj": `isa = XCBuildConfiguration ${"path = ".repeat(n)}${"repositoryURL = \"a\"; ".repeat(n)}`, "Podfile": "pod '".repeat(n), "a.swift": `${"struct A<".repeat(n)}${"struct A: View {\n".repeat(5_000)}${".sheet(".repeat(n)}${"@Model class A {".repeat(5_000)}${"case .a ".repeat(n)}`,
      "Package.swift": ".package(url: \"".repeat(n), "Info.plist": "<string>${".repeat(n), "app/build.gradle": `id 'com.android.application'\nnamespace\nproductFlavors {${"a {".repeat(n)}${"\nimplementation(".repeat(n)}${"buildConfigField(\"a\", \"B\", ".repeat(n)}`,
      "gradle/libs.versions.toml": `[libraries]\n${"a = { group = \"b\", ".repeat(n)}`, "app/src/main/AndroidManifest.xml": `${"<!-- ".repeat(n)}${"<activity ".repeat(n)}<uses-permission ${"android ".repeat(n)}`, "app/src/main/java/a/B.kt": `NavHost androidx.room ${"composable(".repeat(n)}${"@Composable ".repeat(n)}${"@Entity class A(".repeat(n)}`,
      "pubspec.yaml": `dependencies:\n  flutter:\n    sdk: flutter\n${"  a: ".repeat(n)}`, "lib/main.dart": `${"GoRoute(".repeat(n)}${"'/a': (".repeat(n)}${"class A extends ".repeat(n)}`,
      "package.json": JSON.stringify({ dependencies: { "react-native": "1" } }), "App.tsx": `${"<Stack.Screen ".repeat(n)}${"createAStackNavigator({ screens: {".repeat(5_000)}`,
      "composer.json": JSON.stringify({ require: { "laravel/framework": "1" } }), "artisan": "", "database/migrations/a.php": `${"Schema::create('a', {".repeat(n)}${"$table->foreignId('a')".repeat(n)}`, "p.php": `/* Plugin Name: A */${"register_rest_route('a', 'b'".repeat(5_000)}${"wp_schedule_event(".repeat(n)}`,
      "main.py": `app = FastAPI(\n${"class A(".repeat(n)}`, "models.py": `sqlalchemy\nclass A(B):\n${"  a: b".repeat(n)}\n${"  a: \"B\n".repeat(n)}`, "Gemfile": "gem 'rails'", "config/application.rb": "", "db/schema.rb": "create_table \"a\"\nt.a \"".repeat(n), "go.mod": "a/b v1 ".repeat(n), "main.go": "", "pom.xml": `org.springframework.boot${"<artifactId>spring-boot-starter-parent</artifactId> ".repeat(n)}`,
      "README.md": `${"python ".repeat(n)}${"open ".repeat(n)}${"bin/".repeat(n)}`,
    });
    expect(performance.now() - t).toBeLessThan(5_000);
  });
});
