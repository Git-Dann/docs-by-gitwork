/** One small, realistic repository per platform, as the files a person would find in it. Invented products. */
export type Repo = Record<string, string>;

const plist = (keys: string[], extra = "") => `<?xml version="1.0"?>\n<plist version="1.0">\n<dict>\n${keys.map((k) => `\t<key>${k}</key>\n\t<string>To do its job.</string>`).join("\n")}\n${extra}</dict>\n</plist>\n`;

/** UIKit and SwiftUI together, on CocoaPods, with a Swift package too. */
export const IOS: Repo = {
  "README.md": "# Harbour\n\nHarbour helps sailors plan a safe passage and log it afterwards.\n\n## Setup\n\nRun pod install, then open Harbour.xcworkspace and press Run.\n",
  "Podfile": "platform :ios, '16.0'\nuse_frameworks!\n\ntarget 'Harbour' do\n  pod 'Firebase/Analytics'\n  pod 'RevenueCat', '~> 4.31'\n  pod 'SnapKit', '~> 5.6'\nend\n",
  "Podfile.lock": "PODS:\n  - Firebase/Analytics (10.18.0):\n    - Firebase/Core\n  - RevenueCat (4.31.2)\n  - SnapKit (5.6.0)\n",
  "Harbour.xcodeproj/project.pbxproj": `// !$*UTF8*$!
{
\tobjects = {
\t\tA1 = {isa = PBXFileReference; lastKnownFileType = text.plist.xml; path = "GoogleService-Info.plist"; sourceTree = "<group>"; };
\t\tA2 = {isa = PBXFileReference; lastKnownFileType = text.xcconfig; path = Secrets.xcconfig; sourceTree = "<group>"; };
\t\tA3 = {isa = PBXFileReference; path = "Pods-Harbour.debug.xcconfig"; sourceTree = "<group>"; };
\t\tP1 /* XCRemoteSwiftPackageReference */ = {
\t\t\tisa = XCRemoteSwiftPackageReference;
\t\t\trepositoryURL = "https://github.com/getsentry/sentry-cocoa.git";
\t\t\trequirement = {
\t\t\t\tkind = upToNextMajorVersion;
\t\t\t\tminimumVersion = 8.20.0;
\t\t\t};
\t\t};
\t\tC1 = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 16.0;
\t\t\t\tMACOSX_DEPLOYMENT_TARGET = 13.0;
\t\t\t\tSDKROOT = iphoneos;
\t\t\t};
\t\t};
\t\tC2 = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;
\t\t\t\tINFOPLIST_KEY_NSCameraUsageDescription = "To photograph your boat.";
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 16.0;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = test.harbour.app;
\t\t\t\tSWIFT_VERSION = 5.9;
\t\t\t};
\t\t};
\t\tC3 = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 17.0;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = test.harbour.app.widget;
\t\t\t};
\t\t};
\t};
}
`,
  "Harbour.xcodeproj/project.xcworkspace/contents.xcworkspacedata": "<Workspace/>",
  "Harbour.xcodeproj/xcshareddata/xcschemes/Harbour.xcscheme": "<Scheme/>",
  "Harbour.xcworkspace/contents.xcworkspacedata": "<Workspace/>",
  "Harbour/Info.plist": plist(["NSLocationWhenInUseUsageDescription"], "\t<key>TidesKey</key>\n\t<string>$(TIDES_API_KEY)</string>\n\t<key>CFBundleIdentifier</key>\n\t<string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>\n"),
  "Harbour/Harbour.entitlements": plist(["aps-environment", "com.apple.developer.applesignin"]),
  "Harbour/HarbourApp.swift": "import SwiftUI\nimport FirebaseCore\n\n@main\nstruct HarbourApp: App {\n  init() { FirebaseApp.configure() }\n  var body: some Scene {\n    WindowGroup {\n      RootView()\n    }\n  }\n}\n",
  "Harbour/RootView.swift": "import SwiftUI\n\nstruct RootView: View {\n  var body: some View {\n    TabView {\n      PassageListView()\n      SettingsView()\n    }\n  }\n}\n",
  "Harbour/Passages/PassageListView.swift": "import SwiftUI\n\nstruct PassageListView: View {\n  @State private var adding = false\n  var body: some View {\n    NavigationStack {\n      List { ForEach(passages) { p in NavigationLink(destination: PassageDetailView(passage: p)) { PassageRow(passage: p) } } }\n        .navigationTitle(\"Passages\")\n        .sheet(isPresented: $adding) { NewPassageView() }\n    }\n  }\n}\n\nstruct PassageRow: View {\n  var body: some View { Text(\"row\") }\n}\n",
  "Harbour/Passages/PassageDetailView.swift": "import SwiftUI\n\nstruct PassageDetailView: View {\n  var body: some View { TideChart() }\n}\n\nstruct TideChart: View {\n  var body: some View { Canvas { _, _ in } }\n}\n\nprivate struct HiddenPage: View { var body: some View { EmptyView() } }\n",
  "Harbour/Passages/NewPassageView.swift": "import SwiftUI\n\nstruct NewPassageView: View {\n  var body: some View { Form { } }\n}\n",
  "Harbour/Settings/SettingsView.swift": "import SwiftUI\n\nstruct SettingsView: View {\n  var body: some View { Form { }.navigationTitle(\"Settings\") }\n}\n",
  "Harbour/Legacy/LogbookViewController.swift": "import UIKit\nimport SnapKit\n\nfinal class LogbookViewController: UIViewController {\n}\n\nclass BaseViewController: UIViewController {}\n\nclass LogbookCell: UITableViewCell {}\n",
  "Harbour/Data/Passage.swift": "import SwiftData\n\n@Model\nfinal class Passage {\n  var name: String\n  var skipperEmail: String\n  @Relationship(deleteRule: .cascade) var legs: [Leg]\n}\n\n@Model\nfinal class Leg {\n  var distance: Double\n}\n",
  "Harbour/Secrets.example.xcconfig": "TIDES_API_KEY = put-yours-here\n",
  "HarbourTests/PassageTests.swift": "import XCTest\nfinal class PassageTests: XCTestCase {}\n",
  "Pods/SnapKit/Source/ConstraintViewController.swift": "class ConstraintViewController: UIViewController {}\n",
};

