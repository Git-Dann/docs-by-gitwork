import type { GuidanceTable } from "./types";

/** React Native, Android, iOS and Flutter apps, read from source. */
export const SECURITY_MOBILE_GUIDANCE: GuidanceTable = {
  // ── React Native ──
  rn_token_storage: {
    problem: "Sign-in tokens may be saved in AsyncStorage, which is not encrypted",
    why: "Someone with a copy of the phone's data, such as from a rooted device or a backup, could read the token and use the account.",
    fix: "Store tokens with `expo-secure-store` (`SecureStore.setItemAsync(\"token\", value)`) or `react-native-keychain`, which use the iOS Keychain and Android Keystore. On first start after the update, move any existing token across and call `AsyncStorage.removeItem`. If you already use one of these, find the remaining write and change it.",
    effort: "M",
  },
  rn_password_retention: {
    problem: "The app saves the customer's password on the phone",
    why: "People reuse passwords, so a leak from this app can open their other accounts too.",
    fix: "Send the password once at sign-in and keep only a revocable refresh token, in the Keychain or Keystore. For quick return visits, protect that token with Face ID or fingerprint. Delete the stored password when the updated app starts. Set `textContentType=\"password\"` and `autoComplete` so the phone's own password manager can help.",
    effort: "M",
  },
  rn_bundled_secret: {
    problem: "A secret key is written into the app's JavaScript",
    why: "The JavaScript ships inside every copy of the app and is easy to extract. Whoever finds the key can use that service at your expense.",
    fix: "Replace the key at its provider, then keep the new one on your server and have the app call your own endpoint. `react-native-config` and `EXPO_PUBLIC_` variables do not hide a value; they place it in the same bundle. After building, search the bundle for the key's prefix.",
    effort: "M",
  },
  rn_reporting_pii_scrub: {
    problem: "Crash reports are sent without removing personal data first",
    why: "Reports can include web addresses, form contents and tokens. That puts customers' details in a third-party tool where more people can see them.",
    fix: "Pass a `beforeSend` function to `Sentry.init` that deletes `event.request.headers`, cookies and known sensitive fields, and a `beforeBreadcrumb` that strips the query from recorded addresses. Keep `sendDefaultPii: false`. Trigger a test crash after signing in and read what arrives.",
    effort: "S",
  },
  rn_cleartext_traffic: {
    problem: "The app is allowed to send data over unencrypted http",
    why: "On public Wi-Fi, someone could read or change what the app sends, including sign-in details.",
    fix: "Move every address to `https`. Remove `android:usesCleartextTraffic=\"true\"` from the main Android manifest and `NSAllowsArbitraryLoads` from `Info.plist`. For local development use the debug manifest and `NSAllowsLocalNetworking`. In Expo, check `expo-build-properties` for `usesCleartextTraffic`. Test a release build on both systems.",
    effort: "S",
  },
  rn_webview_origins: {
    problem: "The in-app browser accepts pages from any address",
    why: "A link or redirect could show a copied sign-in page inside your app. If your code is added to each page, it runs on the hostile one as well.",
    fix: "Set `originWhitelist={[\"https://app.example.com\"]}` and use `onShouldStartLoadWithRequest` to open every other address with `Linking.openURL` after checking it is `https`. In `onMessage`, check `event.nativeEvent.url` before trusting the content. If you show your own inline HTML and need `*`, block all links from it.",
    effort: "S",
  },
  rn_deeplink_credentials: {
    problem: "Links that open the app appear to carry a sign-in token",
    why: "Links are kept in history, logs and messages, and another app can register the same custom link type. Whoever sees the link could sign in as that customer.",
    fix: "Put a single-use code in the link instead, valid for a few minutes, and exchange it with your server for a session. For OAuth, use PKCE through `react-native-app-auth` or `expo-auth-session`. Use Universal Links and Android App Links, which are tied to your domain, rather than a `myapp://` address.",
    effort: "M",
  },
  rn_certificate_pinning: {
    problem: "The app does not pin the certificate of your API",
    why: "Nice to have: ordinary https already protects most apps. Pinning adds cover against a wrongly issued certificate, which matters mainly for banking and health.",
    fix: "If you need it, pin public keys, not the certificate: `NSPinnedDomains` in `Info.plist` for iOS and `<pin-set>` in Android's network security configuration. Include a back-up key and an Android `expiration`, because a wrong pin cuts off every installed copy. Rehearse a certificate change before release.",
    effort: "M",
  },
  rn_release_logging: {
    problem: "Console messages are not removed from release builds",
    why: "Logs can include tokens or personal details, which someone with the phone connected to a computer can read. They also slow the app slightly.",
    fix: "Add `babel-plugin-transform-remove-console` to `env.production.plugins` in `babel.config.js`, using its `exclude` option to keep `error` if your crash tool uses it. Never log tokens or full responses even in development. Run a release build with `adb logcat` open to check.",
    effort: "S",
  },
  rn_ota_update_signing: {
    problem: "Over-the-air updates are not signed with your own key",
    why: "Anyone who gets into your update account could push code to every customer without an app-store review.",
    fix: "With `expo-updates`, run `npx expo-updates codesigning:generate`, then `codesigning:configure`, set `updates.codeSigningCertificate` and keep the private key in your CI secrets. The certificate is part of the app, so ship a new store build first. If you use CodePush, whose hosted service closed in 2025, move to a supported service. Turn on two-step sign-in for the update account either way.",
    effort: "M",
  },

  // ── Android ──
  android_cleartext_traffic: {
    problem: "The Android app allows unencrypted http connections",
    why: "Someone on the same Wi-Fi could read or alter what the app sends and receives.",
    fix: "Remove `android:usesCleartextTraffic=\"true\"` and any `<base-config cleartextTrafficPermitted=\"true\">`. If one old server still needs http, name only that address in a `<domain-config>` in `network_security_config.xml`, and plan to move it. Put development exceptions in `src/debug/`.",
    effort: "S",
  },
  android_debuggable_release: {
    problem: "The release version of the Android app can be debugged",
    why: "Anyone with the phone and a cable can inspect the app while it runs, read its private files and change what it does. Google Play also refuses debuggable uploads.",
    fix: "Delete `android:debuggable` from the manifest and `isDebuggable = true` from the `release` build type, leaving Gradle to set it. Build the release and run `aapt dump badging app-release.apk | grep debuggable`, which should print nothing.",
    effort: "S",
  },
  android_backup_rules: {
    problem: "The app does not say what to leave out of phone backups",
    why: "Android backs up app data by default. Saved sessions and private files can be copied to the customer's Google account and on to another phone.",
    fix: "Add `android:dataExtractionRules=\"@xml/data_extraction_rules\"` for Android 12 and later, and `android:fullBackupContent` for older versions, with `<exclude>` lines for token stores and private databases. If nothing needs backing up, set `android:allowBackup=\"false\"`, noting that device-to-device transfer on newer phones still follows the extraction rules.",
    effort: "S",
  },
  android_exported_components: {
    problem: "Other apps can open parts of this app without permission",
    why: "A harmful app on the same phone could start those screens or services directly, skipping steps such as sign-in.",
    fix: "Set `android:exported=\"false\"` on every activity, service and receiver that only your app uses. For those that must be open, such as the launcher screen or a link handler, treat the incoming `Intent` as untrusted, or add `android:permission`. List them with `adb shell dumpsys package your.app.id`.",
    effort: "S",
  },
  android_release_logging: {
    problem: "Log messages are written in every build, including release",
    why: "Personal details or tokens in logs can be read from a connected phone, and may be included when a customer sends a bug report.",
    fix: "Wrap logging in `if (BuildConfig.DEBUG)`, or plant `Timber.DebugTree()` only in debug builds. You can also have R8 remove calls with `-assumenosideeffects class android.util.Log { public static int d(...); public static int v(...); }`. Install the release build and read `adb logcat` while signing in.",
    effort: "S",
  },
  android_webview_js_bridge: {
    problem: "Web pages shown in the app can call its native code",
    why: "If an outside or altered page loads there, it can use those functions too, and may reach data on the phone.",
    fix: "Replace `addJavascriptInterface` with `WebViewCompat.addWebMessageListener(webView, \"app\", setOf(\"https://app.example.com\"), listener)`, which accepts only the sites you name. If you keep the old bridge, load only your own `https` pages, block others in `shouldOverrideUrlLoading`, and offer the fewest methods you can.",
    effort: "M",
  },
  android_env_baseurl: {
    problem: "The API address is chosen by editing the Android source code",
    why: "One forgotten edit sends real customers to a test server, or test data to the live one.",
    fix: "Set it per build type in Gradle: `buildConfigField(\"String\", \"API_URL\", \"\\\"https://api.example.com\\\"\")` under `release` and the test address under `debug`, with `buildFeatures { buildConfig = true }`. Read `BuildConfig.API_URL` in the code and delete the commented-out alternatives. Check which server a release build contacts.",
    effort: "S",
  },
  android_token_storage: {
    problem: "A sign-in token is saved in ordinary app preferences",
    why: "The file is plain text. On a rooted phone or in an extracted backup, someone could copy the token and use the account.",
    fix: "Encrypt the token with a key held in `AndroidKeyStore` and save the result, for example in DataStore with Tink. `EncryptedSharedPreferences` is deprecated, so avoid it for new work. Exclude the file from backups, move existing tokens across once, and delete the plain copy.",
    effort: "M",
  },
  android_password_retention: {
    problem: "The Android app keeps the customer's password",
    why: "A password stored on the phone can be taken with the phone's data, and it may be the same one they use for email or banking.",
    fix: "Exchange the password for a token at sign-in and never write it to preferences, a database or a file. Use Credential Manager so the customer's password manager or passkey fills it next time. Remove the saved value in the next release with `prefs.edit().remove(\"password\").apply()`.",
    effort: "M",
  },
  android_hardcoded_api_key: {
    problem: "An API key is written into the Android source code",
    why: "Anyone can unpack the app and read it. A secret key lets them use your account; a Google key without limits lets them run up your bill.",
    fix: "If it is a secret key, replace it at the provider and move the call to your server. If it is a Google key starting `AIza`, it is meant to be in the app: in Google Cloud Console restrict it to your package name and signing certificate, and to the APIs you use. `local.properties` keeps a key out of git but not out of the app.",
    effort: "S",
  },
  android_signing_credentials_committed: {
    problem: "The password for the app's signing key is in the repository",
    why: "With the key file and password, someone could sign an app that phones accept as an update to yours.",
    fix: "Take the passwords out of Gradle and read them with `System.getenv(\"KEYSTORE_PASSWORD\")` or from an ignored `keystore.properties`. Check whether the `.jks` or `.keystore` file was committed as well. If you use Play App Signing, request an upload key reset in Play Console. If not, change the passwords, limit who has the file, and look at key rotation.",
    effort: "M",
  },
  android_pending_intent_mutability: {
    problem: "Another app may be able to change an action this app hands out",
    why: "A PendingIntent lets a notification or another app act in your app's name. If it can be altered, it could be pointed somewhere you did not intend. Apps built for Android 12 or later also crash if no choice is stated.",
    fix: "Pass `PendingIntent.FLAG_IMMUTABLE`, combined with `FLAG_UPDATE_CURRENT` if needed. Use `FLAG_MUTABLE` only where Android has to fill something in, such as an inline reply, and then give the inner `Intent` an exact class name. Test each notification on a current Android version.",
    effort: "S",
  },
  android_task_hijacking: {
    problem: "The app does not guard against another app hiding behind its icon",
    why: "On older Android versions, a harmful app can place its own screen in your app's task. Someone tapping your icon may then type their password into the wrong app.",
    fix: "Set `android:taskAffinity=\"\"` on the `<application>` element so your screens do not share a name others can copy. Raise `minSdk`, since Android 11 and later closed the best-known version of this attack. Check that opening from notifications, links and recent apps still works.",
    effort: "S",
  },
  android_shared_user_id: {
    problem: "The app shares an Android user ID with other apps",
    why: "Every app with that ID can read the others' private files, so a flaw in one exposes them all. Android has deprecated the feature.",
    fix: "Do not simply delete `android:sharedUserId`, as that can stop existing customers updating. Add `android:sharedUserMaxSdkVersion=\"32\"`, so new installs on Android 13 and later stop using it. Share data between your apps through a `ContentProvider` protected by a signature permission.",
    effort: "M",
  },
  android_custom_permission_level: {
    problem: "The app's own permission can be granted to other developers' apps",
    why: "The permission is meant to protect a part of your app. At a weaker level, any app can ask for it and get in.",
    fix: "Set `android:protectionLevel=\"signature\"` on the `<permission>` element, so only apps signed with your key receive it. If outside developers do need access, keep it open but check the caller's identity and limit what each call returns.",
    effort: "S",
  },
  android_content_provider_exposure: {
    problem: "Other apps can query this app's data provider without permission",
    why: "A harmful app on the same phone could read, or possibly change, the records it serves.",
    fix: "Set `android:exported=\"false\"` if only your app uses it. To share data, add `android:readPermission` and `android:writePermission` with a signature-level permission. To share single files, use `androidx.core.content.FileProvider` with `exported=\"false\"` and `grantUriPermissions=\"true\"`. Test with `adb shell content query --uri content://your.authority/`.",
    effort: "S",
  },
  android_webview_file_access: {
    problem: "Web pages inside the app may be able to read files on the phone",
    why: "A hostile page loaded there could read the app's private files, including saved sessions, and send them away.",
    fix: "Set `allowFileAccess`, `allowFileAccessFromFileURLs` and `allowUniversalAccessFromFileURLs` to `false` on the WebView's settings. To show pages packed with the app, use `WebViewAssetLoader`, which serves them from an `https://appassets.androidplatform.net` address. The first setting is off by default only for apps targeting Android 11 or later.",
    effort: "S",
  },
  android_sql_injection: {
    problem: "Database queries in the app are built by joining text together",
    why: "Text typed by a customer, or passed in by another app, could change the query and expose or damage stored data. A simple apostrophe can also crash it.",
    fix: "Use placeholders: `db.rawQuery(\"SELECT * FROM notes WHERE title = ?\", arrayOf(title))`. With Room, write `@Query(\"... WHERE title = :title\")`, which does this for you. Table and column names cannot be placeholders, so choose them from a fixed list. Test with `O'Brien`.",
    effort: "S",
  },
  android_external_storage: {
    problem: "The app uses the phone's shared storage folder",
    why: "Files there can be seen by other apps with storage access and stay behind after the app is removed. Newer Android versions also block direct access, so saving can fail.",
    fix: "Replace `Environment.getExternalStorageDirectory()`. Use `context.filesDir` for private data and `cacheDir` for temporary files. To save something the customer should find, use `MediaStore` or let them choose a place with `ActivityResultContracts.CreateDocument`. Test on a current Android version.",
    effort: "M",
  },
  android_dependency_pinning: {
    problem: "Some libraries are set to whatever version is newest",
    why: "The app can change without anyone editing it. A broken or compromised release would go straight into your next build.",
    fix: "Replace `+` and `latest.release` with exact versions, ideally in `gradle/libs.versions.toml`. Let Dependabot or Renovate propose updates you can test. You can also lock what gets resolved with `./gradlew dependencies --write-locks` once dependency locking is on.",
    effort: "S",
  },
  android_min_sdk_floor: {
    problem: "The app still installs on very old Android versions",
    why: "Phones on versions before Android 7 stopped getting security updates years ago and lack newer protections, so your customers' data is less safe on them.",
    fix: "In Play Console, open the Android version report to see how many customers each version has. Then raise `minSdk` in Gradle to at least 24, or higher if your numbers allow. People on older phones keep the last version they installed, so make sure your API still supports it for a while.",
    effort: "S",
  },
  android_firebase_config_committed: {
    problem: "The Android Firebase file is in the repository, so its key needs limits",
    why: "This file is not a secret and ships in every copy of the app. The risk is an unrestricted key or open database rules, which would let strangers use your project.",
    fix: "In Google Cloud Console, restrict the key to your package name, signing certificate fingerprint and the APIs you use. Check that Firestore, Realtime Database and Storage rules require sign-in and ownership, and turn on App Check. You do not need to remove the file or replace the key.",
    effort: "S",
  },

  // ── iOS ──
  ios_debug_guards: {
    problem: "No code in the iOS app is limited to debug builds",
    why: "Test menus, extra logging and shortcuts written during development may be in the version customers download. If the app has none of these, there is nothing to change.",
    fix: "Search for debug screens, mock data, test accounts and logging, and wrap each in `#if DEBUG ... #endif` so it is left out of the App Store build. Check that `DEBUG` appears under Active Compilation Conditions for the Debug configuration only. Archive a build and look for the test features.",
    effort: "S",
  },
  ios_release_logging: {
    problem: "The iOS app writes log messages in the App Store version",
    why: "Logs can hold personal details or tokens, and `NSLog` messages can be read from a phone connected to a computer.",
    fix: "Replace `print` and `NSLog` with `Logger(subsystem:category:)` from `os`, marking values such as `\\(email, privacy: .private)`. Put development-only messages inside `#if DEBUG`, and tie any logging library's switch to the same condition. Run a Release build with the Console app open and sign in to check.",
    effort: "S",
  },
  ios_sensitive_payload_logging: {
    problem: "Request or response contents are written to the log",
    why: "These often contain passwords, tokens and customers' details. Logs can be collected from a phone or attached to a support report.",
    fix: "Log only the method, path, status code and time taken. If you need the contents while developing, keep that code inside `#if DEBUG` and remove the `Authorization` header and password fields first. Check any networking library's logger too, such as an Alamofire event monitor.",
    effort: "S",
  },
  ios_ats_arbitrary_loads: {
    problem: "The iOS app is allowed to make insecure connections",
    why: "Apple's default protection is switched off for some or all addresses. On public Wi-Fi, someone could read or change that traffic.",
    fix: "Move the servers to `https`, then remove `NSAllowsArbitraryLoads` and any `NSExceptionAllowsInsecureHTTPLoads` from `Info.plist`. For local development use `NSAllowsLocalNetworking`. If only web pages shown in the app need it, `NSAllowsArbitraryLoadsInWebContent` is narrower. App Review can ask you to justify what stays.",
    effort: "S",
  },
  ios_ats_exception_noop: {
    problem: "A network security exception in Info.plist has no effect",
    why: "Nice to have: it does no harm, but the next developer may think that address has special treatment when it does not.",
    fix: "Delete the domain's entry under `NSExceptionDomains` in `Info.plist`. If it was meant to do something, add the key it needs, such as `NSExceptionMinimumTLSVersion`. Run the app and confirm calls to that address still work.",
    effort: "S",
  },
  ios_cert_pinning: {
    problem: "No certificate pinning was found in the iOS app",
    why: "Nice to have: https already protects ordinary traffic. Pinning helps where a wrongly issued certificate would be serious, such as payments or health records.",
    fix: "If your risk calls for it, add `NSPinnedDomains` under `NSAppTransportSecurity` in `Info.plist` with the SHA-256 of your public key, under `NSPinnedLeafIdentities` or `NSPinnedCAIdentities`. Always include a back-up key you hold offline, because a mistake locks out every installed copy until they update.",
    effort: "M",
  },
  ios_env_switcher_in_release: {
    problem: "A switch to test servers may be in the App Store version",
    why: "A customer or curious user could point the app at a test system, where data is less protected and nothing they do is real.",
    fix: "Wrap the switch and the test addresses in `#if DEBUG`, or set the address per build with an `.xcconfig` file and read it from `Info.plist`. Use a separate scheme for testers on TestFlight. Search the archived app with `strings` for the staging address; it should not be there.",
    effort: "S",
  },
  ios_token_storage: {
    problem: "A sign-in token is saved in UserDefaults",
    why: "UserDefaults is an ordinary file that is included in backups. Someone with an unencrypted backup of the phone could take the token and use the account.",
    fix: "Save it in the Keychain with `SecItemAdd`, using `kSecClassGenericPassword` and `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`. At next launch, copy any existing token across and call `UserDefaults.standard.removeObject(forKey:)`. Remember Keychain items can survive a reinstall, so clear them on the first run of a new install.",
    effort: "M",
  },
  ios_password_retention: {
    problem: "The iOS app stores the customer's password",
    why: "Even in the Keychain, a kept password is worth more to a thief than a token, because it can work on other sites and you cannot cancel it.",
    fix: "Send it once, then store only a refresh token your server can revoke. Set `.textContentType(.password)` and associated domains so iCloud Keychain can fill it, or offer passkeys. Delete the old item with `SecItemDelete` in the next release. For Face ID, protect the token, not the password.",
    effort: "M",
  },
  ios_keychain_accessibility: {
    problem: "Saved secrets do not have a strict rule for when they can be read",
    why: "Depending on the setting, a secret may be readable while the phone is locked or be copied to another phone from a backup.",
    fix: "Set `kSecAttrAccessible` on every save: `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` for normal use, or `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` if background work needs it. Never use `kSecAttrAccessibleAlways`, which is deprecated. Existing items keep the old rule until you change them with `SecItemUpdate`.",
    effort: "S",
  },
  ios_firebase_config_committed: {
    problem: "The iOS Firebase file is in the repository, so its key needs limits",
    why: "The key inside is public by design. Without limits, though, others could use it to run up charges, and weak rules would expose your data.",
    fix: "In Google Cloud Console, restrict the key in `GoogleService-Info.plist` to your bundle ID and the APIs you use. Turn on App Check with App Attest, and test your Firestore and Storage rules in the emulator as a signed-out user. The file itself can stay in the repository.",
    effort: "S",
  },

  // ── Flutter ──
  flutter_env_baseurl: {
    problem: "The API address is chosen by editing the Flutter source code",
    why: "A build made with the wrong line active sends customers to a test server, and you find out from complaints.",
    fix: "Read it at build time: `const apiUrl = String.fromEnvironment('API_URL');` and build with `flutter build appbundle --dart-define=API_URL=https://api.example.com`. Keep one JSON file per environment and pass `--dart-define-from-file`. Stop the app at start-up if the value is empty, and delete the commented-out addresses.",
    effort: "S",
  },
  flutter_cleartext_traffic: {
    problem: "The Flutter app's Android build permits unencrypted http",
    why: "Anything the app sends over http can be read or changed by someone on the same network.",
    fix: "Remove `android:usesCleartextTraffic=\"true\"` from `android/app/src/main/AndroidManifest.xml`. If you need http for a local server, put it in `android/app/src/debug/AndroidManifest.xml`. Check that every address in the Dart code begins with `https://`, since Flutter's own network calls may not obey this Android setting.",
    effort: "S",
  },
  flutter_release_logging: {
    problem: "Log calls in the Flutter app may run in the released version",
    why: "`print` still writes in release builds, so details such as emails or tokens can be read from a connected phone.",
    fix: "Send all logging through one function that starts `if (kReleaseMode) return;`, imported from `package:flutter/foundation.dart`. Note that `debugPrint` also prints in release unless you guard it. Turn on the `avoid_print` lint. Run `flutter run --release` and watch `adb logcat` while signing in.",
    effort: "S",
  },
  flutter_dev_endpoints: {
    problem: "Development addresses such as localhost or ngrok are in the source code",
    why: "If one is reached in the live app, that feature fails for customers. An old tunnel address can also be claimed by someone else.",
    fix: "Search `lib/` for `localhost`, `10.0.2.2`, `127.0.0.1` and `ngrok`. Delete those in comments and move the rest to a `--dart-define` value used only in development. Run `strings` on the release build's `libapp.so` to confirm none remain.",
    effort: "S",
  },
  flutter_token_storage: {
    problem: "No secure place for sign-in tokens was found in the Flutter app",
    why: "Tokens kept in shared preferences are plain text. Someone with the phone's data could copy one and use the account.",
    fix: "Add `flutter_secure_storage` and write with `await storage.write(key: 'token', value: token)`, which uses the Keychain on iOS and Keystore-backed encryption on Android. Move any token out of `SharedPreferences` on first launch, then remove it. Leave the store out of Android backups. If the app has no sign-in, nothing is needed.",
    effort: "M",
  },
  flutter_password_retention: {
    problem: "The Flutter app writes the customer's password to the phone",
    why: "It can be read by anyone who gets the app's data, and you cannot cancel a password the way you can a token.",
    fix: "Keep a refresh token in `flutter_secure_storage` instead, and get new access tokens with it. Wrap the sign-in fields in `AutofillGroup` with `AutofillHints.password`, so the phone's password manager remembers it. Delete the stored password key when the updated app opens.",
    effort: "M",
  },
  flutter_firebase_config_committed: {
    problem: "Firebase settings are in the Flutter repository, so their keys need limits",
    why: "These values are public in any Firebase app. What protects you is the limits on the key and your database rules, not hiding the file.",
    fix: "Open Google Cloud Console, then Credentials, and restrict each platform's key: package name and certificate for Android, bundle ID for iOS, your domains for web. Set up `firebase_app_check` and check your security rules refuse signed-out reads. Leave `firebase_options.dart` where it is.",
    effort: "S",
  },
};
