import type { GuidanceTable } from "./types";

/** Electron and Tauri desktop apps, read from source. */
export const SECURITY_DESKTOP_GUIDANCE: GuidanceTable = {
  // ── Both frameworks ──
  desk_x_navigation_guard: {
    problem: "The app window can be taken to any website",
    why: "If a link or injected script moves the window to someone else's page, that page runs inside your app, with whatever access the window has.",
    fix: "In Electron, listen for `will-navigate` on `webContents`, parse the address with `new URL()` and call `event.preventDefault()` unless its origin is one of yours. In Tauri, build the window with `on_navigation` and return `true` only for your own addresses. Test by clicking an external link inside the app.",
    effort: "S",
  },
  desk_x_new_window_guard: {
    problem: "Links that open new windows are not controlled",
    why: "A `target=\"_blank\"` link opens inside your app, not in the person's browser. A hostile page then looks as though it belongs to your product.",
    fix: "Call `win.webContents.setWindowOpenHandler(({ url }) => { openInBrowser(url); return { action: \"deny\" }; })`, where `openInBrowser` checks for `https:` and then calls `shell.openExternal`. Return `allow` only for windows you design yourself.",
    effort: "S",
  },
  desk_x_permission_handler: {
    problem: "Requests for the camera, microphone or location are not decided by the app",
    why: "Electron approves most permission requests by default. Any page loaded in the app could switch on a microphone without the usual browser question.",
    fix: "Add `session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => callback(ALLOWED.has(permission)))`, where `ALLOWED` lists only what the app uses. Set `setPermissionCheckHandler` to match. If a window uses its own session partition, set the handlers there too.",
    effort: "S",
  },
  desk_x_webview_tag: {
    problem: "The app enables Electron's webview tag",
    why: "The tag lets page content create a new embedded browser with its own settings. If someone injects HTML, they can use it to get around your protections, and Electron advises against it.",
    fix: "Remove `webviewTag: true` and show outside pages with `WebContentsView`, managed from the main process, or a sandboxed `<iframe>`. If you must keep the tag for now, listen for `will-attach-webview` and reject any address or preload script you did not choose.",
    effort: "M",
  },
  desk_x_remote_module: {
    problem: "The app uses Electron's remote module",
    why: "It lets the page control the main process directly. A single injected script could then read files or run programs on the customer's computer.",
    fix: "Uninstall `@electron/remote` and drop `enableRemoteModule`, which Electron removed in version 14. Replace each use with a named function: `ipcMain.handle(\"save-file\", ...)` in the main process, called through a small `contextBridge` function in the preload script. Check each argument in the handler.",
    effort: "M",
  },
  desk_x_protocol_handler: {
    problem: "Links that open the app are not visibly checked before use",
    why: "Any website can open your app with a link it made up, such as `myapp://...`. If the app acts on it without checks, that site can trigger actions or open files on the customer's computer.",
    fix: "Parse the link with `new URL()`, accept only a fixed list of actions, and check each parameter's type and length. Never pass it to a shell command, a file path or `loadURL`. Ask the person to confirm anything that changes data, and do not put sign-in tokens in the link. If you no longer use the scheme, stop registering it.",
    effort: "M",
  },
  desk_x_credentials_plaintext: {
    problem: "Sign-in details appear to be saved on the computer unencrypted",
    why: "Any other program running as that person, or anyone with a copy of the disk, could read the file and use their account.",
    fix: "In Electron, encrypt with `safeStorage.encryptString(token)` in the main process before writing it, after checking `safeStorage.isEncryptionAvailable()`. In Tauri, use the operating system's keychain through a crate such as `keyring`. Keep tokens out of `localStorage`, and delete the old plain copy when the updated app first starts.",
    effort: "M",
  },
  desk_x_update_signature: {
    problem: "App updates are installed without checking who signed them",
    why: "Anyone who can change your download server or its files could send every customer a harmful version, and the app would install it.",
    fix: "In electron-builder, remove `verifyUpdateCodeSignature: false` and sign every build. In Tauri, make a key pair with `tauri signer generate`, put the public key in the updater's `pubkey` setting and keep the private key in your CI secrets. Offer a test build signed with a different key and confirm the app refuses it.",
    effort: "M",
  },
  desk_x_devtools_release: {
    problem: "Developer tools can be opened in the version customers install",
    why: "They let anyone at the computer, or someone talking a customer through it, read session tokens and run code in the app.",
    fix: "In Electron, wrap the call: `if (!app.isPackaged) win.webContents.openDevTools()`, and set `webPreferences: { devTools: !app.isPackaged }`. In Tauri, remove `devtools` from the crate's feature list, since debug builds have the tools anyway. Try the keyboard shortcut in a packaged build.",
    effort: "S",
  },
  desk_x_csp_defined: {
    problem: "The app's pages have no content security policy",
    why: "If a customer's name or message contains hidden code, nothing stops it running. In a desktop app, that code may also reach files or system features.",
    fix: "In Electron, set the header with `session.defaultSession.webRequest.onHeadersReceived`, or a `<meta http-equiv=\"Content-Security-Policy\">` tag for local files. In Tauri, set `app.security.csp`. Start with `default-src 'self'; object-src 'none'; base-uri 'none'`, add only the addresses you call to `connect-src`, and watch the console for blocked items.",
    effort: "M",
  },
  desk_x_shell_open_external: {
    problem: "Links are handed to the operating system without checking their type",
    why: "Some link types open files or start programs. A crafted link in a message could launch something on the customer's computer.",
    fix: "Send every link through one helper: `const u = new URL(url); if (u.protocol === \"https:\" || u.protocol === \"mailto:\") shell.openExternal(u.href)`. Parse the address first, since a text comparison is easy to fool. Try a `file:///` link and confirm nothing opens.",
    effort: "S",
  },
  desk_x_single_instance: {
    problem: "People can open several copies of the app at once",
    why: "Two copies can write to the same settings or database and lose changes. On Windows and Linux, a link that opens the app also starts a second copy, so sign-in links may never reach the first.",
    fix: "In Electron, call `app.requestSingleInstanceLock()` at start-up, quit if it returns `false`, and bring the first window forward in the `second-instance` event. In Tauri, register `tauri-plugin-single-instance` before other plugins. Skip this if running several copies is a feature.",
    effort: "S",
  },
  desk_x_crash_reporter: {
    problem: "No crash reporting was found in the app",
    why: "When the app closes on a customer's computer, you hear nothing unless they write in, and cannot tell a one-off from a problem with the release.",
    fix: "In Electron, start `crashReporter.start({ submitURL })` before the `ready` event, or use `@sentry/electron`, which covers both processes. In Tauri, use the `sentry` crate or a panic hook, plus the browser SDK for the page. Upload source maps or symbols, remove personal data, and mention it in your privacy policy.",
    effort: "S",
  },

  // ── Electron ──
  electron_node_integration: {
    problem: "Web pages in the app can use Node.js directly",
    why: "Any script that gets into a page, even from an advert or a customer's message, could read files and run programs on the computer.",
    fix: "Remove `nodeIntegration: true` from every `BrowserWindow`, or set it to `false`, which is the default. Move file and system work to the main process behind `ipcMain.handle`, and offer the page only the functions it needs through `contextBridge.exposeInMainWorld`. Typing `require` in a packaged window's console should give \"not defined\".",
    effort: "M",
  },
  electron_context_isolation: {
    problem: "Context isolation is off, so pages can tamper with the preload script",
    why: "The preload script has more power than the page. Without a barrier between them, injected page code can change it and borrow that power.",
    fix: "Delete `contextIsolation: false`; it has been on by default since Electron 12. Anything the preload attached to `window` must move to `contextBridge.exposeInMainWorld(\"api\", { ... })`. Update the page to call `window.api` and test each feature that used the old values.",
    effort: "M",
  },
  electron_sandbox: {
    problem: "The app's pages run without Chromium's sandbox",
    why: "The sandbox limits the damage if a page exploits a browser bug. Without it, the attacker gets the same access to the computer as the customer.",
    fix: "Call `app.enableSandbox()` before the app is ready, or set `sandbox: true` on each window, and remove `sandbox: false` and `nodeIntegration: true`. It is on by default from Electron 20. A sandboxed preload can import only a few Electron modules, so bundle its code and move Node work to the main process.",
    effort: "M",
  },
  electron_web_security: {
    problem: "The browser's same-origin protection is switched off",
    why: "Any page in the app can then read data from other sites the customer is signed in to there.",
    fix: "Remove `webSecurity: false`. It is usually added to get past a CORS error, so fix that properly: make the request in the main process, or have your API allow the app's origin. For local files, register your own scheme with `protocol.handle` and load pages from that.",
    effort: "M",
  },
  electron_insecure_content: {
    problem: "Secure pages in the app may run scripts sent over plain http",
    why: "Someone on the same Wi-Fi could swap such a script for their own and take over the app's window.",
    fix: "Remove `allowRunningInsecureContent: true`, then change any `http://` script, stylesheet or API address to `https://`. Run the app with the console open; blocked mixed content is listed there with its address.",
    effort: "S",
  },
  electron_experimental_features: {
    problem: "Unfinished Chromium features are switched on in the shipped app",
    why: "These have had less security testing and can change or vanish with any Electron update, which may break the app for customers.",
    fix: "Remove `experimentalFeatures: true` and `enableBlinkFeatures` from `webPreferences`. If the interface depends on one, check whether it is now standard in the Chromium version your Electron release ships, or replace it. Test the affected screen after removing the setting.",
    effort: "S",
  },
  electron_webview_tag: {
    problem: "The app embeds content with Electron's webview tag",
    why: "An embedded page set up this way can be given more access than intended, and Electron itself recommends other options.",
    fix: "Show the content in a `WebContentsView` with `sandbox: true`, or in an `<iframe sandbox>` when it needs no system access. Until then, handle `will-attach-webview`: delete `webPreferences.preload`, force `nodeIntegration` to `false`, and refuse any `params.src` that is not on your list.",
    effort: "M",
  },
  electron_remote_module: {
    problem: "The page can reach into the main process through the remote module",
    why: "Your main process can read files and start programs. Giving a page that power means one script flaw becomes control of the computer.",
    fix: "List every `remote.` call, write one narrow `ipcMain.handle` function for each, and expose them through the preload script. Then remove `@electron/remote` from `package.json` and any `enable(webContents)` call. It is also slow, so the app may feel quicker.",
    effort: "M",
  },
  electron_navigation_guard: {
    problem: "Nothing stops the app's window moving to an outside page",
    why: "People trust what they see in your app. If the window ends up on a copied sign-in page, they have no address bar to warn them.",
    fix: "For every window, use `app.on(\"web-contents-created\", (_e, contents) => { ... })` and add handlers for `will-navigate` and `will-redirect` that cancel anything whose `new URL(url).origin` is not on your list. Compare origins exactly, not with `startsWith`.",
    effort: "S",
  },
  electron_window_open_handler: {
    problem: "The app does not refuse new windows by default",
    why: "Page code can open extra windows on any address. Each one carries your app's name while showing someone else's content.",
    fix: "Set `contents.setWindowOpenHandler(() => ({ action: \"deny\" }))` for every `webContents`, then add exceptions for named addresses above that default. Send ordinary web links to the browser after checking they are `https:`. Run `window.open(\"https://example.com\")` in the console to check.",
    effort: "S",
  },
  electron_open_external_validated: {
    problem: "The app opens outside links without checking the address first",
    why: "`shell.openExternal` will act on file, network-share and app links as well as web pages, and some of those run code.",
    fix: "Allow only what you need: parse with `new URL(url)` and continue only if `protocol` is `https:` (add `mailto:` if used). Do this in the main process, not the page, and where possible open addresses you already know instead of ones from messages or files.",
    effort: "S",
  },
  electron_permission_handler: {
    problem: "The app does not filter page requests for the camera, location and similar",
    why: "Without a filter, Electron says yes to most of these on the customer's behalf.",
    fix: "Register `setPermissionRequestHandler` on each session you use. Refuse by default, and approve only when both the permission and the requesting page's origin match your list. If the app needs none, use `(_wc, _permission, callback) => callback(false)`.",
    effort: "S",
  },
  electron_ipc_sender_validation: {
    problem: "The main process does not check which page sent a message",
    why: "An embedded frame or unexpected page can send the same messages as your own interface, and the main process will act on them.",
    fix: "At the top of each `ipcMain.handle` and `ipcMain.on` callback, check `event.senderFrame`: `if (!event.senderFrame || new URL(event.senderFrame.url).origin !== APP_ORIGIN) throw new Error(\"Blocked\")`. Put it in one wrapper that registers every handler. For pages loaded from `file:`, compare the full path, or move to a custom scheme.",
    effort: "S",
  },
  electron_preload_surface: {
    problem: "The page is given Electron's whole messaging object",
    why: "Page code can then send any message to the main process, not only the ones you planned. One script flaw opens every handler you have.",
    fix: "Replace `exposeInMainWorld(\"ipc\", ipcRenderer)` with one function per action, for example `exposeInMainWorld(\"api\", { saveNote: (text) => ipcRenderer.invoke(\"save-note\", text) })`. For events, pass on only the data, not the `event` object. Do not add a general `send(channel, ...)` function, which has the same problem.",
    effort: "M",
  },
  electron_csp: {
    problem: "No rule limits which scripts the Electron window can run",
    why: "Text from customers or an API that contains code would run as part of your app.",
    fix: "Send `Content-Security-Policy: default-src 'self'; script-src 'self'; object-src 'none'` through `onHeadersReceived`, or as a `<meta http-equiv>` tag in the page's head if you load from disk. Allow `'unsafe-eval'` only in development, where some bundlers need it. Check the packaged app's console for anything blocked.",
    effort: "M",
  },
  electron_version_supported: {
    problem: "The app is built on an Electron version that no longer gets security fixes",
    why: "Electron contains a full browser. Once support ends, publicly known browser flaws stay open on your customers' computers.",
    fix: "Electron supports its latest three major versions. Upgrade with `npm install --save-dev electron@latest`, reading the breaking-changes page for each major version you pass and testing between large jumps. Rebuild native modules, ship the update, and plan an upgrade every few months, since a new major arrives about every eight weeks.",
    effort: "M",
  },
  electron_update_transport: {
    problem: "The app downloads its updates over plain http",
    why: "Someone controlling the network, such as a fake Wi-Fi point, could swap the update for a harmful program or stop updates arriving.",
    fix: "Change the update feed in `autoUpdater.setFeedURL` or the builder's `publish` setting to an `https://` address with a valid certificate. Keep code signing on as well. Existing installs still ask the old address, so serve an update there that contains the new one.",
    effort: "S",
  },

  // ── Tauri ──
  tauri_csp: {
    problem: "The Tauri app has no content security policy set",
    why: "Injected script can run in the window and call any command your app offers, which may include reading files.",
    fix: "In `tauri.conf.json` set `app.security.csp` (`tauri.security.csp` in version 1), for example `\"default-src 'self'; connect-src ipc: http://ipc.localhost https://api.example.com; img-src 'self' asset: http://asset.localhost data:\"`. Tauri adds the hashes for your own bundled scripts at build time. Test with `tauri build`, as development mode can behave differently.",
    effort: "S",
  },
  tauri_csp_modification_disabled: {
    problem: "Tauri has been told not to strengthen the content security policy",
    why: "Tauri normally marks your own scripts and styles so that only they can run. Turning that off, wholly or in part, leaves injected code a way in.",
    fix: "Remove `dangerousDisableAssetCspModification`, or set it to `false`. If one library breaks because it adds inline styles, name only that directive, for example `[\"style-src\"]`, and never include `script-src`. Rebuild and check the console for blocked items.",
    effort: "S",
  },
  tauri_remote_ipc_access: {
    problem: "Websites outside the app can call its internal commands",
    why: "If one of those sites is hacked, or its domain lapses, whoever holds it can use your app's features on every customer's computer.",
    fix: "Ship the interface inside the app and remove `dangerousRemoteDomainIpcAccess` (version 1) or the capability's `remote.urls` (version 2). If a remote page must have access, name one exact `https://` address with no wildcard, and give it a separate capability holding only the commands it needs.",
    effort: "M",
  },
  tauri_global_api: {
    problem: "Tauri's functions are available to every script on the page",
    why: "Any third-party or injected script can find them on `window.__TAURI__` without effort. The commands you allow still set the limit, so this mostly makes an attack easier.",
    fix: "Set `app.withGlobalTauri` to `false` (`build.withGlobalTauri` in version 1) and import what you need, for example `import { invoke } from \"@tauri-apps/api/core\"`. Then cut your capabilities down to the commands the interface calls, which is the stronger protection.",
    effort: "S",
  },
  tauri_updater_signature: {
    problem: "The Tauri updater has no public key to check updates with",
    why: "The app has no way to tell your update from an impostor's, so updating is either broken or unsafe.",
    fix: "Run `npm run tauri signer generate -- -w ~/.tauri/myapp.key`. Put the public key in `plugins.updater.pubkey` (`tauri.updater.pubkey` in version 1) and give your build the private key as `TAURI_SIGNING_PRIVATE_KEY` (`TAURI_PRIVATE_KEY` in version 1). Back the private key up safely: if you lose it, installed copies cannot be updated.",
    effort: "S",
  },
  tauri_fs_scope: {
    problem: "The app may read or write far more of the disk than it needs",
    why: "If a script gets into the window, it can reach the customer's documents and saved credentials, not only your app's own files.",
    fix: "In the file-system capability, replace paths such as `$HOME/**` with `$APPDATA/**` or `$APPLOCALDATA/**`, and allow only the read or write commands you use. To open a customer's own file, use the dialog plugin, which gives access to the file they pick. Confirm that reading a file elsewhere is refused.",
    effort: "S",
  },
  tauri_shell_scope: {
    problem: "The app can run a program without limits on its arguments",
    why: "Many ordinary programs can be made to do harm through their arguments. An injected script could use yours to run its own code.",
    fix: "In the `shell:allow-execute` or `shell:allow-spawn` entry, list each argument: fixed text as strings, and changing values as `{ \"validator\": \"^[a-z0-9-]+$\" }`. Avoid `\"args\": true`; use `false` when there are none. Better still, write a Rust command that does the one job and takes checked values.",
    effort: "S",
  },
  tauri_shell_open_validator: {
    problem: "The app can open links without a tight limit on where they go",
    why: "Links to files and other programs can start software on the customer's computer. A bad link in content would then do more than open a page.",
    fix: "In version 2, use the opener plugin with a scope: `{ \"identifier\": \"opener:allow-open-url\", \"allow\": [{ \"url\": \"https://example.com/*\" }] }`, naming your own domains. If you still use `shell:allow-open`, set `plugins.shell.open` to a pattern such as `\"^https://\"`. Try opening a `file:` link to check it is refused.",
    effort: "S",
  },
  desktop_embedded_secret: {
    problem: "A secret key is written into the app you ship",
    why: "Anyone who installs the app can unpack it and copy the key, then use that service at your expense or reach the data behind it.",
    fix: "Replace the key at its provider now, as every shipped copy contains it. Keep the new one on your server and have the app call your own endpoint, which checks who is signed in and limits use. Reading it from an environment variable at build time does not help, because the value still ends up in the app.",
    effort: "M",
  },
};