/** The modern layout: build rules of its own under build-logic, a feature split into api and impl, screens by key, two flavours. */
export const ANDROID_MODULAR: Repo = {
  "README.md": "![Kestrel](docs/kestrel.png)\n\nKestrel, the app for bird counts\n================================\n\n**Learn how this app was built in the [guide](docs/Guide.md).**\n\nKestrel lets volunteers count birds together and share what they saw.\n\nChange the run configuration to `app`.\n\n```\n./gradlew installDemoDebug\n```\n",
  "gradlew": "#!/bin/sh\n",
  "settings.gradle.kts": "pluginManagement {\n  includeBuild(\"build-logic\")\n}\nrootProject.name = \"kestrel\"\ninclude(\":app\")\ninclude(\":app-parts-catalog\")\ninclude(\":core:testing\")\ninclude(\":core:network\")\ninclude(\":feature:sightings:api\")\ninclude(\":feature:sightings:impl\")\ninclude(\":feature:settings:impl\")\ncheck(JavaVersion.current().isCompatibleWith(JavaVersion.VERSION_17)) { \"Kestrel needs JDK 17\" }\n",
  "build.gradle.kts": "plugins {\n  alias(libs.plugins.android.application) apply false\n  alias(libs.plugins.gms) apply false\n}\n",
  "gradle/libs.versions.toml": `[versions]
gradlePlugin = "9.0.0"
kotlin = "2.3.0"
hilt = "2.59"
firebaseBom = "33.7.0"
gms = "4.4.4"
room = "2.8.3"
work = "2.10.0"
glide = "4.16.0"

[libraries]
androidx-compose-material3 = { group = "androidx.compose.material3", name = "material3" }
firebase-analytics = { group = "com.google.firebase", name = "firebase-analytics" }
firebase-bom = { group = "com.google.firebase", name = "firebase-bom", version.ref = "firebaseBom" }
hilt-android = { group = "com.google.dagger", name = "hilt-android", version.ref = "hilt" }
hilt-android-testing = { group = "com.google.dagger", name = "hilt-android-testing", version.ref = "hilt" }
room-runtime = { group = "androidx.room", name = "room-runtime", version.ref = "room" }
work-ktx = { group = "androidx.work", name = "work-runtime-ktx", version.ref = "work" }
glide = { group = "com.github.bumptech.glide", name = "glide", version.ref = "glide" }
kotlin-gradlePlugin = { group = "org.jetbrains.kotlin", name = "kotlin-gradle-plugin", version.ref = "kotlin" }

[bundles]
storage = ["room-runtime"]

[plugins]
android-application = { id = "com.android.application", version.ref = "gradlePlugin" }
gms = { id = "com.google.gms.google-services", version.ref = "gms" }
kestrel-android-application = { id = "kestrel.android.application" }
kestrel-android-application-firebase = { id = "kestrel.android.application.firebase" }
kestrel-android-application-flavors = { id = "kestrel.android.application.flavors" }
kestrel-android-library = { id = "kestrel.android.library" }
`,
  "build-logic/settings.gradle.kts": "rootProject.name = \"build-logic\"\ninclude(\":convention\")\n",
  "build-logic/convention/build.gradle.kts": `plugins { \`kotlin-dsl\` }
dependencies { compileOnly(libs.kotlin.gradlePlugin) }
gradlePlugin {
  plugins {
    register("androidApplication") {
      id = libs.plugins.kestrel.android.application.asProvider().get().pluginId
      implementationClass = "AndroidApplicationConventionPlugin"
    }
    register("androidFirebase") {
      id = libs.plugins.kestrel.android.application.firebase.get().pluginId
      implementationClass = "AndroidFirebaseConventionPlugin"
    }
    register("androidFlavors") {
      id = "kestrel.android.application.flavors"
      implementationClass = "AndroidFlavorsConventionPlugin"
    }
    register("androidLibrary") {
      id = libs.plugins.kestrel.android.library.get().pluginId
      implementationClass = "AndroidLibraryConventionPlugin"
    }
  }
}
`,
  "build-logic/convention/src/main/kotlin/AndroidApplicationConventionPlugin.kt": "import org.gradle.api.Project\n\nclass AndroidApplicationConventionPlugin : Plugin<Project> {\n  override fun apply(target: Project) = with(target) {\n    apply(plugin = \"com.android.application\")\n    extensions.configure<ApplicationExtension> { configureKotlinAndroid(this) }\n  }\n}\n",
  "build-logic/convention/src/main/kotlin/AndroidFirebaseConventionPlugin.kt": "import org.gradle.api.Project\n\nclass AndroidFirebaseConventionPlugin : Plugin<Project> {\n  override fun apply(target: Project) = with(target) {\n    apply(plugin = \"com.google.gms.google-services\")\n    dependencies {\n      \"implementation\"(platform(libs.findLibrary(\"firebase-bom\").get()))\n      \"implementation\"(libs.findLibrary(\"firebase.analytics\").get())\n    }\n  }\n}\n",
  "build-logic/convention/src/main/kotlin/AndroidFlavorsConventionPlugin.kt": "import org.gradle.api.Project\n\nclass AndroidFlavorsConventionPlugin : Plugin<Project> {\n  override fun apply(target: Project) = with(target) {\n    extensions.configure<ApplicationExtension> { configureFlavors(this) }\n  }\n}\n",
  "build-logic/convention/src/main/kotlin/AndroidLibraryConventionPlugin.kt": "import org.gradle.api.Project\n\nclass AndroidLibraryConventionPlugin : Plugin<Project> {\n  override fun apply(target: Project) = with(target) { apply(plugin = \"com.android.library\") }\n}\n",
  "build-logic/convention/src/main/kotlin/test/kestrel/KotlinAndroid.kt": "package test.kestrel\n\nimport org.gradle.api.Project\n\ninternal fun Project.configureKotlinAndroid(extension: CommonExtension) {\n  extension.apply {\n    compileSdk = 37\n    defaultConfig.apply { minSdk = 24 }\n    compileOptions.apply { sourceCompatibility = JavaVersion.VERSION_11 }\n  }\n  val strict = providers.gradleProperty(\"warningsAsErrors\").map { it.toBoolean() }.orElse(false)\n}\n",
  "build-logic/convention/src/main/kotlin/test/kestrel/KestrelFlavor.kt": "package test.kestrel\n\nimport org.gradle.api.Project\n\nenum class FlavorDimension {\n  contentType,\n}\n\nenum class KestrelFlavor(val dimension: FlavorDimension, val suffix: String? = null) {\n  demo(FlavorDimension.contentType, suffix = \".demo\"),\n  prod(FlavorDimension.contentType),\n}\n\nfun configureFlavors(extension: CommonExtension) {\n  extension.apply {\n    FlavorDimension.entries.forEach { flavorDimensions += it.name }\n    productFlavors {\n      KestrelFlavor.entries.forEach { flavor ->\n        register(flavor.name) { dimension = flavor.dimension.name }\n      }\n    }\n  }\n}\n",
  "app/build.gradle.kts": "plugins {\n  alias(libs.plugins.kestrel.android.application)\n  alias(libs.plugins.kestrel.android.application.flavors)\n  alias(libs.plugins.kestrel.android.application.firebase)\n}\n\nandroid {\n  namespace = \"test.kestrel\"\n  defaultConfig { applicationId = \"test.kestrel\" }\n  buildTypes {\n    release { isMinifyEnabled = providers.gradleProperty(\"minifyWithR8\").map(String::toBooleanStrict).getOrElse(true) }\n  }\n}\n\ndependencies {\n  implementation(projects.feature.sightings.impl)\n  implementation(libs.androidx.compose.material3)\n  implementation(libs.hilt.android)\n  implementation(libs.work.ktx)\n  implementation(libs.bundles.storage)\n}\n",
  "app/google-services.json": "{}\n",
  "app/src/main/AndroidManifest.xml": "<manifest xmlns:android=\"http://schemas.android.com/apk/res/android\" xmlns:tools=\"http://schemas.android.com/tools\">\n  <uses-permission android:name=\"com.google.android.gms.permission.AD_ID\" tools:node=\"remove\"/>\n  <uses-permission android:name=\"android.permission.POST_NOTIFICATIONS\"/>\n  <application android:name=\".KestrelApplication\">\n    <activity android:name=\".MainActivity\" android:exported=\"true\">\n      <intent-filter><action android:name=\"android.intent.action.MAIN\"/><category android:name=\"android.intent.category.LAUNCHER\"/></intent-filter>\n    </activity>\n  </application>\n</manifest>\n",
  "app/src/main/kotlin/test/kestrel/KestrelApplication.kt": "@HiltAndroidApp\nclass KestrelApplication : Application()\n",
  "app/src/main/kotlin/test/kestrel/MainActivity.kt": "class MainActivity : ComponentActivity() {\n  override fun onCreate(state: Bundle?) { setContent { KestrelApp() } }\n}\n",
  "app/src/main/kotlin/test/kestrel/ui/KestrelApp.kt": "@Composable\nfun KestrelApp() {\n  val entries = entryProvider { sightingsEntry(navigator) }\n  NavDisplay(entries = entries)\n}\n",
  "app/src/testDemo/kotlin/test/kestrel/ui/KestrelAppTest.kt": "class KestrelAppTest\n",
  "app/src/androidTest/kotlin/test/kestrel/ui/NavigationTest.kt": "class NavigationTest\n",
  "app-parts-catalog/build.gradle.kts": "plugins { alias(libs.plugins.kestrel.android.application) }\nandroid { defaultConfig { applicationId = \"test.kestrel.parts\" } }\n",
  "app-parts-catalog/src/main/AndroidManifest.xml": "<manifest><application><activity android:name=\".PartsActivity\"><intent-filter><category android:name=\"android.intent.category.LAUNCHER\"/></intent-filter></activity></application></manifest>\n",
  "app-parts-catalog/src/main/kotlin/test/kestrel/parts/PartsActivity.kt": "class PartsActivity : ComponentActivity()\n",
  "core/testing/build.gradle.kts": "plugins { alias(libs.plugins.kestrel.android.library) }\ndependencies { implementation(libs.hilt.android.testing) }\n",
  "core/testing/src/main/kotlin/test/kestrel/core/testing/FakeScreen.kt": "@Composable\nfun FakeScreen() {}\n",
  "core/network/build.gradle.kts": "plugins { alias(libs.plugins.kestrel.android.library) }\n\nval backendUrl = providers.fileContents(rootProject.file(\"local.properties\")).asText.map { text ->\n  val properties = Properties()\n  properties.load(StringReader(text))\n  properties[\"BACKEND_URL\"]\n}.orElse(\"http://example.test\")\n",
  "core/network/src/main/kotlin/test/kestrel/core/network/Api.kt": "interface Api\n",
  "feature/sightings/api/build.gradle.kts": "plugins { alias(libs.plugins.kestrel.android.library) }\n",
  "feature/sightings/api/src/main/kotlin/test/kestrel/feature/sightings/api/SightingsNavKey.kt": "@Serializable\nobject SightingsNavKey : NavKey\n@Serializable\nclass BirdNavKey(val id: String) : NavKey\n",
  "feature/sightings/impl/build.gradle.kts": "plugins { alias(libs.plugins.kestrel.android.library) }\n",
  "feature/sightings/impl/src/main/kotlin/test/kestrel/feature/sightings/impl/SightingsScreen.kt": "@Composable\ninternal fun SightingsScreen(onBird: (String) -> Unit, viewModel: SightingsViewModel = hiltViewModel()) {}\n\n@Composable\nfun EmptyDetail() {}\n\n@Composable\nfun DeleteDialog() {}\n",
  "feature/sightings/impl/src/main/kotlin/test/kestrel/feature/sightings/impl/BirdDetail.kt": "@Composable\nfun BirdDetail(id: String) {}\n",
  "feature/sightings/impl/src/main/kotlin/test/kestrel/feature/sightings/impl/navigation/SightingsEntryProvider.kt": "fun EntryProviderScope<NavKey>.sightingsEntry(navigator: Navigator) {\n  entry<SightingsNavKey>(\n    metadata = ListDetailSceneStrategy.listPane {\n      EmptyDetail()\n    },\n  ) { key ->\n    SightingsScreen(onBird = { navigator.navigate(BirdNavKey(it)) })\n  }\n  entry<BirdNavKey> { key ->\n    BirdDetail(id = key.id)\n  }\n}\n",
  "feature/settings/impl/build.gradle.kts": "plugins { alias(libs.plugins.kestrel.android.library) }\n",
  "feature/settings/impl/src/main/kotlin/test/kestrel/feature/settings/impl/SettingsDialog.kt": "@Composable\nfun SettingsDialog(onDismiss: () -> Unit) {}\n",
};

