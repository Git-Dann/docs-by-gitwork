import type { GuidanceTable } from "./types";

/** Native iOS and Android source checks. */
export const APPS_NATIVE_GUIDANCE: GuidanceTable = {
  // ── iOS: data and privacy ──
  ios_x_data_protection: {
    problem: "Saved files do not state a data-protection level",
    why: "With the default level, files stay readable from the first time the passcode is entered after the phone is switched on, even while it is locked. Someone with forensic access to a lost phone could read personal data your app saved.",
    fix: "For files holding personal or financial data, write with `data.write(to: url, options: [.atomic, .completeFileProtection])`, or set the `FileProtectionType.complete` attribute through `FileManager`. Use `.completeUnlessOpen` for files a background task must keep writing. To set an app-wide default, add the Data Protection capability in Xcode. Files that hold nothing private can stay as they are.",
    effort: "S",
  },
  ios_x_biometric_fallback: {
    problem: "Face ID or Touch ID has no passcode fallback in the code read",
    why: "Biometrics lock after repeated failed attempts, and some people never set them up. Without another way in, those customers are shut out of the app.",
    fix: "Evaluate `LAPolicy.deviceOwnerAuthentication`, which offers the device passcode when biometrics fail, in place of `.deviceOwnerAuthenticationWithBiometrics`. If biometrics-only is deliberate, handle `LAError.biometryLockout` and `.biometryNotEnrolled` by sending the user to your own sign-in. Test on a simulator with Face ID not enrolled.",
    effort: "S",
  },
  ios_x_pasteboard_sensitive: {
    problem: "A password, token or card value is copied to the shared clipboard",
    why: "Other apps can read the clipboard after a paste prompt, and Universal Clipboard sends it to the person's other Apple devices. A copied secret can end up somewhere they did not intend.",
    fix: "Remove the copy action if it is not needed. If it is, call `UIPasteboard.general.setItems([[UTType.plainText.identifier: value]], options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(60)])` so the value stays on the device and expires after a minute.",
    effort: "S",
  },
  ios_x_screenshot_redaction: {
    problem: "Password or card screens are not hidden in the app switcher",
    why: "iOS takes a picture of the screen when someone leaves the app. A card number or one-time code showing at that moment is visible to anyone who opens the app switcher on that phone.",
    fix: "In SwiftUI, watch `@Environment(\\.scenePhase)` and draw an opaque cover over the content whenever it is not `.active`. In UIKit, add a cover view in `sceneWillResignActive` and remove it in `sceneDidBecomeActive`. An empty handler does nothing. Check by opening a payment screen and then the app switcher.",
    effort: "S",
  },
  ios_x_webview_js_bridge: {
    problem: "Web pages loaded in the app may be able to call native code",
    why: "The app has a native message handler and also loads pages from the internet. If one of those pages or its scripts is compromised, it could trigger app features as if your own code had asked.",
    fix: "Register `WKScriptMessageHandler` only on web views that load your own content. In `userContentController(_:didReceive:)`, reject the message unless `message.frameInfo.isMainFrame` is true and `message.frameInfo.securityOrigin.host` is on an allow-list, then validate the body. Block other hosts in the view's `WKNavigationDelegate`.",
    effort: "M",
  },
  ios_x_webview_file_access: {
    problem: "A web view is allowed to read files inside the app",
    why: "These settings let a page loaded from a local file read other files the app has stored. One injected script could then copy your customers' saved data or session.",
    fix: "Delete every use of `allowFileAccessFromFileURLs` and `allowUniversalAccessFromFileURLs`. Load bundled pages with `loadFileURL(_:allowingReadAccessTo:)`, limited to the folder that holds them, or serve them through a `WKURLSchemeHandler` on a custom scheme. Then check your bundled pages still load their scripts and images.",
    effort: "M",
  },
  ios_x_url_scheme_validation: {
    problem: "No validation of incoming deep links was found",
    why: "Any web page or app can open your app with a link it made up. If the app trusts what is in the link, a crafted one could open the wrong account screen or start an action the user did not ask for.",
    fix: "In `onOpenURL` or the scene delegate, parse the link with `URLComponents`, check the scheme and host against an allow-list, and map the path to a known route. Treat every parameter as untrusted: check its format, confirm the signed-in user may see that record, and ask before anything that changes data.",
    effort: "M",
  },
  // ── iOS: runtime ──
  ios_x_background_task_expiry: {
    problem: "Background tasks have no expiry handler in the code read",
    why: "iOS gives an app a short time to finish work after it is closed. If the task is never ended, iOS kills the app, which loses the unfinished work and makes the next launch slower.",
    fix: "Call `UIApplication.shared.beginBackgroundTask(withName:expirationHandler:)`, stop the work inside the handler, and call `endBackgroundTask(_:)` both there and when the work finishes normally. For work that needs longer, use `BGProcessingTask` or a background `URLSession`.",
    effort: "S",
  },
  ios_x_main_thread_io: {
    problem: "Some code loads data in a way that blocks until it finishes",
    why: "If this runs on the main thread, the app freezes while it waits, and on a poor signal iOS may close it. Customers see an app that hangs or crashes on the train.",
    fix: "Replace `Data(contentsOf:)` and `String(contentsOf:)` on remote URLs with `try await URLSession.shared.data(from: url)`, and replace `semaphore.wait()` around async work with `await`. Reading a small bundled file this way is fine. Confirm with the Main Thread Checker and Network Link Conditioner set to a slow profile.",
    effort: "M",
  },
  ios_x_strong_reference_cycles: {
    problem: "Few closures capture self weakly, which can leak memory",
    why: "When a stored closure holds its screen and the screen holds the closure, neither is freed. Memory grows as people move around the app until iOS closes it. This is a ratio, so some of these may be harmless.",
    fix: "Look at closures that are stored: callbacks, Combine sinks, timers and notification observers. Capture `[weak self]` in those and start with `guard let self else { return }`. Closures that run once and are released do not need it. Prove it by opening and closing each screen while watching Xcode's Memory Graph Debugger for leftovers.",
    effort: "M",
  },
  ios_x_swift_concurrency: {
    problem: "Asynchronous work relies on nested callbacks, not async/await",
    why: "Callback code is harder to change safely, so features take longer and timing bugs slip through. This is about upkeep, not a fault users can see today.",
    fix: "Move one area at a time. Wrap existing callback APIs with `withCheckedThrowingContinuation`, making sure each path resumes exactly once, then convert callers to `async` functions started from `.task` or `Task { }`. Begin with the networking layer, and write new code with async/await from now on.",
    effort: "L",
  },
  // ── iOS: build and submission ──
  ios_x_crash_symbols: {
    problem: "The release build is not set to produce crash symbols",
    why: "Crash reports arrive as memory addresses, not function names and line numbers. Your developers know the app crashed but not where, so fixes take far longer.",
    fix: "In Build Settings, set Debug Information Format (`DEBUG_INFORMATION_FORMAT`) to `dwarf-with-dsym` for the Release configuration. Keep \"Upload your app's symbols\" ticked when you distribute, and add your crash reporter's dSYM upload step. Check that a test crash shows real function names.",
    effort: "S",
  },
  ios_x_bitcode_deprecated: {
    problem: "The project still switches on Bitcode, which Apple removed",
    why: "Apple dropped Bitcode in Xcode 14 and no longer accepts builds that contain it. The leftover setting adds build warnings and can hold up a release.",
    fix: "Set `ENABLE_BITCODE = NO`, or delete the setting from every target and `.xcconfig` file. If a CocoaPods `post_install` hook turns it on, remove that too. Old binary frameworks may need updating to a build without Bitcode. Archive once to confirm the warning has gone.",
    effort: "S",
  },
  ios_x_deployment_target: {
    problem: "The app still supports an iOS version older than 15",
    why: "Every feature has to work around phones that very few people still use. That slows development and blocks newer privacy and interface features.",
    fix: "Check the iOS versions your customers use in App Store Connect analytics, then raise `IPHONEOS_DEPLOYMENT_TARGET` to at least 16.0 on every target and in the `Podfile` or `Package.swift`. Delete the `if #available` branches that no longer apply. People on older versions can still install your last compatible release.",
    effort: "M",
  },
  ios_deployment_target: {
    problem: "The minimum iOS version is old",
    why: "Supporting old versions costs development time for a small number of users and keeps the app off current SwiftUI and privacy features. It is a planning decision, not an emergency.",
    fix: "Raise `IPHONEOS_DEPLOYMENT_TARGET` to 16.0 or later once App Store Connect shows few customers would be left behind. Change it on the app, every extension and the package manifests together, then build and fix the deprecation warnings that appear.",
    effort: "M",
  },
  ios_x_localised_strings: {
    problem: "Text is written straight into screens with no translation files",
    why: "Adding a second language later will mean editing every screen. If you only ever plan to offer one language, this can wait.",
    fix: "Add a String Catalog (`Localizable.xcstrings`) in Xcode and build once: SwiftUI `Text(\"...\")` literals are collected into it automatically. In other code use `String(localized: \"...\")`. Test with the pseudolanguage option in the scheme's run settings to find text that was missed.",
    effort: "M",
  },
  ios_x_encryption_declaration: {
    problem: "The export-compliance answer is missing from the app's settings",
    why: "App Store Connect asks the encryption question for each new build and holds the build until someone answers. Testers wait and automated releases stall.",
    fix: "Add `ITSAppUsesNonExemptEncryption` to `Info.plist`. Set it to `false` if the app only uses exempt encryption, such as HTTPS and Apple's own system libraries. If you ship your own or non-standard encryption, answer Apple's export questions first. With a generated plist, use the `INFOPLIST_KEY_ITSAppUsesNonExemptEncryption` build setting.",
    effort: "S",
  },
  ios_encryption_declaration: {
    problem: "Each upload will stop to ask the encryption question",
    why: "Until someone answers by hand, the build shows as missing compliance and cannot go to testers. It is a small delay on every release.",
    fix: "Declare the answer once in `Info.plist`: `<key>ITSAppUsesNonExemptEncryption</key><false/>` is right for apps that use only HTTPS and system encryption. Apps with their own encryption need `true` and Apple's compliance code. The next upload should go straight to TestFlight without the prompt.",
    effort: "S",
  },
  ios_privacy_manifest: {
    problem: "The app has no privacy manifest file",
    why: "Apple requires apps that use certain system APIs, such as UserDefaults or file timestamps, to declare why. App Store Connect can refuse an upload that leaves this out.",
    fix: "In Xcode choose File, New, App Privacy, and add `PrivacyInfo.xcprivacy` to the app target. Under `NSPrivacyAccessedAPITypes`, list each required-reason API with an approved code, for example `CA92.1` for reading your own UserDefaults. Fill in the data you collect and any tracking domains, then use Generate Privacy Report on an archive to check it.",
    effort: "M",
  },
  ios_usage_descriptions: {
    problem: "The app asks for a permission without explaining why",
    why: "iOS closes the app when it touches the camera, location or similar without this text, and App Review rejects the build. Customers see a crash the moment they use that feature.",
    fix: "Add the missing key named in the finding to `Info.plist` (or the matching `INFOPLIST_KEY_` build setting), with a sentence saying what the user gets: `NSCameraUsageDescription` = \"Scan receipts to add them to your expenses.\" Delete the code if the permission is not needed. Test on a freshly installed app so each prompt appears.",
    effort: "S",
  },
  ios_aps_environment: {
    problem: "Push notifications are set to Apple's test environment",
    why: "Xcode normally swaps this for the live setting when you export for the App Store, so it is often harmless. If your build process does not, customers will never receive a push.",
    fix: "Use a separate entitlements file for Release with `aps-environment` set to `production`, and point `CODE_SIGN_ENTITLEMENTS` at it for that configuration. To see what really ships, run `codesign -d --entitlements - YourApp.app` on the exported build, then send a push to a TestFlight install.",
    effort: "S",
  },
  ios_background_modes_declared: {
    problem: "The app declares background modes the code read does not use",
    why: "App Review rejects apps that ask to run in the background without a feature that needs it. That can hold up a release for days.",
    fix: "Under Signing & Capabilities, Background Modes, untick each mode named in the finding that you do not use. If you do use it, make sure the feature is real and reachable, for example `allowsBackgroundLocationUpdates` for location, and explain it in the App Review notes with steps to see it working.",
    effort: "S",
  },
  ios_restricted_entitlements: {
    problem: "The app uses capabilities that need Apple's approval",
    why: "These capabilities work only once Apple has granted them to your account. If approval is missing, the release build fails to sign, and approval can take weeks.",
    fix: "Sign in to the Apple Developer site and confirm each entitlement in the finding is enabled for the App ID and included in the App Store distribution profile. Request any that are missing now. Delete ones left over from an experiment. A successful archive and App Store export proves they are in place.",
    effort: "S",
  },
  ios_invalid_plist_keys: {
    problem: "The settings file contains permission keys iOS does not recognise",
    why: "Nothing breaks, because iOS ignores them. The risk is that someone thinks a permission is explained to users when it is not.",
    fix: "Delete the keys named in the finding from `Info.plist`. Notification permission has no usage text of its own: show your own screen explaining the benefit before calling `requestAuthorization`. If a key was a misspelling, such as `NSPhotoLibraryUsageDescriptions`, replace it with the real one.",
    effort: "S",
  },
  // ── iOS: performance ──
  ios_low_data_mode: {
    problem: "The app does not appear to cut back in Low Data Mode",
    why: "People on a weak signal or small data plan download the same full-size media as people on Wi-Fi. The app feels slow and eats their allowance.",
    fix: "Watch the connection with `NWPathMonitor` and read `path.isConstrained` and `path.isExpensive`. When either is true, ask for smaller images, lower video quality and skip prefetching. Set `allowsConstrainedNetworkAccess = false` on requests that can wait. Test with Low Data Mode switched on in the phone's Settings.",
    effort: "M",
  },
  ios_adaptive_streaming: {
    problem: "Video may not adjust to the viewer's connection speed",
    why: "A plain video file has one quality. On a slow connection it stops to buffer, and viewers give up.",
    fix: "Publish video as HLS with several quality levels, using a video service such as Mux or Cloudflare Stream or your own encoder, and give `AVPlayer` the `.m3u8` address. Set `preferredPeakBitRateForExpensiveNetworks` on the player item to cap mobile data use. If your API already returns HLS addresses, this is covered.",
    effort: "L",
  },
  ios_url_cache: {
    problem: "The app does not set up storage for repeat server responses",
    why: "Screens may download the same data every time they are opened. That makes the app slower and uses more of the customer's data.",
    fix: "Give your `URLSessionConfiguration` a disk cache, for example `URLCache(memoryCapacity: 20_000_000, diskCapacity: 100_000_000)`, and have the server send `Cache-Control: private, max-age=60` or an `ETag` on data that can be reused. Leave payment and account-security responses as `no-store`. Check the second load in Instruments or a proxy.",
    effort: "M",
  },
  ios_image_cache: {
    problem: "No image cache was found, so pictures may download repeatedly",
    why: "Scrolling back up a list can fetch the same pictures again. Lists look jumpy and use mobile data for nothing.",
    fix: "Load remote images through a library with a disk cache, such as Nuke, Kingfisher or SDWebImage, in place of plain `AsyncImage`. Set a size limit on the cache. Scroll a long list down and up with a network proxy open: the second pass should make no image requests.",
    effort: "M",
  },
  ios_image_downsampling: {
    problem: "Full-size images appear to be loaded into small spaces",
    why: "A large photo shown as a thumbnail still takes the memory of the full photo. Lists stutter, and older phones may close the app.",
    fix: "Ask the server or CDN for an image near the display size. On the device, resize while decoding: `DownsamplingImageProcessor` in Kingfisher, `ImageProcessors.Resize` in Nuke, or `preparingThumbnail(of:)` on `UIImage`. Compare memory in Xcode's gauge before and after on your longest image list.",
    effort: "M",
  },
  ios_request_timeout: {
    problem: "Network requests use the default 60-second wait",
    why: "On a bad connection the app can look frozen for a full minute before it says anything. Most people will close it first.",
    fix: "Set `timeoutIntervalForRequest` on your `URLSessionConfiguration` to about 15 to 20 seconds, with a longer value only for uploads. When a request times out (`URLError.timedOut`), show a clear message and a Try again button. Test with Network Link Conditioner on 100% loss.",
    effort: "S",
  },
  ios_offline_cache_fallback: {
    problem: "No saved copy of content was found for when the signal drops",
    why: "A brief loss of connection can empty the screen, even though the phone had the information a moment ago.",
    fix: "Keep the last good response in SwiftData, Core Data or a file and show it first, then refresh. For simple cacheable GET requests, retry with `.returnCacheDataElseLoad` when the network fails. Show when the content was last updated. Test by loading a screen, switching on Flight Mode and opening it again.",
    effort: "M",
  },

  // ── Android: data and privacy ──
  android_x_allow_backup: {
    problem: "Android backs up the app's private data by default",
    why: "Files the app keeps on the phone, which can include sign-in tokens and personal data, are copied to the user's Google backup and to new phones. That may be useful, but it should be a decision.",
    fix: "If nothing needs restoring, set `android:allowBackup=\"false\"` on `<application>` in the manifest. If restore is useful, leave it on and exclude private files with `android:dataExtractionRules` (Android 12 and later) and `android:fullBackupContent` (older versions). On Android 12 and later some phones still do device-to-device transfer, so the exclusions matter.",
    effort: "S",
  },
  android_x_backup_rules: {
    problem: "Nothing is excluded from Android's automatic backup",
    why: "Tokens and local databases are backed up along with harmless preferences. A session restored onto another phone may sign someone in, or simply break.",
    fix: "Create `res/xml/data_extraction_rules.xml` with `<exclude domain=\"sharedpref\" path=\"auth.xml\"/>` and database exclusions inside both `<cloud-backup>` and `<device-transfer>`, and point `android:dataExtractionRules` at it. Add a matching `fullBackupContent` file for Android 11 and lower. Test with `adb shell bmgr backupnow <package>`, reinstall, and check what comes back.",
    effort: "S",
  },
  android_x_implicit_intent_sensitive: {
    problem: "A password or token is handed to whichever app opens the link",
    why: "This kind of request goes to any app that offers to handle it. A credential inside it leaves your app and could be logged or misused.",
    fix: "Take the credential out of the extras and the link. For your own screens, use an explicit intent: `Intent(context, TargetActivity::class.java)`. For web sign-in, use Custom Tabs with OAuth and PKCE. If a share link needs access, have the server issue a single-use, short-lived code.",
    effort: "M",
  },
  android_x_external_storage: {
    problem: "The app writes files to storage other apps can reach",
    why: "Files there stay after the app is removed, and other apps may read them. That is fine for downloads people asked for, but not for private data.",
    fix: "Keep private files in `context.filesDir` or `context.cacheDir`. For files the user wants to keep, use the system picker (`ACTION_CREATE_DOCUMENT`) or `MediaStore`. Replace `getExternalStorageDirectory()`, which modern Android restricts. If only user-requested exports go there, no change is needed.",
    effort: "M",
  },
  android_x_screenshot_flag: {
    problem: "Password or card screens can be captured in screenshots",
    why: "What is on screen also appears in the recent-apps view and in screen recordings, including those made by malicious apps. Someone's card details or code could be picked up.",
    fix: "On screens that show credentials, card details or one-time codes, call `window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)` before the content is set, and clear it on leaving. Do not set it across the whole app, as people have good reasons to take screenshots. Check that the recents preview is blank.",
    effort: "S",
  },
  android_x_sql_raw_query: {
    problem: "A database query is built by joining text together",
    why: "Text containing a quote mark can change what the query does. It can cause errors or expose personal data stored on the phone.",
    fix: "Pass values separately: `db.rawQuery(\"SELECT * FROM notes WHERE id = ?\", arrayOf(id))`, or use Room with `@Query(\"... WHERE id = :id\")`. Table and column names cannot be bound this way, so choose them from a fixed list. Test with a value that contains an apostrophe.",
    effort: "S",
  },
  android_x_signing_config_committed: {
    problem: "The app's signing password is saved in the code",
    why: "Anyone who can read the repository and gets the key file could publish an app that Android accepts as an update to yours. Deleting the line does not remove it from the history.",
    fix: "Move the passwords to CI secrets or an untracked `keystore.properties`, and read them with `System.getenv(\"KEYSTORE_PASSWORD\")`. Treat the old passwords and any committed keystore as exposed: change the passwords, and if you use Play App Signing, request an upload key reset in Play Console. Add `*.jks` and `keystore.properties` to `.gitignore`.",
    effort: "M",
  },
  // ── Android: web views and intents ──
  android_x_pending_intent_mutable: {
    problem: "Another app may be able to alter an action your app hands out",
    why: "Some notifications and widgets carry an action that runs with your app's permissions. If it can be edited, another app could change what it does. On Android 12 and later, leaving the setting out can also crash the app.",
    fix: "Add `PendingIntent.FLAG_IMMUTABLE` to every `PendingIntent.getActivity`, `getBroadcast` and `getService` call, combined with others such as `FLAG_UPDATE_CURRENT or FLAG_IMMUTABLE`. Use `FLAG_MUTABLE` only where the system must fill in data, such as inline replies, and give that intent an explicit component.",
    effort: "S",
  },
  android_x_webview_js_enabled: {
    problem: "A web view runs scripts from pages on the internet",
    why: "This is often needed, but any script on those pages, including adverts and trackers, runs inside your app. A compromised page could show your customers something fake.",
    fix: "If the page works without scripts, leave `javaScriptEnabled` off. Otherwise allow only your own HTTPS hosts in `shouldOverrideUrlLoading`, open everything else in a Custom Tab, and keep Safe Browsing on. Never attach a JavaScript interface to a view that can show other sites.",
    effort: "S",
  },
  android_x_webview_js_interface: {
    problem: "Web pages in the app can call the app's own code",
    why: "A script on a loaded page can use the features you exposed, with your app's permissions. If that page is ever compromised, so are those features on every customer's phone.",
    fix: "Replace `addJavascriptInterface` with `WebViewCompat.addWebMessageListener` from `androidx.webkit`, passing an `allowedOriginRules` set such as `setOf(\"https://app.example.com\")`. Validate every message and expose as little as possible. If the bridge is only for bundled pages, make sure that web view cannot load remote addresses at all.",
    effort: "M",
  },
  android_x_webview_file_access: {
    problem: "A web view can open files stored on the phone",
    why: "If a harmful script reaches that view, it may be able to read files the app has saved, including sign-in details.",
    fix: "Set `settings.allowFileAccess = false`, `allowFileAccessFromFileURLs = false` and `allowUniversalAccessFromFileURLs = false` on every web view. Serve bundled pages through `WebViewAssetLoader`, which gives them an `https://appassets.androidplatform.net` address, in place of `file:///android_asset/`. Then check that bundled pages still load.",
    effort: "S",
  },
  android_app_links_verified: {
    problem: "Web links to your domain are not verified for the Android app",
    why: "Links in your emails and messages open the website, or a chooser, when people already have your app installed.",
    fix: "Add `android:autoVerify=\"true\"` to the `https` intent filter and publish `https://yourdomain/.well-known/assetlinks.json` with your package name and the SHA-256 fingerprint of the Play App Signing certificate. Check with `adb shell pm get-app-links <package>`: the domain should read `verified`.",
    effort: "S",
  },
  // ── Android: build and store ──
  android_x_code_shrinking: {
    problem: "The release app is not shrunk or obfuscated",
    why: "The download is bigger than it needs to be, and anyone who unpacks the app can read its class and method names. This slows copycats down but does not replace server-side security.",
    fix: "In the release build type set `isMinifyEnabled = true` with `proguardFiles(getDefaultProguardFile(\"proguard-android-optimize.txt\"), \"proguard-rules.pro\")`. Add keep rules for classes used by reflection or JSON parsing. Test the release build fully, because problems appear there and not in debug, and upload `mapping.txt` so crash reports stay readable.",
    effort: "M",
  },
  android_minify_enabled: {
    problem: "R8 is switched off or not set for the release build",
    why: "Customers download unused code, and the app's logic is easy to read once unpacked. It is a sensible improvement, not a security hole on its own.",
    fix: "Turn on R8 with `minifyEnabled true` (Groovy) or `isMinifyEnabled = true` (Kotlin) under `buildTypes { release }`, plus `shrinkResources true`. Run your main flows on the signed release build before shipping. Compare download sizes in Play Console's app size report.",
    effort: "M",
  },
  android_x_resource_shrinking: {
    problem: "Unused images and text still ship in the release app",
    why: "A bigger download puts off people on slow connections or full phones. Your code shrinking is already on, so this is a quick win.",
    fix: "Add `isShrinkResources = true` (Kotlin) or `shrinkResources true` (Groovy) beside the minify setting in the release build type. If the app looks resources up by name with `getIdentifier`, list them in `res/raw/keep.xml` with `tools:keep`. Compare the bundle size before and after.",
    effort: "S",
  },
  android_x_root_debug_detection: {
    problem: "A debug check is written so it may loosen a release rule",
    why: "The condition joins \"is a debug build\" with \"or\", so the other half still applies in the app customers have. Something meant only for developers might be reachable.",
    fix: "Open each `BuildConfig.DEBUG ||` condition and decide what it should mean. If the feature is for developers only, use `BuildConfig.DEBUG && condition`. Better, move the debug screen or bypass into the `src/debug` source set so it is not in the release app at all. Confirm on a signed release build.",
    effort: "S",
  },
  android_x_app_bundle: {
    problem: "The release process sends an APK to Google Play",
    why: "Google Play has required the App Bundle format for new apps since August 2021. App Bundles also give each customer a smaller download.",
    fix: "Change the pipeline to run `./gradlew bundleRelease` and upload `app/build/outputs/bundle/release/app-release.aab`. In fastlane use `aab:` in place of `apk:`; in the `upload-google-play` action, point `releaseFiles` at the `.aab`. Enrol in Play App Signing if you have not. Try it on the internal testing track first.",
    effort: "S",
  },
  android_x_strict_mode: {
    problem: "A developer-only checking tool may run in the live app",
    why: "StrictMode is meant to catch slow code during development. In customers' hands it wastes a little time on each operation and, with the strictest setting, crashes the app.",
    fix: "Wrap the setup in `if (BuildConfig.DEBUG) { ... }` before `StrictMode.setThreadPolicy` and `setVmPolicy`, in the same file, or move it to a class in `src/debug`. Use `penaltyLog()` while cleaning up existing problems. Check the release build no longer logs StrictMode entries.",
    effort: "S",
  },
  android_target_sdk_current: {
    problem: "The app targets an Android version Google Play no longer accepts",
    why: "Google Play refuses new releases below its minimum, so you cannot ship a fix until this is raised.",
    fix: "Set `targetSdk` and `compileSdk` to 36 (Android 16), which Google Play has required for new apps and updates since 31 August 2026, and update the Android Gradle Plugin to match. Work through Android's behaviour-change list for each level you skip, especially edge-to-edge layout, notification permission and foreground services, then test on a current phone.",
    effort: "M",
  },
  android_sensitive_permissions: {
    problem: "The app asks for permissions Google Play looks at closely",
    why: "Permissions such as background location, SMS or the installed-app list need a good reason. An unused one can get a release refused and puts people off installing.",
    fix: "For each permission in the finding, find the feature that uses it. Remove the rest, using `tools:node=\"remove\"` if a library adds one. Prefer the photo picker, contact picker or approximate location. Ask at the moment of use, and complete the matching declaration under App content in Play Console. If all are needed, this is only a reminder.",
    effort: "M",
  },
  // ── Android: performance ──
  android_main_thread_io: {
    problem: "A safety check against freezing the app has been switched off",
    why: "This guard stops the app doing network work on the screen's own thread. With it off, slow connections can freeze the app and make Android offer to close it.",
    fix: "Delete the `StrictMode.ThreadPolicy.Builder().permitAll()` line. Move the work it was hiding into a coroutine, `withContext(Dispatchers.IO) { ... }`, or use Retrofit suspend functions. Run the affected screens again: any `NetworkOnMainThreadException` shows you a call still to move.",
    effort: "M",
  },
  android_http_cache: {
    problem: "No cache for server responses was found",
    why: "Screens may download the same information on every visit. The app feels slower than it should and uses more mobile data.",
    fix: "Give OkHttp a cache: `OkHttpClient.Builder().cache(Cache(File(context.cacheDir, \"http\"), 50L * 1024 * 1024))`, and send `Cache-Control` or `ETag` headers from the server. For offline use, store data in Room and show it before refreshing. If every screen already reads from Room, this is covered.",
    effort: "M",
  },
  android_metered_network: {
    problem: "Large downloads do not appear to wait for Wi-Fi",
    why: "Media and background syncing may run over a customer's mobile data. That is how an app earns \"it used all my data\" reviews.",
    fix: "For background transfers, use WorkManager with `Constraints.Builder().setRequiredNetworkType(NetworkType.UNMETERED)`. Before a large download started by the user, check `ConnectivityManager.isActiveNetworkMetered` and ask first. Offer a Wi-Fi-only setting. Test by marking a Wi-Fi network as metered in the phone's settings.",
    effort: "M",
  },
};
