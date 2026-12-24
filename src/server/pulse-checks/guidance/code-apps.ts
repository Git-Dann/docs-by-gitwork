import type { GuidanceTable } from "./types";

/** Mobile, desktop, browser extension and command-line projects. */
export const CODE_APPS_GUIDANCE: GuidanceTable = {
  platform_family_coverage: {
    problem: "This scan did not cover the project as the type of product selected",
    why: "Some checks that apply to your product may not have run, or the report may be labelled as the wrong kind of product. It is about how the scan was started, not a fault in the product.",
    fix: "Start the scan again with the product type that matches. For a mobile app, desktop app, browser extension or command-line tool, give the GitHub repository and not a web or store address, because those checks read the source code. If the repository holds several apps, scan the one you care about.",
    effort: "S",
  },
  mobile_repo_web_suite_skipped: {
    problem: "The website linked from this app's repository was not checked",
    why: "This report covers the app only. Any problems on its marketing site or web pages are not shown here.",
    fix: "Run a separate scan on the website's address if you want it graded. If the link is out of date, change it under About on the repository's GitHub page.",
    effort: "S",
  },

  // Browser extensions
  ext_manifest_valid: {
    problem: "Chrome cannot load the extension because its manifest is broken",
    why: "Nobody can install or update it, and the store will reject the upload.",
    fix: "Run `npx jsonlint manifest.json`, or load the folder at `chrome://extensions` with Developer mode on, to see the exact line. The usual cause is a trailing comma or a missing quote. If the file is a template filled in by your build, scan or validate the built copy instead. Add a step to CI that parses the built manifest.",
    effort: "S",
  },
  ext_service_worker: {
    problem: "The extension's background code is set up in a way Chrome no longer accepts",
    why: "The extension has only half moved to Chrome's current format, so its background features will not run for people using Chrome.",
    fix: "Replace `background.scripts` or `background.page` with `\"background\": { \"service_worker\": \"background.js\", \"type\": \"module\" }`. The worker has no page and is shut down when idle, so register listeners at the top level, keep state in `chrome.storage` and use `chrome.alarms` in place of `setInterval`. For work that needs a page, use `chrome.offscreen`. Stop it from `chrome://serviceworker-internals` and check it recovers.",
    effort: "M",
  },
  ext_blocking_webrequest: {
    problem: "The extension asks for a permission ordinary extensions can no longer use",
    why: "Anything it blocks or rewrites will not work for people who install it from the store, with no message to explain why.",
    fix: "Remove `webRequestBlocking` and use `declarativeNetRequest`: put fixed rules in a JSON file listed under `declarative_net_request.rule_resources`, and add changing ones with `chrome.declarativeNetRequest.updateDynamicRules()`. Watching requests without changing them still works with `webRequest`. Only extensions installed by a company's policy may keep the old permission.",
    effort: "L",
  },
  ext_entrypoints_resolve: {
    problem: "The extension's background file was not found where the manifest says it is",
    why: "If it is missing from the package too, the extension fails to load and people cannot use it.",
    fix: "Correct `background.service_worker` in `manifest.json` to a path relative to the manifest, matching upper and lower case. If a build step creates the file, load the built folder at `chrome://extensions` to confirm it is there. Add a CI step that checks every path in the built manifest exists before zipping.",
    effort: "S",
  },

  // Desktop apps
  electron_asar_enabled: {
    problem: "The app's code is installed as loose files that anyone can edit",
    why: "Other software on a customer's computer could change your app's files, and the altered app would run under your name.",
    fix: "Remove `asar: false` (in electron-builder this is on by default; in Electron Forge set `packagerConfig: { asar: true }`). Use `asarUnpack` for the few native files that must stay outside. An archive alone does not stop editing, so also turn on the `EnableEmbeddedAsarIntegrityValidation` and `OnlyLoadAppFromAsar` fuses. The installed `resources` folder should hold `app.asar` and no `app` folder.",
    effort: "S",
  },
  electron_fuses: {
    problem: "Developer features are not confirmed as switched off in the released app",
    why: "Someone with access to a customer's computer could use your signed app to run their own code, with any permissions the customer gave it, such as the microphone or files.",
    fix: "In electron-builder set `electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false }`; in Forge use `@electron-forge/plugin-fuses`. Turning off `runAsNode` stops `child_process.fork`, so move that code to `utilityProcess.fork`. Check the packaged app with `npx @electron/fuses read --app <path to app>`.",
    effort: "S",
  },
  tauri_version_current: {
    problem: "The app appears to be built on the older version of Tauri",
    why: "Version 1 gives the app's screens broader access to the computer than they need, and new features go only to version 2.",
    fix: "Update the CLI with `npm install -D @tauri-apps/cli@latest`, then run `npm run tauri migrate`, which updates the settings and creates `src-tauri/capabilities/`. Move features such as file access and dialogs to their `@tauri-apps/plugin-*` packages, and grant each window only the permissions it uses. If you are on version 2 already, add a capabilities file.",
    effort: "L",
  },
  desktop_version_declared: {
    problem: "The desktop app has no version number",
    why: "Automatic updates compare version numbers, so customers may never be offered a fix. When someone reports a crash you cannot tell which copy they have.",
    fix: "Set `\"version\": \"1.0.0\"` in `package.json` for Electron. In Tauri set `version` in `tauri.conf.json`, or leave it out there and set it in `src-tauri/Cargo.toml`, which Tauri then uses. Raise it with each release (`npm version patch`), show it on the About screen, and send it with crash reports.",
    effort: "S",
  },
  desktop_crash_reporting: {
    problem: "Nothing was found that tells you when the desktop app crashes",
    why: "The app runs on computers you never see. Unless a customer writes in, you will not know it is failing for them.",
    fix: "In Electron add `@sentry/electron` and call `Sentry.init({ dsn })` at the top of the main process and in each renderer; it also captures native crashes. In Tauri use the `sentry` Rust crate for the core and `@sentry/browser` for the window. Strip file paths and personal data before sending, and mention it in your privacy notice. Force a crash in a packaged build to test it.",
    effort: "S",
  },

  // React Native
  rn_version_supported: {
    problem: "The app is on a version of React Native that no longer gets fixes",
    why: "Security and crash fixes no longer reach the app. Each missed version also makes the eventual move, often forced by Apple or Google, larger and riskier.",
    fix: "Move up a version or two at a time using the React Native Upgrade Helper, building and testing both platforms at each step. With Expo, run `npx expo install expo@latest`, `npx expo install --fix` and `npx expo-doctor`. Check each native library supports the New Architecture first, since recent versions require it. Plan to do this twice a year.",
    effort: "L",
  },
  rn_source_maps: {
    problem: "Crash reports from the released app may be unreadable",
    why: "When customers hit a crash, the report shows scrambled names in place of your code. Finding the fault takes far longer.",
    fix: "Upload source maps for each release build. With Sentry, run `npx @sentry/wizard@latest -i reactNative`, which adds the upload to the Gradle and Xcode builds, or add the `@sentry/react-native/expo` plugin for Expo. If you send updates over the air, upload maps for those too. Trigger a test error in a release build and check it shows real file names.",
    effort: "S",
  },
  rn_test_coverage: {
    problem: "The app has few or no automated tests for its size",
    why: "A fault that gets into the app stores can take days to replace, and some customers never update.",
    fix: "Set up Jest with the preset for your project (`jest-expo` for Expo) and `@testing-library/react-native`. Test the logic behind sign-in, payments and offline data first, then one full run through the app with Maestro or Detox. Run them on every pull request.",
    effort: "M",
  },
  rn_typescript_adoption: {
    problem: "Much of the app is written without type checking",
    why: "A value of the wrong kind passed to a native part of the phone can crash the app, not just show the wrong thing. Type checking catches many of these before release.",
    fix: "Add `typescript`, `@types/react` and a `tsconfig.json` that extends `@react-native/typescript-config`, or `expo/tsconfig.base` with Expo, with `allowJs: true`. Rename files to `.tsx` a few at a time, starting with screen parameters, API responses and native modules. Make `npx tsc --noEmit` part of the pull request checks.",
    effort: "L",
  },

  // Command-line tools and npm packages
  cli_engines_declared: {
    problem: "The package does not say which versions of Node it supports",
    why: "Someone on an older version gets a confusing error when they run it, rather than a clear warning when they install it.",
    fix: "Add `\"engines\": { \"node\": \">=22\" }` to `package.json`, using the oldest version you test. npm only warns by default, so also run your CI on that version to prove the claim. Raising it later should be a major release.",
    effort: "S",
  },
  cli_bin_shebang: {
    problem: "The command may not start on Mac or Linux",
    why: "The file does not say it should run with Node, so the computer tries to run it as a shell script and prints nonsense errors.",
    fix: "Make `#!/usr/bin/env node` the very first line of the file named under `bin`, with Unix line endings. If a bundler creates it, add the line there, for example `banner: { js: \"#!/usr/bin/env node\" }` in tsup or esbuild. Run `npm pack`, install the resulting file with `npm i -g ./<name>.tgz`, and run the command.",
    effort: "S",
  },
  cli_pkg_license: {
    problem: "The package does not state its licence",
    why: "Many companies block packages with no licence, so people who would like to use yours cannot.",
    fix: "Add `\"license\": \"MIT\"`, or another valid SPDX name such as `Apache-2.0`, to `package.json` and put the matching text in `LICENSE`. For a package that is not for public use, set `\"license\": \"UNLICENSED\"` and `\"private\": true`. Check with `npm pkg get license`.",
    effort: "S",
  },
  cli_pkg_description: {
    problem: "The package has little or no description",
    why: "Nice to have: this is the line shown in npm search results. Without it people cannot tell what the package does and move on.",
    fix: "Add a `description` to `package.json` in one plain sentence saying what it does, such as \"Convert CSV files to JSON from the command line\". Add five to ten `keywords` people would search for. They appear on npm after the next publish.",
    effort: "S",
  },
  cli_pkg_repository: {
    problem: "The package does not link to its source code",
    why: "People cannot check what they are installing, report a fault or see whether it is looked after.",
    fix: "Run `npm pkg set repository.type=git repository.url=git+https://github.com/owner/name.git`, and add `bugs` and `homepage`. For a package inside a larger repository, also set `repository.directory`. npm's provenance feature needs this to match the repository that publishes it.",
    effort: "S",
  },
  cli_types_published: {
    problem: "The package does not declare its TypeScript types",
    why: "Developers who use your package may get no hints or error checking, and may choose one that has them.",
    fix: "Set `declaration: true` in `tsconfig.json`, then add `\"types\": \"./dist/index.d.ts\"` to `package.json`. If you use `exports`, put `types` first in each entry. Make sure `files` includes the `.d.ts` output. Check the result with `npx @arethetypeswrong/cli --pack .`.",
    effort: "S",
  },
  cli_argument_parser: {
    problem: "The command reads what people type by hand",
    why: "Misspelt options are likely to be ignored without a word, so someone can think they asked for one thing and get another.",
    fix: "Use a parser. Node has one built in: `const { values, positionals } = parseArgs({ options: { output: { type: \"string\", short: \"o\" } }, allowPositionals: true })` from `node:util`, which rejects unknown options. For several sub-commands use `commander`, `yargs` or `citty`.",
    effort: "S",
  },
  cli_help_flag: {
    problem: "No help option was found for the command",
    why: "`--help` is the first thing people try. Without an answer they have to go looking for a web page, or give up.",
    fix: "Support `--help` and `-h`: print a usage line, each option with its default, and two real examples to standard output, then exit with code 0. `commander` and `yargs` create it for you. Running the command with nothing required should print the same text.",
    effort: "S",
  },
  cli_version_flag: {
    problem: "The command does not appear to report its version",
    why: "When someone asks for help, neither of you can tell which version they have.",
    fix: "Support `--version` and print only the number. Read it from `package.json` so it cannot go out of date: `createRequire(import.meta.url)(\"../package.json\").version`, or have your bundler insert it at build time. With `commander`, pass it to `.version()`.",
    effort: "S",
  },
  cli_exit_codes: {
    problem: "The command may report success even when it fails",
    why: "Scripts and build systems rely on this signal. A failed step looks fine and the next step carries on, perhaps releasing something broken.",
    fix: "On failure set `process.exitCode = 1` and return, which lets pending output finish; `process.exit(1)` can cut it off. Use 0 only for success, and 2 for wrong usage if you want to tell them apart. Test by giving it bad input and running `echo $?`.",
    effort: "S",
  },
  cli_stderr_for_errors: {
    problem: "Error messages may be mixed in with the command's results",
    why: "When people save the output to a file or pass it to another program, the error text ends up in their data.",
    fix: "Send results to `process.stdout` and everything else (errors, warnings, progress) to `console.error` or `process.stderr`. Test with `mytool bad-input > out.txt`: the message should still appear on screen and the file should be empty.",
    effort: "S",
  },
  cli_color_respects_tty: {
    problem: "Colour codes may end up in saved files and logs",
    why: "Nice to have: output saved to a file or shown in a build log fills with odd symbols such as `[31m`, which makes it hard to read.",
    fix: "Use `styleText` from `node:util`, `chalk` or `picocolors`, which check for you, in place of raw codes. If you write codes yourself, do so only when `process.stdout.isTTY` is true and `process.env.NO_COLOR` is not set. Check with `mytool | cat`.",
    effort: "S",
  },
  cli_readme_usage: {
    problem: "The README does not show how to use the package",
    why: "The README is the package's page on npm. Someone deciding whether to try it sees no example and leaves.",
    fix: "Add a Usage section near the top with the install command, one example that works when pasted, what it prints, and a table of options. Include `npx your-tool` if it runs without installing. Follow the steps yourself in an empty folder before publishing.",
    effort: "S",
  },
  cli_error_handling: {
    problem: "An unexpected error may show people a wall of code",
    why: "Users see internal details and file paths, not what went wrong or what to do about it.",
    fix: "Wrap the entry point: `main().catch((err) => { console.error(process.env.DEBUG ? err : \"Error: \" + err.message); process.exitCode = 1; });`. For failures you expect, such as a missing file or no network, write a message that says what to do next. Try it with a file that does not exist.",
    effort: "S",
  },

  // Android
  android_test_coverage: {
    problem: "The Android app has few or no automated tests for its size",
    why: "A fault goes to every customer who updates, and a corrected version has to wait for Google's review.",
    fix: "Put quick tests in `app/src/test`, starting with view models, price or date logic and anything that reads server data, using JUnit and `kotlinx-coroutines-test`. Add a few screen tests in `src/androidTest` with Compose's `createAndroidComposeRule` or Espresso. Run `./gradlew testDebugUnitTest` on each pull request.",
    effort: "M",
  },
  android_force_unwrap_density: {
    problem: "The Android code often assumes a value is there without checking",
    why: "Each `!!` crashes the app if the value turns out to be missing, for example when the server leaves out a field.",
    fix: "Replace `!!` with `?.` and a sensible default through `?:`, or return early with `val user = user ?: return`. Where missing really is a bug, use `requireNotNull(user) { \"user must be loaded before checkout\" }` so the crash report explains itself. Start with data from the network and intents. detekt's `UnsafeCallOnNullableType` rule flags new ones.",
    effort: "M",
  },

  // iOS
  ios_test_target: {
    problem: "The iOS app has no automated tests",
    why: "Every release relies on someone checking by hand. A fault that gets through waits on App Store review before you can correct it.",
    fix: "In Xcode choose File, New, Target, Unit Testing Bundle, and tick it in the scheme's Test action. Begin with view models, price or date logic and decoding of server responses, using Swift Testing (`@Test`, `#expect`) or XCTest. Run `xcodebuild test -scheme App -destination 'platform=iOS Simulator,name=<device>'` in CI or Xcode Cloud.",
    effort: "M",
  },
  ios_ui_test_target: {
    problem: "The iOS app has no tests that tap through its screens",
    why: "A broken button on sign-in or purchase can pass every other test and still reach customers.",
    fix: "Add a UI Testing Bundle target and write three or four XCUITest cases for launch, sign-in and purchase. Find controls by `accessibilityIdentifier`, wait with `waitForExistence(timeout:)`, and pass a launch argument that points the app at test data. Use a StoreKit configuration file to test purchases without real money.",
    effort: "M",
  },
  ios_dependency_pinning: {
    problem: "The exact versions of the iOS app's libraries are not recorded",
    why: "Two builds of the same code can contain different libraries. A new fault can appear in a release where nobody changed anything.",
    fix: "Commit `Podfile.lock` for CocoaPods, and for Swift packages `Package.resolved`, found in `App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/`. Remove any `.gitignore` line that hides them. In CI use `pod install --deployment` and `xcodebuild -onlyUsePackageVersionsFromResolvedFile`, which fail if the record is out of date.",
    effort: "S",
  },
  ios_vendored_deps_committed: {
    problem: "The iOS app's downloaded libraries are stored with its code",
    why: "Nice to have: downloads are slower and each library update becomes a change too large to review. Some teams do this on purpose so builds never depend on another site.",
    fix: "If it was not a deliberate choice, commit `Podfile.lock` or `Cartfile.resolved`, add `Pods/` or `Carthage/Build` and `Carthage/Checkouts` to `.gitignore`, and run `git rm -r -q --cached Pods`. Add `pod install --deployment` to CI and the README. If it was deliberate, note that in the README.",
    effort: "S",
  },
  ios_swiftlint: {
    problem: "No style and mistake checker is set up for the Swift code",
    why: "Risky habits that crash the app, such as assuming a value exists, are found only if a reviewer happens to spot them.",
    fix: "Add SwiftLint through its build tool plugin or Homebrew, with a `.swiftlint.yml` that turns on `force_unwrapping` under `opt_in_rules` (`force_try` and `force_cast` are on already). Record today's problems with `swiftlint --write-baseline baseline.json` so only new ones fail, and run `swiftlint --strict` in CI. `swift format lint`, included with Xcode, is a lighter choice.",
    effort: "S",
  },
  ios_force_unwrap_density: {
    problem: "The iOS code has many spots that crash if something unexpected happens",
    why: "One odd reply from the server or a missing file closes the app in front of the customer, with no message.",
    fix: "Replace `try!` with `do`/`catch`, `as!` with `as?` plus a `guard`, and `URL(string: x)!` with `guard let url = URL(string: x) else { return }`. Handle server data and user input first. Keep `fatalError` for states that truly cannot happen. A web address written in the code is low risk, so leave those until last.",
    effort: "M",
  },
  ios_http_status_discarded: {
    problem: "The app loses the reason when a server request fails",
    why: "It cannot tell an expired login from a server fault. Customers see a general error when they could have been signed back in quietly.",
    fix: "Carry the status through to the error: check `guard let http = response as? HTTPURLResponse`, then throw something like `APIError.http(status: http.statusCode, body: data)`. Keep `nil` only where there was no response at all. Handle 401 by refreshing the login once and trying again, 429 by waiting for `Retry-After`, and 5xx with a retry button. Test with a stubbed `URLProtocol` returning 401.",
    effort: "M",
  },
  ios_committed_junk: {
    problem: "Personal editor and Mac system files are stored with the iOS code",
    why: "Nice to have: they cause needless conflicts between developers and clutter reviews.",
    fix: "Add `.DS_Store` and `xcuserdata/` to `.gitignore`, then run `git ls-files | grep -E '\\.DS_Store$|xcuserdata/' | tr '\\n' '\\0' | xargs -0 git rm --cached` and commit. Tick Shared on any scheme the team or CI needs before you do, because unshared ones live in `xcuserdata`.",
    effort: "S",
  },
  ios_dev_leftovers: {
    problem: "Test addresses or sample content are left in the iOS app's code",
    why: "Nice to have: it rarely breaks anything, but a customer could see a sample picture or video, or the app could try to reach a developer's own computer.",
    fix: "Move server addresses into `.xcconfig` files, one per build configuration, and read them from `Info.plist`, so a Release build cannot contain a localhost or tunnel address. Wrap development-only code in `#if DEBUG`. Remove sample media used as default values. `strings <App binary> | grep -Ei 'ngrok|localhost'` on the release build should find nothing you did not expect.",
    effort: "S",
  },
  ios_todo_density: {
    problem: "The iOS code has many notes about unfinished work",
    why: "Nice to have: nobody is tracking them, so real problems sit among old reminders.",
    fix: "List them with `git grep -nE '// *(TODO|FIXME|HACK|XXX)'`. Put the ones that affect customers in your issue tracker and delete those that no longer apply. SwiftLint's `todo` rule shows the remainder as warnings in Xcode.",
    effort: "S",
  },
  ios_dead_code: {
    problem: "The iOS code has a lot of old code left in as comments",
    why: "Nice to have: it makes files longer and leaves people wondering whether the old version is still needed.",
    fix: "Delete the blocks: they remain in git history if you need them. For something switched off for now, use a feature flag or `#if DEBUG`. To find live code that nothing calls, run Periphery with `periphery scan` and review its list before removing anything.",
    effort: "S",
  },

  // Flutter
  flutter_test_coverage: {
    problem: "The Flutter app has few or no real tests for its size",
    why: "One change can break the iPhone and Android apps together, and both stores have to review the correction.",
    fix: "Delete the starter counter test if it no longer matches your app. Write `test()` cases for prices, dates and server data, `testWidgets()` for the sign-in and payment screens, and one full run with the `integration_test` package. Use `mocktail` in place of real network calls, and run `flutter test` on each pull request.",
    effort: "M",
  },
  flutter_dependency_pinning: {
    problem: "The exact versions of the Flutter app's packages are not recorded",
    why: "A build made tomorrow can contain different packages from today's, so a fault can appear without any change of yours.",
    fix: "Remove `pubspec.lock` from `.gitignore` and commit it. In CI run `flutter pub get --enforce-lockfile`, which fails if it does not match `pubspec.yaml`. Update on purpose with `flutter pub upgrade` in its own pull request. Only a package published for others to use should leave the file out.",
    effort: "S",
  },
  flutter_unpinned_git_dep: {
    problem: "A Flutter package comes from a branch that can change at any time",
    why: "The next update brings in whatever the owner has put on that branch, finished or not, from a project you do not control.",
    fix: "Set `ref:` under the package's `git:` entry in `pubspec.yaml` to a full commit hash, which `pubspec.lock` lists as `resolved-ref`. Move back to the pub.dev release once it has the change you need. If you depend on the branch for long, keep your own fork so it cannot disappear.",
    effort: "S",
  },
  flutter_dev_deps_in_prod: {
    problem: "Packages meant only for testing are listed as part of the Flutter app",
    why: "They can add size, and a package that makes up sample names and text can end up showing it to real customers.",
    fix: "Move them to `dev_dependencies` in `pubspec.yaml`, for example `dart pub remove mocktail` then `dart pub add dev:mocktail`. Then run `flutter analyze` with the `depend_on_referenced_packages` rule on: it reports any file in `lib/` that still imports one. Remove those imports.",
    effort: "S",
  },
  flutter_analyzer_lints: {
    problem: "The Flutter project does not use a recommended set of code checks",
    why: "Common mistakes, such as using a screen after it has closed, are not pointed out and turn into odd faults on people's phones.",
    fix: "Run `flutter pub add dev:flutter_lints` and create `analysis_options.yaml` at the top level with `include: package:flutter_lints/flutter.yaml`. Under `linter: rules:` add `unawaited_futures: true` and `cancel_subscriptions: true`. Apply the simple fixes with `dart fix --apply` and run `flutter analyze` in CI.",
    effort: "S",
  },
  flutter_commented_features: {
    problem: "A Flutter feature has been switched off by commenting out its code",
    why: "Customers may be missing something you believe is there, and nothing reminds anyone to turn it back on.",
    fix: "Decide on each one: restore it, delete it, or put it behind a flag such as `const bool.fromEnvironment('NEW_CHECKOUT')` or Firebase Remote Config, which can be changed without a store release. Where you keep it off, link the note to an issue with an owner and a date. Check the disabled code was not a safety step, such as validation.",
    effort: "S",
  },
};