/** Kotlin and Compose, with a version catalogue, one old XML activity and two flavours. */
export const ANDROID: Repo = {
  "README.md": "# Lantern\n\nLantern shows cyclists which roads are lit at night.\n\n## Run it\n\nUse ./gradlew installStagingDebug with a phone connected.\n",
  "settings.gradle.kts": "rootProject.name = \"Lantern\"\ninclude(\":app\")\ninclude(\":core:network\")\n",
  "gradlew": "#!/bin/sh\n",
  "build.gradle.kts": "plugins {\n  alias(libs.plugins.android.application) apply false\n  alias(libs.plugins.google.services) apply false\n}\n",
  "gradle/libs.versions.toml": "[versions]\nkotlin = \"2.0.21\"\ncompileSdk = \"35\"\nroom = \"2.6.1\"\n\n[libraries]\nandroidx-compose-ui = { module = \"androidx.compose.ui:ui\", version = \"1.7.0\" }\nfirebase-bom = { module = \"com.google.firebase:firebase-bom\", version = \"33.0.0\" }\nroom-runtime = { group = \"androidx.room\", name = \"room-runtime\", version.ref = \"room\" }\nstripe = { module = \"com.stripe:stripe-android\", version = \"20.0.0\" }\n\n[plugins]\nandroid-application = { id = \"com.android.application\", version = \"8.5.0\" }\ngoogle-services = { id = \"com.google.gms.google-services\", version = \"4.4.0\" }\n",
  "app/build.gradle.kts": `plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.google.services)
}
val localProperties = Properties().apply { load(rootProject.file("local.properties").inputStream()) }
android {
  namespace = "test.lantern.app"
  compileSdk = libs.versions.compileSdk.get().toInt()
  defaultConfig {
    applicationId = "test.lantern.app"
    minSdk = 26
    buildConfigField("String", "MAPS_KEY", "\\"\${localProperties.getProperty("MAPS_KEY")}\\"")
    buildConfigField("String", "API_URL", "\\"https://api.lantern.test\\"")
  }
  flavorDimensions += "stage"
  productFlavors {
    create("live") { dimension = "stage" }
    create("staging") { dimension = "stage" }
  }
  kotlin { jvmToolchain(17) }
}
dependencies {
  implementation(libs.androidx.compose.ui)
  implementation(platform(libs.firebase.bom))
  implementation(libs.room.runtime)
  implementation("io.sentry:sentry-android:7.14.0")
  implementation("com.squareup.retrofit2:retrofit:2.11.0")
}
`,
  "core/network/build.gradle.kts": "plugins { id(\"com.android.library\") }\n",
  "app/src/main/AndroidManifest.xml": `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.INTERNET" />
  <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
  <!-- <uses-permission android:name="android.permission.CAMERA" /> -->
  <application android:name=".LanternApplication">
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>
    <activity android:name="test.lantern.app.about.LicencesActivity" />
    <activity android:name="com.stripe.android.view.PaymentAuthActivity" />
  </application>
</manifest>
`,
  "app/src/main/java/test/lantern/app/LanternApplication.kt": "class LanternApplication : Application()\n",
  "app/src/main/java/test/lantern/app/MainActivity.kt": "class MainActivity : ComponentActivity() {\n  override fun onCreate(b: Bundle?) { setContent { LanternTheme { LanternNavHost() } } }\n}\n",
  "app/src/main/java/test/lantern/app/about/LicencesActivity.kt": "class LicencesActivity : AppCompatActivity()\n",
  "app/src/main/java/test/lantern/app/LanternNavHost.kt": `@Composable
fun LanternNavHost(nav: NavHostController = rememberNavController()) {
  NavHost(nav, startDestination = "map") {
    composable("map") { MapScreen(onOpen = { nav.navigate("road/$it") }) }
    composable(route = "road/{id}") { entry ->
      Surface { RoadScreen(entry.arguments?.getString("id")) }
    }
    composable<Settings> { SettingsScreen() }
  }
}
`,
  "app/src/main/java/test/lantern/app/map/MapScreen.kt": "@Composable\nfun MapScreen(onOpen: (String) -> Unit) { Column { RoadCard() } }\n\n@Composable\nfun RoadCard() {}\n",
  "app/src/main/java/test/lantern/app/road/RoadScreen.kt": "@Composable\nfun RoadScreen(id: String?) {}\n\n@Preview\n@Composable\nfun RoadScreenPreview() {}\n",
  "app/src/main/java/test/lantern/app/settings/SettingsScreen.kt": "@Composable\ninternal fun SettingsScreen() {}\n",
  "app/src/main/java/test/lantern/app/data/Road.kt": "import androidx.room.Entity\n\n@Entity(tableName = \"roads\")\ndata class Road(\n  @PrimaryKey val id: String,\n  val latitude: Double,\n)\n",
  "app/src/test/java/test/lantern/app/MapTest.kt": "class MapTest {}\n",
};

