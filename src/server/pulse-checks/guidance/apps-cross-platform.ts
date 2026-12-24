import type { GuidanceTable } from "./types";

/** Flutter, React Native and Chrome extension source checks. */
export const APPS_CROSS_PLATFORM_GUIDANCE: GuidanceTable = {
  // ── Shared by Flutter and React Native ──
  xp_ota_updates_signed: {
    problem: "App updates sent outside the stores are not signed",
    why: "These updates replace the app's code without store review. Anyone who gets into your update account could send their own code to every customer's phone.",
    fix: "For EAS Update, run `npx expo-updates codesigning:generate` and `codesigning:configure`, which set `updates.codeSigningCertificate` in the app config, and publish with `--private-key-path` (check your EAS plan includes it). For Shorebird, build releases with a patch-signing public key. Keep the private key in CI secrets and turn on two-step sign-in for the update account.",
    effort: "M",
  },
  xp_ota_rollback: {
    problem: "No plan for undoing a bad over-the-air update was found",
    why: "A faulty update can reach every customer within hours. If nobody knows how to reverse it, the app stays broken while you work it out.",
    fix: "Write the undo steps into your release guide and practise them once. In Shorebird, roll the patch back from the console; in EAS Update, run `eas update:rollback`. Release to a small group or a staging channel first and watch crash reports before sending it to everyone. The repository cannot show this, so a tested procedure is the fix.",
    effort: "S",
  },
  xp_source_maps_bundled: {
    problem: "Source map files are saved in the repository",
    why: "If they end up inside the published app, anyone can turn your app's code back into something close to the original. If they never ship, this is only tidying up.",
    fix: "Delete the `.map` files, add `*.map` to `.gitignore`, and have the release build upload them to your crash reporter instead (for example with the Sentry plugin). To check what ships, unzip the `.ipa` and `.aab` and search for files ending in `.map`.",
    effort: "S",
  },
  xp_bridge_eval: {
    problem: "The app builds and runs code from text while it is running",
    why: "If anyone can influence that text, their code runs inside your app with its permissions, such as the camera, location and saved sign-in.",
    fix: "Remove `eval()`, `new Function()` or, in Dart, `Isolate.spawnUri`. If it reads data, use `JSON.parse` or `jsonDecode`. If it evaluates user formulas, use a small expression parser. For behaviour you want to change remotely, use feature flags read as data. Turn on the ESLint rules `no-eval` and `no-new-func` to stop it coming back.",
    effort: "M",
  },
  xp_platform_parity_permissions: {
    problem: "The iOS and Android permission lists do not match up",
    why: "A feature may work on one phone and fail on the other. On iOS, using the camera or microphone without its explanation text closes the app.",
    fix: "List each feature that needs a permission and check both sides: `NS...UsageDescription` in `Info.plist` and `<uses-permission>` in `AndroidManifest.xml`. Add what is missing and delete leftovers. Android-only entries such as `INTERNET` or `VIBRATE` have no iOS match and are fine. Test each feature on a new install on both platforms.",
    effort: "S",
  },
  xp_platform_parity_version: {
    problem: "iOS shows a different version number from the rest of the project",
    why: "Support and crash reports become confusing, because \"version 2.3\" means different code on different phones.",
    fix: "Set the version only in `pubspec.yaml` (`version: 2.3.0+45`). In `ios/Runner/Info.plist` set `CFBundleShortVersionString` to `$(FLUTTER_BUILD_NAME)` and `CFBundleVersion` to `$(FLUTTER_BUILD_NUMBER)`, and let Gradle read `flutter.versionName` and `flutter.versionCode`. Build both and compare the numbers in the app's settings.",
    effort: "S",
  },
  xp_deep_link_both_platforms: {
    problem: "Links open the app on one platform but not the other",
    why: "The same link in an email opens the app for some customers and the website for others. Sign-in and invitation links are where this hurts most.",
    fix: "Add the missing side. iOS needs the Associated Domains entitlement (`applinks:yourdomain.com`) and an `apple-app-site-association` file on the site. Android needs an `https` intent filter with `android:autoVerify=\"true\"` and `/.well-known/assetlinks.json`. In Expo, set `ios.associatedDomains` and `android.intentFilters`. Tap a real link on both phones to test.",
    effort: "M",
  },
  xp_native_module_count: {
    problem: "The project has a lot of separate iOS and Android code",
    why: "Changes may need writing twice by people with different skills, which removes much of the saving of a shared app. It is a cost to weigh up, not a fault.",
    fix: "List the native files and ask of each whether a maintained package now does the job. Replace those first. Move what must stay into its own module with one documented interface (Expo Modules, a Turbo Module or a Flutter plugin using Pigeon) and tests. If the native code is the product, accept it and plan staffing to suit.",
    effort: "L",
  },
  xp_dependency_maintenance: {
    problem: "The project allows or uses an old framework version",
    why: "Old versions stop getting fixes, and sooner or later Apple or Google refuses a build made with them. The longer the wait, the bigger the upgrade.",
    fix: "For React Native, move up a version or two at a time with the Upgrade Helper, or `npx expo install --fix` after raising the Expo SDK. For Flutter, run `flutter upgrade`, raise the `environment: sdk:` lower bound in `pubspec.yaml` to the Dart 3 version you use, then `flutter pub outdated`. Test release builds on both platforms after each step.",
    effort: "L",
  },
  xp_hardcoded_dimensions: {
    problem: "Screens use fixed sizes and nothing that adapts to the phone",
    why: "A layout that looks right on the designer's phone can cut off buttons or text on a small phone, a tablet, or for someone using larger text.",
    fix: "Replace fixed widths with flexible ones: `flex`, percentages and `useWindowDimensions()` in React Native; `Expanded`, `Flexible` and `LayoutBuilder` in Flutter. Keep fixed sizes for icons and small controls. Check the smallest phone you support, a tablet, landscape, and the largest system text size.",
    effort: "M",
  },
  xp_safe_area: {
    problem: "No handling of the notch and home bar was found",
    why: "Buttons and headings can sit under the camera cut-out or the home bar, where people cannot read or tap them.",
    fix: "In React Native, wrap the app in `SafeAreaProvider` from `react-native-safe-area-context` and use its `useSafeAreaInsets()` on screens with their own header or footer. In Flutter, wrap page content in `SafeArea`. Android 15 and later draws apps edge to edge, so check a recent Android phone as well as an iPhone with a notch.",
    effort: "S",
  },
  xp_list_virtualisation: {
    problem: "Lists build every row at once, not only the visible ones",
    why: "The app is fine with a few test items, then slows or freezes for a customer with hundreds.",
    fix: "In React Native, swap the mapped array for `FlatList` or `FlashList` with a stable `keyExtractor`. In Flutter, use `ListView.builder` in place of `ListView(children: [...])`. Do not nest it in another scrolling view of the same direction. Load data in pages, then test with 1,000 rows in a release build.",
    effort: "M",
  },
  xp_image_caching: {
    problem: "Pictures from the internet are loaded without a lasting cache",
    why: "The same pictures can download again as people scroll or reopen the app, which is slow and uses their data.",
    fix: "In React Native, use the `Image` component from `expo-image` with `cachePolicy=\"disk\"`. In Flutter, use `CachedNetworkImage` from `cached_network_image` and set `memCacheWidth` close to the display size. Then reopen a screen with the network inspector running: pictures already seen should not be fetched.",
    effort: "S",
  },
  xp_error_boundary: {
    problem: "Nothing was found that catches errors across the whole app",
    why: "One unexpected error can leave a customer staring at a blank screen, and you may never hear about it.",
    fix: "In React Native, wrap the root in an error boundary such as `Sentry.ErrorBoundary`, or export `ErrorBoundary` from the Expo Router root layout, with a Try again button. In Flutter, set `FlutterError.onError` and `PlatformDispatcher.instance.onError` in `main()` and give `ErrorWidget.builder` a friendly screen. Throw a test error in a release build to prove it is shown and reported.",
    effort: "S",
  },
  xp_release_assertions: {
    problem: "Developer-only checks may run in the app customers use",
    why: "Debug code can slow the app or show messages meant for developers. Usually it is untidy, not harmful.",
    fix: "Wrap development code in `if (__DEV__) { ... }`, which the release build removes. For leftover `console.assert` and `console.log` calls, add `babel-plugin-transform-remove-console` to the `production` environment in `babel.config.js`. Run a release build and confirm the debug output has gone.",
    effort: "S",
  },
  xp_locale_formatting: {
    problem: "Dates are put together by hand, not in the user's own format",
    why: "03/04 means March to an American and April to a Briton. Someone could read a booking or payment date wrongly.",
    fix: "Use the platform formatter: `new Intl.DateTimeFormat(locale, { dateStyle: \"medium\" }).format(date)` in React Native, or `DateFormat.yMMMd(locale)` from the `intl` package in Flutter. Use `Intl.NumberFormat` or `NumberFormat.currency` for money. Keep ISO dates for storage and APIs. Check with the phone set to UK, US and German regions.",
    effort: "S",
  },
  // ── React Native ──
  rn_hermes_enabled: {
    problem: "Hermes, React Native's faster engine, is switched off",
    why: "The app takes longer to open and uses more memory, which people with older phones feel most.",
    fix: "Set `hermesEnabled=true` in `android/gradle.properties`, remove `:hermes_enabled => false` from the `Podfile`, and in Expo remove `jsEngine: \"jsc\"`. Clean, run `pod install` and rebuild. Test dates, regular expressions and any library that relied on the old engine in a release build. Confirm with `!!global.HermesInternal`.",
    effort: "M",
  },
  rn_new_architecture: {
    problem: "The app still runs on React Native's old architecture",
    why: "Newer React Native versions have removed it, so staying put means missing future fixes. Plan it as an upgrade project; customers may see smoother lists as a result.",
    fix: "Check every native package on reactnative.directory for New Architecture support and replace those without it. Then upgrade React Native a step at a time to 0.82 or later, where it is always on. On 0.76 to 0.81, remove `newArchEnabled=false` or set `newArchEnabled=true`. Test on real devices before release.",
    effort: "L",
  },
  rn_android_proguard: {
    problem: "The Android release build is not shrunk by R8",
    why: "Customers download more than they need, and the native side of the app is easier to read once unpacked.",
    fix: "Set `def enableProguardInReleaseBuilds = true` in `android/app/build.gradle`. In Expo, use `expo-build-properties` with `android.enableMinifyInReleaseBuilds: true`. Add the keep rules your native libraries document to `proguard-rules.pro`. Test the release build thoroughly, since missing rules only fail there.",
    effort: "M",
  },
  rn_list_virtualization: {
    problem: "A scrolling view may load a whole list at once",
    why: "If that list grows with a customer's data, the screen freezes while it opens. A short, fixed list is fine as it is.",
    fix: "Check whether the array inside the `ScrollView` can grow. If so, use `<FlatList data={items} renderItem={...} keyExtractor={(i) => i.id} />`, or `FlashList` from `@shopify/flash-list`, and move surrounding content into `ListHeaderComponent`. Memoise the row component. Open the screen with several hundred items to compare.",
    effort: "S",
  },
  rn_image_caching: {
    problem: "No image library with a disk cache is installed",
    why: "On Android especially, the same pictures may be downloaded again and again, costing time and mobile data.",
    fix: "Run `npx expo install expo-image` and replace React Native's `Image` with `import { Image } from \"expo-image\"` for remote pictures, adding a `placeholder` and `contentFit`. It works in bare projects once Expo modules are installed. Also make sure your image host sends a long `Cache-Control` value.",
    effort: "S",
  },
  rn_response_cache: {
    problem: "The app does not seem to keep data it has already loaded",
    why: "Going back to a screen shows a spinner for information the phone had a second ago. On a poor signal it may show nothing.",
    fix: "Add `@tanstack/react-query`, wrap the app in `QueryClientProvider`, and move fetches into `useQuery` with a `staleTime` that suits the data, for example 60 seconds. To keep data between launches, use its async-storage persister. Clear the cache with `queryClient.clear()` on sign-out so the next user never sees it.",
    effort: "M",
  },
  rn_metered_network: {
    problem: "Large transfers do not appear to check for mobile data",
    why: "Uploads, downloads and video may use up a customer's data allowance without asking them.",
    fix: "With `@react-native-community/netinfo`, read `useNetInfo()` and hold large transfers when `type === \"cellular\"` or `details?.isConnectionExpensive` is true, unless the user agrees. Add a \"Wi-Fi only\" switch and store the choice. Test by turning Wi-Fi off partway through an upload.",
    effort: "M",
  },
  // ── Flutter ──
  flutter_target_sdk: {
    problem: "The Android target version is too low or not visible in the code",
    why: "Google Play refuses updates that target an old Android version. You may only find out on release day, when a fix cannot be shipped.",
    fix: "Google Play has required API level 36 for new apps and updates since 31 August 2026. Set `targetSdk = 36` and `compileSdk = 36` in `android/app/build.gradle`, or upgrade Flutter if you use `flutter.targetSdkVersion`. To see the real value, build the bundle and check it in Play Console's App bundle explorer before release day.",
    effort: "M",
  },
  flutter_sdk_currency: {
    problem: "The project is pinned to an old Flutter version",
    why: "An old Flutter misses security fixes and support for new phones, and can leave you unable to meet Google's and Apple's upload rules.",
    fix: "Move up in steps, for example `fvm use 3.xx.x` for each stable release line, reading the breaking-change notes each time. Run `dart fix --apply`, `flutter pub upgrade --major-versions` and your tests at every step. Commit the new FVM config, then make release builds for both platforms.",
    effort: "L",
  },
  flutter_release_shrinking: {
    problem: "Shrinking is not switched on for the Android release build",
    why: "The download is larger than it needs to be, because unused Android code and images are included.",
    fix: "In `android/app/build.gradle`, under `buildTypes { release }`, set `minifyEnabled true` and `shrinkResources true` (in Kotlin files, `isMinifyEnabled` and `isShrinkResources`). Remove any `--no-shrink` build option. Add keep rules your plugins ask for and test the release build. `flutter build appbundle --analyze-size` shows the difference.",
    effort: "S",
  },
  flutter_response_cache: {
    problem: "Server responses do not appear to be kept on the phone",
    why: "Each visit to a screen may download the same data again, so the app feels slow on a weak signal.",
    fix: "If you use Dio, add `dio_cache_interceptor` with a disk store and `CachePolicy.request`, and send `Cache-Control` or `ETag` headers from the server. For data people need offline, store it in Drift or Hive and show it before refreshing. Never cache payment or sign-in responses, and clear the store on sign-out.",
    effort: "M",
  },
  flutter_image_cache: {
    problem: "No package that saves downloaded pictures to disk was found",
    why: "Flutter's own image widget forgets pictures when the app closes or memory fills. Customers pay in time and data to fetch them again.",
    fix: "Add `cached_network_image` and replace `Image.network(url)` with `CachedNetworkImage(imageUrl: url, placeholder: ..., errorWidget: ...)`. Request sizes near what you display. Test by loading a screen, restarting the app in Flight Mode and opening the same screen.",
    effort: "S",
  },
  flutter_adaptive_streaming: {
    problem: "Video may be sent at one fixed quality",
    why: "On a slow connection the video cannot drop to a lower quality, so it stops and buffers.",
    fix: "Encode videos as HLS with several quality levels, through a service such as Mux or Cloudflare Stream, and pass the `.m3u8` address to `VideoPlayerController.networkUrl`. `video_player` plays HLS on both iOS and Android. If your API already returns HLS addresses, no change is needed. Test with the network throttled part-way through a video.",
    effort: "L",
  },
  flutter_metered_network: {
    problem: "Mobile-data limits are missing or partly switched off",
    why: "Large downloads may run over a customer's mobile data, even if they chose Wi-Fi only in your settings.",
    fix: "Before large transfers, call `Connectivity().checkConnectivity()` from `connectivity_plus` and ask first if the result contains `ConnectivityResult.mobile`. If the finding mentions commented-out checks, restore them. Put the rule in one shared download service so every path obeys it. Test each download with Wi-Fi off.",
    effort: "S",
  },
  // ── Chrome extensions ──
  ext_manifest_v3: {
    problem: "The manifest uses version 2, which Chrome no longer runs",
    why: "Chrome has switched off Manifest V2 extensions and the Web Store refuses them. If this is the version you publish, customers cannot use it.",
    fix: "Set `\"manifest_version\": 3`. Move background pages to `\"background\": { \"service_worker\": \"background.js\" }` and keep state in `chrome.storage`, as the worker is stopped when idle. Replace `browser_action` with `action`, blocking `webRequest` with `declarativeNetRequest`, and bundle all remote scripts. If you already build a V3 variant, check the manifest inside the uploaded zip.",
    effort: "L",
  },
  ext_activetab_alternative: {
    problem: "The extension asks for access to every website",
    why: "Chrome warns people it can \"read and change all your data on all websites\", which puts many off installing. Store review also looks harder at it.",
    fix: "If your feature starts when someone clicks the icon, remove `<all_urls>` and use `\"permissions\": [\"activeTab\", \"scripting\"]` with `chrome.scripting.executeScript`. If it must run automatically, list only the sites it needs, or move them to `optional_host_permissions` and ask later. Reinstall it to see the new warning.",
    effort: "M",
  },
  ext_optional_permissions: {
    problem: "Several powerful permissions are all requested at install",
    why: "People see one long, worrying list before they have tried anything, and some will cancel.",
    fix: "Keep the permissions the core feature needs in `permissions`. Move the others to `optional_permissions` and call `chrome.permissions.request({ permissions: [\"history\"] })` from the click that starts that feature, handling a refusal politely. Note that existing users keep what they already granted.",
    effort: "M",
  },
  ext_icons_complete: {
    problem: "One or more standard icon sizes are missing",
    why: "Chrome stretches another size or shows a plain placeholder, so the extension looks unfinished. The 128px icon is needed for the store.",
    fix: "Export PNG icons at 16, 48 and 128 pixels and declare them: `\"icons\": { \"16\": \"icons/16.png\", \"48\": \"icons/48.png\", \"128\": \"icons/128.png\" }`. Simplify the 16px version so it reads at that size. Load the extension unpacked and check the toolbar and the extensions page.",
    effort: "S",
  },
  ext_version_format: {
    problem: "The version number is missing or in a format Chrome refuses",
    why: "The Web Store rejects the upload, so the release waits until it is corrected.",
    fix: "Set `\"version\"` to one to four numbers separated by dots, each from 0 to 65535 with no leading zeros, such as `\"1.4.2\"`. Put labels like \"1.4.2 beta\" in `version_name`. Each upload must be higher than the last. If your build copies the version from `package.json`, strip any suffix there.",
    effort: "S",
  },
  ext_short_name: {
    problem: "The extension's long name has no short version",
    why: "Chrome may cut the name off where space is tight. Nice to have: it only affects how tidy the name looks.",
    fix: "Add `\"short_name\"` to `manifest.json` with 12 characters or fewer, choosing the part people would recognise. If you use `__MSG_` translations, add a short name to each `_locales/*/messages.json` too.",
    effort: "S",
  },
  ext_minimum_chrome_version: {
    problem: "The oldest supported Chrome version is not stated",
    why: "Someone with an old browser can install the extension, find it broken and leave a bad review.",
    fix: "Find the newest Chrome feature you use in the Chrome extensions API reference, which lists the version each arrived in, and set it, for example `\"minimum_chrome_version\": \"120\"`. Test on that version. People already on older browsers stop getting updates, so do not set it higher than you need.",
    effort: "S",
  },
  ext_listing_complete: {
    problem: "The manifest lacks details the store listing needs",
    why: "Without a name, version or description the Web Store refuses the upload. Without icons, people see a grey puzzle piece.",
    fix: "In `manifest.json`, fill in `name` (75 characters at most), `version`, `description` (132 characters at most) and `icons` at 16, 48 and 128 pixels. If your build generates the manifest, check the one in the final zip. Load it unpacked in `chrome://extensions` to catch errors before uploading.",
    effort: "S",
  },
};