export const FLUTTER: Repo = {
  "README.md": "# Allotment\n\nAllotment tells growers what to plant this week, wherever they are.\n",
  "pubspec.yaml": "name: allotment\ndescription: \"A new Flutter project.\"\nversion: 1.2.0+4\n\nenvironment:\n  sdk: ^3.5.0\n  flutter: \">=3.24.0\"\n\ndependencies:\n  flutter:\n    sdk: flutter\n  go_router: ^14.2.0\n  flutter_riverpod: ^2.5.1\n  firebase_core: ^3.3.0\n  purchases_flutter: ^8.1.0\n  sentry_flutter: ^8.8.0\n\ndev_dependencies:\n  build_runner: ^2.4.0\n  flutter_test:\n    sdk: flutter\n\nflutter:\n  uses-material-design: true\n",
  "lib/main.dart": "import 'package:flutter/material.dart';\n\nconst apiUrl = String.fromEnvironment('API_URL');\n\nvoid main() => runApp(const AllotmentApp());\n\nclass AllotmentApp extends StatelessWidget {\n  Widget build(BuildContext context) => MaterialApp.router(routerConfig: router);\n}\n",
  "lib/router.dart": "final router = GoRouter(\n  routes: [\n    GoRoute(\n      path: '/',\n      builder: (context, state) => const HomeScreen(),\n      routes: [\n        GoRoute(path: 'plants/:id', builder: (context, state) => PlantDetails(id: state.pathParameters['id']!)),\n      ],\n    ),\n    GoRoute(path: '/old', redirect: (_, __) => '/'),\n  ],\n);\n",
  "lib/home/home_screen.dart": "class HomeScreen extends ConsumerWidget {\n  Widget build(BuildContext context, WidgetRef ref) => const PlantTile();\n}\n\nclass PlantTile extends StatelessWidget {}\n",
  "lib/plants/plant_details.dart": "part 'plant_details.g.dart';\n\nclass PlantDetails extends StatefulWidget {\n  const PlantDetails({required this.id});\n}\n",
  "lib/settings/settings_page.dart": "class SettingsPage extends StatefulWidget {}\n",
  "ios/Podfile": "platform :ios, '13.0'\n",
  "ios/Runner.xcodeproj/project.pbxproj": "C1 = {\nisa = XCBuildConfiguration;\nbuildSettings = {\nIPHONEOS_DEPLOYMENT_TARGET = 13.0;\n};\n};\n",
  "ios/Runner/AppDelegate.swift": "import Flutter\nimport UIKit\n\n@main\n@objc class AppDelegate: FlutterAppDelegate {}\n",
  "ios/Runner/Info.plist": plist(["NSPhotoLibraryUsageDescription"]),
  "android/app/build.gradle": "plugins {\n  id \"com.android.application\"\n  id \"com.google.gms.google-services\"\n}\nandroid {\n  namespace = \"test.allotment\"\n  compileSdk = flutter.compileSdkVersion\n  defaultConfig {\n    applicationId = \"test.allotment\"\n    minSdk = 23\n  }\n}\n",
  "android/app/src/main/AndroidManifest.xml": "<manifest>\n  <uses-permission android:name=\"android.permission.POST_NOTIFICATIONS\"/>\n  <application><activity android:name=\".MainActivity\"/></application>\n</manifest>\n",
  "android/app/src/main/kotlin/test/allotment/MainActivity.kt": "class MainActivity : FlutterActivity()\n",
  "test/home_test.dart": "void main() {}\n",
};

export const EXPO: Repo = {
  "README.md": "# Kettle\n\nKettle finds the nearest café with a free table, and holds it for you.\n",
  "package.json": JSON.stringify({ name: "kettle", main: "expo-router/entry", scripts: { start: "expo start", test: "jest" }, engines: { node: "22" }, dependencies: { expo: "~52.0.0", "expo-router": "~4.0.0", react: "18.3.1", "react-native": "0.76.3", "react-native-purchases": "^8.2.0", "@sentry/react-native": "~6.1.0", "@react-native-firebase/app": "^21.0.0" }, devDependencies: { jest: "^29" } }),
  "app.json": JSON.stringify({ expo: { name: "Kettle", ios: { googleServicesFile: "./GoogleService-Info.plist", infoPlist: { NSLocationWhenInUseUsageDescription: "To find cafés near you." } }, android: { googleServicesFile: "./google-services.json", permissions: ["android.permission.CAMERA"] } } }),
  "app/_layout.tsx": "export default function Layout() { return <Stack><Stack.Screen name=\"(tabs)\" /></Stack>; }\n",
  "app/(tabs)/_layout.tsx": "export default function Tabs() {}\n",
  "app/(tabs)/index.tsx": "export default function Home() {}\n",
  "app/(tabs)/saved.tsx": "export default function Saved() {}\n",
  "app/cafe/[id].tsx": "export default function Cafe() { return process.env.EXPO_PUBLIC_API_URL; }\n",
  "app/+not-found.tsx": "export default function NotFound() {}\n",
  ".env.example": "EXPO_PUBLIC_API_URL=\n",
};

/** React Native without Expo: named screens, its own Xcode and Gradle projects. */
export const REACT_NATIVE: Repo = {
  "README.md": "# Tandem\n\nTandem pairs people learning a language with somebody who speaks it.\n\n```\nyarn ios\n```\n",
  "package.json": JSON.stringify({ name: "tandem", scripts: { start: "react-native start", ios: "react-native run-ios", test: "jest" }, engines: { node: ">=20" }, dependencies: { react: "18.3.1", "react-native": "0.76.3", "@react-navigation/native": "^7.0.0", "@react-navigation/native-stack": "^7.0.0" } }),
  "yarn.lock": "",
  "index.js": "AppRegistry.registerComponent(appName, () => App);\n",
  "App.tsx": "export default function App() { return <RootNavigator />; }\n",
  "Gemfile": "source 'https://rubygems.org'\ngem 'cocoapods', '~> 1.15'\n",
  "src/navigation/RootNavigator.tsx": "const Stack = createNativeStackNavigator();\nexport const RootNavigator = () => (\n  <Stack.Navigator>\n    <Stack.Screen name=\"Lessons\" component={LessonsScreen} options={() => ({ title: 'Lessons' })} />\n    <Stack.Screen\n      name=\"Chat\"\n      component={ChatScreen}\n    />\n    <Stack.Screen name=\"Main\" component={MainTabs} />\n  </Stack.Navigator>\n);\nconst MainTabs = createBottomTabNavigator({\n  screens: {\n    Profile: ProfileScreen,\n    Help: { screen: HelpScreen, options: { title: 'Help' } },\n  },\n});\n",
  "src/screens/LessonsScreen.tsx": "export function LessonsScreen() {}\n",
  "src/screens/ChatScreen.tsx": "export function ChatScreen() {}\n",
  "src/screens/ProfileScreen.tsx": "export function ProfileScreen() {}\n",
  "src/screens/HelpScreen.tsx": "export function HelpScreen() {}\n",
  "ios/Podfile": "platform :ios, min_ios_version_supported\n",
  "ios/Tandem.xcodeproj/project.pbxproj": "C1 = {\nisa = XCBuildConfiguration;\nbuildSettings = {\nIPHONEOS_DEPLOYMENT_TARGET = 15.1;\n};\n};\n",
  "ios/Tandem/Info.plist": plist(["NSMicrophoneUsageDescription"]),
  "ios/Tandem/AppDelegate.swift": "class AppDelegate: UIResponder {}\n",
  "android/build.gradle": "buildscript {\n  ext {\n    minSdkVersion = 24\n    compileSdkVersion = 35\n  }\n}\n",
  "android/app/build.gradle": "apply plugin: \"com.android.application\"\nandroid {\n  namespace \"test.tandem\"\n  compileSdk rootProject.ext.compileSdkVersion\n  defaultConfig {\n    applicationId \"test.tandem\"\n    minSdkVersion rootProject.ext.minSdkVersion\n  }\n}\n",
  "android/app/src/main/AndroidManifest.xml": "<manifest><application><activity android:name=\".MainActivity\"/></application></manifest>",
  "android/app/src/main/java/test/tandem/MainActivity.kt": "class MainActivity : ReactActivity()\n",
};

export const LARAVEL: Repo = {
  "README.md": "# Ledger\n\nLedger keeps a small charity's books and files its yearly return.\n\nRun php artisan serve to start it.\n",
  "composer.json": JSON.stringify({ require: { php: "^8.2", "laravel/framework": "^11.0", "stripe/stripe-php": "^13" }, "require-dev": { "phpunit/phpunit": "^11" } }),
  "package.json": JSON.stringify({ private: true, scripts: { dev: "vite", build: "vite build" }, devDependencies: { vite: "^5", tailwindcss: "^3" } }),
  "artisan": "#!/usr/bin/env php\n",
  ".env.example": "APP_KEY=\nDB_CONNECTION=mysql\nCHARITY_API_KEY=\n",
  "config/services.php": "<?php return ['charity' => ['key' => env('CHARITY_API_KEY')]];\n",
  "routes/web.php": "<?php\nRoute::get('/', [HomeController::class, 'index']);\nRoute::get('/donations', [DonationController::class, 'index']);\n",
  "database/migrations/2025_01_01_000000_create_donors_table.php": "<?php\nreturn new class extends Migration {\n  public function up(): void {\n    Schema::create('donors', function (Blueprint $table) {\n      $table->id();\n      $table->string('full_name');\n      $table->string('email')->unique();\n      $table->index('email');\n    });\n    Schema::create('cache', function (Blueprint $table) { $table->string('key'); });\n  }\n  public function down(): void { Schema::dropIfExists('donors'); }\n};\n",
  "database/migrations/2025_01_02_000000_create_donations_table.php": "<?php\nreturn new class extends Migration {\n  public function up(): void {\n    Schema::create('donations', function (Blueprint $table) {\n      $table->id();\n      $table->foreignId('donor_id')->constrained();\n      $table->integer('pence');\n    });\n  }\n};\n",
  "tests/Feature/DonationTest.php": "<?php class DonationTest extends TestCase {}\n",
};

export const WORDPRESS_THEME: Repo = {
  "README.md": "# Orchard\n\nThe theme behind a cider maker's shop, with a page for every variety.\n",
  "style.css": "/*\nTheme Name: Orchard\nDescription: A cider maker's shop.\nRequires at least: 6.4\nRequires PHP: 8.1\n*/\nbody { margin: 0 }\n",
  "functions.php": "<?php\nadd_action('after_setup_theme', function () { add_theme_support('woocommerce'); });\n",
  "header.php": "<?php wp_head(); ?>\n",
  "index.php": "<?php get_header(); ?>\n",
  "front-page.php": "<?php get_header(); ?>\n",
  "single-variety.php": "<?php get_header(); ?>\n",
  "page-templates/landing.php": "<?php\n/*\nTemplate Name: Landing\n*/\n",
};

export const WORDPRESS_PLUGIN: Repo = {
  "readme.txt": "=== Opening Hours ===\nContributors: somebody\nTags: hours, shops, opening, times\nStable tag: 1.2\n\nShows when a shop is open.\n",
  "opening-hours.php": "<?php\n/**\n * Plugin Name: Opening Hours\n * Description: Shows when each shop is open, and closes it on bank holidays.\n * Requires at least: 6.0\n */\nregister_activation_hook(__FILE__, function () { wp_schedule_event(time(), 'daily', 'opening_hours_refresh'); });\n",
  "includes/api.php": "<?php\nadd_action('rest_api_init', function () {\n  register_rest_route('opening-hours/v1', '/shops', [\n    'methods' => 'GET',\n    'callback' => 'opening_hours_shops',\n  ]);\n  register_rest_route('opening-hours/v1', '/shops/(?P<id>\\d+)', array('methods' => WP_REST_Server::CREATABLE));\n});\nadd_action('wp_ajax_opening_hours_save', 'opening_hours_save');\n",
  "phpunit.xml.dist": "<phpunit/>",
};

export const FASTAPI: Repo = {
  "README.md": "# Ferry\n\nFerry works out the cheapest way to move a parcel between two islands.\n\nStart it with uvicorn ferry.main:app.\n",
  "pyproject.toml": "[project]\nname = \"ferry\"\nrequires-python = \">=3.12\"\ndependencies = [\n  \"fastapi>=0.115\",\n  \"uvicorn>=0.30\",\n  \"sqlalchemy>=2.0\",\n]\n",
  "uv.lock": "",
  "alembic.ini": "[alembic]\n",
  "ferry/main.py": "from fastapi import FastAPI\n\napp = FastAPI()\n\n\n@app.get(\"/quotes/{parcel_id}\")\nasync def quote(parcel_id: str): ...\n",
  "ferry/models.py": "from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship\nfrom sqlalchemy import ForeignKey\n\n\nclass Base(DeclarativeBase):\n    pass\n\n\nclass Sender(Base):\n    __tablename__ = \"senders\"\n    id: Mapped[int] = mapped_column(primary_key=True)\n    email: Mapped[str]\n    parcels: Mapped[list[\"Parcel\"]] = relationship(back_populates=\"sender\")\n\n\nclass Parcel(Base):\n    __tablename__ = \"parcels\"\n    id: Mapped[int] = mapped_column(primary_key=True)\n    sender_id: Mapped[int] = mapped_column(ForeignKey(\"senders.id\"))\n    sender: Mapped[\"Sender\"] = relationship(back_populates=\"parcels\")\n",
  "tests/test_quotes.py": "def test_quote(): ...\n",
};

export const RAILS: Repo = {
  "README.md": "# Choir\n\nChoir keeps a singing group's rota, music and who is coming tonight.\n",
  "Gemfile": "source \"https://rubygems.org\"\nruby \"3.3.4\"\ngem \"rails\", \"~> 7.2.0\"\ngem \"sentry-ruby\"\ngroup :test do\n  gem \"rspec-rails\"\nend\n",
  "config/application.rb": "module Choir\nend\n",
  "config/routes.rb": "Rails.application.routes.draw do\n  resources :singers\nend\n",
  "bin/dev": "#!/usr/bin/env sh\n",
  "db/schema.rb": "ActiveRecord::Schema[7.2].define(version: 1) do\n  create_table \"singers\", force: :cascade do |t|\n    t.string \"first_name\"\n    t.string \"phone\"\n    t.bigint \"voice_id\"\n    t.index [\"voice_id\"], name: \"index_singers_on_voice_id\"\n  end\n\n  create_table \"voices\", force: :cascade do |t|\n    t.string \"part\"\n  end\n\n  add_foreign_key \"singers\", \"voices\"\nend\n",
  "spec/models/singer_spec.rb": "RSpec.describe Singer do\nend\n",
};

export const SPRING: Repo = {
  "README.md": "# Depot\n\nDepot tells a bus company which buses are fit to go out today.\n",
  "pom.xml": "<project>\n  <parent>\n    <groupId>org.springframework.boot</groupId>\n    <artifactId>spring-boot-starter-parent</artifactId>\n    <version>3.3.2</version>\n  </parent>\n  <properties><java.version>21</java.version></properties>\n</project>\n",
  "mvnw": "#!/bin/sh\n",
  "src/main/java/test/depot/DepotApplication.java": "package test.depot;\n\n@SpringBootApplication\npublic class DepotApplication {}\n",
  "src/main/resources/application.yml": "spring:\n  datasource:\n    url: ${DEPOT_DB_URL:jdbc:postgresql://localhost/depot}\n    password: ${DEPOT_DB_PASSWORD}\n",
  "src/test/java/test/depot/DepotTests.java": "class DepotTests {}\n",
};

export const GO: Repo = {
  "README.md": "# Buoy\n\nBuoy collects wave heights from the coast and says when it is rough.\n",
  "go.mod": "module buoy.test/buoy\n\ngo 1.23\n\nrequire (\n\tgithub.com/go-chi/chi/v5 v5.1.0\n\tgithub.com/getsentry/sentry-go v0.28.0\n\tgithub.com/stripe/stripe-go v70.0.0 // indirect\n)\n",
  "cmd/server/main.go": "package main\n\nfunc main() { os.Getenv(\"BUOY_TOKEN\") }\n",
  "cmd/backfill/main.go": "package main\n",
  "internal/wave/wave_test.go": "package wave\n",
};

/** Something Pulse has no reader for. */
export const DOTNET: Repo = {
  "README.md": "# Quarry\n\nQuarry weighs lorries in and out and writes the ticket.\n",
  "Quarry.sln": "",
  "Quarry.Web/Program.cs": "var app = builder.Build();\napp.Run();\n",
  ...Object.fromEntries(["Lorry", "Ticket", "Weighbridge", "Operator", "Site"].map((n) => [`Quarry.Web/Models/${n}.cs`, `public class ${n} {}\n`])),
};

/** The two kinds of project the map was first made for. What it says about them is kept in `unchanged.json`. */
export const NEXT: Repo = {
  "README.md": "# Tally\n\nTally counts what a small shop has left on its shelves.\n\n## Run\n```\npnpm dev\n```\n",
  "package.json": JSON.stringify({ name: "tally", packageManager: "pnpm@9.0.0", engines: { node: ">=22" }, scripts: { dev: "next dev", build: "next build", start: "next start", "db:migrate": "prisma migrate dev", test: "vitest", lint: "eslint ." }, dependencies: { next: "15.1.0", react: "19.0.0", "@prisma/client": "^6.1.0", stripe: "^17.0.0", "@sentry/nextjs": "^8.0.0" }, devDependencies: { typescript: "^5.7.0", vitest: "^2.0.0", tailwindcss: "^4.0.0" } }),
  "pnpm-lock.yaml": "", ".env.example": "DATABASE_URL=\nSTRIPE_SECRET_KEY=\n", "docker-compose.yml": "services:\n  db:\n    image: postgres:16\n", "vercel.json": "{\"crons\":[{\"path\":\"/api/cron/count\",\"schedule\":\"0 3 * * *\"}]}",
  "src/app/layout.tsx": "export default function L() {}", "src/app/page.tsx": "", "src/app/(shop)/stock/[id]/page.tsx": "", "src/app/api/stock/route.ts": "export async function GET() {}\nexport async function POST() { process.env.STRIPE_SECRET_KEY; process.env.TALLY_SECRET }",
  "src/middleware.ts": "", "prisma/schema.prisma": "model Item {\n  id String @id\n  shop Shop @relation(fields: [shopId], references: [id])\n  shopId String\n}\n\nmodel Shop {\n  id String @id\n  email String\n  items Item[]\n}\n",
};
export const DJANGO: Repo = {
  "README.md": "# Parish\n\nParish keeps a village hall's bookings and who has the key.\n",
  "requirements.txt": "Django==5.1\npsycopg==3.2\nsentry-sdk>=2.0\nstripe==10.0\n", "manage.py": "#!/usr/bin/env python\n",
  "parish/settings.py": "import os\nSECRET_KEY = os.environ['PARISH_SECRET_KEY']\n", "parish/urls.py": "urlpatterns = [path('bookings/', views.bookings), path('admin/', admin.site.urls), path('api/', include('api.urls'))]\n",
  "bookings/models.py": "from django.db import models\n\nclass Hirer(models.Model):\n    email = models.EmailField()\n\nclass Booking(models.Model):\n    hirer = models.ForeignKey(Hirer, on_delete=models.CASCADE)\n    starts = models.DateTimeField()\n",
  "bookings/tests.py": "", "docker-compose.yml": "services:\n  db:\n    image: postgres:16\n",
};
