import type { GuidanceTable } from "./types";

/** Chrome extensions and command-line packages, read from source. */
export const SECURITY_EXTENSION_GUIDANCE: GuidanceTable = {
  // ── Extension: permissions and reach ──
  ext_host_permissions_scoped: {
    problem: "The extension asks for access to every website",
    why: "People see a warning that it can read and change all their data on all sites, and many will cancel. If the extension is ever hijacked, that access includes their bank and email.",
    fix: "Replace `<all_urls>` or `*://*/*` in `host_permissions` with the sites you use, for example `https://*.example.com/*`. If it should work on whatever page the person is on, use the `activeTab` permission with `chrome.scripting.executeScript`, which grants access only when they click. If it truly needs every site, explain why in the store listing's justification field.",
    effort: "M",
  },
  ext_high_risk_permissions: {
    problem: "The extension asks for powerful browser permissions",
    why: "Some of these show an alarming warning at install and get a closer look in store review. Each one also widens the harm if the extension is compromised.",
    fix: "For each one listed, find the API call that needs it and remove it if there is none. `tabs` is often unnecessary, as `activeTab` gives the current page's address and title. Move features only some people use to `optional_permissions` and ask with `chrome.permissions.request()` when they click. Write a one-line reason for each that remains in the store dashboard.",
    effort: "M",
  },
  ext_content_script_scope: {
    problem: "The extension's script runs on every page people visit",
    why: "It slows down every site, may break some, and sees pages that have nothing to do with your product, such as a bank account.",
    fix: "Narrow `matches` in `content_scripts` to the sites you support and add `exclude_matches` for sensitive areas. If the feature starts with a click, remove the entry and inject the script then, using `activeTab` and `chrome.scripting.executeScript({ target: { tabId }, files: [\"content.js\"] })`.",
    effort: "M",
  },
  ext_x_content_script_matches: {
    problem: "Page scripts are set to load on all addresses",
    why: "Your code runs in places it was never tested, and store reviewers ask why it needs to.",
    fix: "Set `content_scripts[].matches` to the exact patterns you need, such as `https://app.example.com/*`. For sites a customer adds later, request that address with `chrome.permissions.request({ origins: [...] })` and register it with `chrome.scripting.registerContentScripts`.",
    effort: "S",
  },
  ext_x_optional_permissions: {
    problem: "The extension asks for access to all sites as soon as it is installed",
    why: "People have to agree to the broadest warning before they have seen what the extension does. Asking later, in context, is easier to accept.",
    fix: "Move the broad pattern from `host_permissions` to `optional_host_permissions`. When someone uses the feature, call `chrome.permissions.request({ origins: [\"https://example.com/*\"] })` inside the click handler, and handle a refusal politely. Existing users keep what they already granted.",
    effort: "M",
  },
  ext_web_accessible_resources: {
    problem: "Any website can load files from inside the extension",
    why: "A site can use them to tell who has your extension installed. An extension page opened this way could also be placed in a hidden frame and tricked into clicks.",
    fix: "Limit each `web_accessible_resources` entry to the files a page really needs, and set `matches` to the sites that need them instead of `<all_urls>`. Add `\"use_dynamic_url\": true` where the page does not need a fixed address. Never list pages that perform actions.",
    effort: "S",
  },
  ext_externally_connectable_scoped: {
    problem: "The extension accepts messages from too many websites",
    why: "Any matching page can send it instructions. If one of those sites is hostile or hacked, it can use the extension's access.",
    fix: "In `externally_connectable.matches`, list the exact sites you run, such as `https://app.example.com/*`, or remove the key if no site needs to talk to the extension. In `chrome.runtime.onMessageExternal`, also check `sender.origin` against the same list before acting.",
    effort: "S",
  },
  ext_x_external_connectable: {
    problem: "Every website is allowed to message the extension",
    why: "A page someone visits by chance could ask your extension for data or trigger its features.",
    fix: "Replace the pattern that matches all addresses in `externally_connectable` with your own domains over `https`. Accept only a short list of message types, check their contents, and return nothing sensitive. From another site's console, `chrome.runtime.sendMessage` should no longer reach the extension.",
    effort: "S",
  },

  // ── Extension: code and content ──
  ext_no_remote_code: {
    problem: "The extension allows code that is not in its package",
    why: "The Chrome Web Store rejects Manifest V3 extensions that run code from elsewhere. Someone who gains control of that server could also change what the extension does.",
    fix: "Download any outside library, bundle it with the extension and load it with a relative path. Remove remote addresses and `'unsafe-eval'` from `content_security_policy.extension_pages`, leaving `script-src 'self'; object-src 'self'`. Data such as JSON settings may still be fetched, as long as it is never run as code.",
    effort: "M",
  },
  ext_csp_unsafe_inline: {
    problem: "The extension's security policy allows inline scripts",
    why: "If text from a website reaches an extension page, code hidden in it could run with the extension's access. Chrome also rejects this setting for Manifest V3 pages.",
    fix: "Remove `'unsafe-inline'` from the `script-src` part of `content_security_policy`. Move inline `<script>` blocks into `.js` files, and swap attributes such as `onclick` for `addEventListener`. Open each extension page with the console showing and fix anything it reports as blocked.",
    effort: "S",
  },
  ext_no_eval: {
    problem: "The extension runs text as code",
    why: "If any of that text comes from a web page or server, someone else decides what your extension does. It is also a common reason for store rejection.",
    fix: "Remove `eval()`, `new Function()` and string arguments to `setTimeout`. Use `JSON.parse` for data and a lookup of named functions for choices. If a library needs evaluation, find a build that does not, or run it in a page listed under `sandbox.pages`, which has no access to extension APIs.",
    effort: "M",
  },
  ext_x_no_eval_in_content: {
    problem: "A script the extension adds to pages evaluates strings as code",
    why: "That script reads content from sites you do not control. A page could supply text that runs with your script's access.",
    fix: "Find each `eval(` and `new Function(` and replace it with ordinary code: `JSON.parse(text)` for data, `obj[key]` with a checked key for lookups. If it comes from a bundled development build, make a production build, since some bundlers use `eval` for source maps (`devtool: \"source-map\"` in webpack avoids it).",
    effort: "M",
  },
  ext_dom_injection: {
    problem: "The extension builds parts of its pages from raw HTML",
    why: "Text from a website could carry hidden markup that changes what the person sees, or runs code where the policy allows it.",
    fix: "Use `element.textContent = value` for text and `document.createElement` for structure. Where you must show formatted content, pass it through DOMPurify first: `el.innerHTML = DOMPurify.sanitize(html)`. Test by feeding in `<img src=x onerror=alert(1)>`, which should appear as text or vanish.",
    effort: "M",
  },
  ext_x_innerhtml_injection: {
    problem: "HTML strings are inserted directly into a page",
    why: "In a script that runs on websites, unsafe markup can execute as part of that site, using the visitor's signed-in session.",
    fix: "Search for `innerHTML`, `outerHTML` and `insertAdjacentHTML`. Change each to `textContent` or built elements, and run anything that must stay HTML through a sanitiser at that exact line, since having one installed does not protect calls that skip it. Fixed strings with no outside values are safe to leave.",
    effort: "M",
  },
  ext_message_sender_validation: {
    problem: "The extension acts on messages without checking who sent them",
    why: "Its background script can do things a web page cannot. If a compromised page takes over your page script, it can send requests that look like yours.",
    fix: "At the start of each `chrome.runtime.onMessage` listener, check `sender.id === chrome.runtime.id`, and for page scripts check `new URL(sender.url).origin` against the sites you support. Give each message a fixed `type`, check its fields, and never fetch an address simply because a message asked for it.",
    effort: "S",
  },
  ext_x_message_sender_check: {
    problem: "Message handlers never look at the sender",
    why: "The background script cannot tell a request from its own popup from one sent by a script on an untrusted page, so both get the same answers.",
    fix: "Use the listener's second argument: `(msg, sender, sendResponse) => { if (sender.id !== chrome.runtime.id) return; ... }`. For actions only the popup or options page may take, also require `sender.origin` to equal `chrome-extension://${chrome.runtime.id}`. Return as little data as the caller needs.",
    effort: "S",
  },

  // ── Extension: data and platform rules ──
  ext_oauth_secret_committed: {
    problem: "The extension's manifest contains an OAuth client secret",
    why: "Every person who installs the extension can open the file and read it. They could then pretend to be your app when asking people to sign in.",
    fix: "Create a new secret at the provider and disable this one. Remove `client_secret` from the manifest; only `client_id` and `scopes` belong there. For Google, use `chrome.identity.getAuthToken`. For others, use `chrome.identity.launchWebAuthFlow` with PKCE, or have your own server exchange the code.",
    effort: "M",
  },
  ext_token_storage: {
    problem: "A sign-in token is kept in the extension's long-term storage",
    why: "It stays on the computer unencrypted after the browser closes, and with synced storage it is copied to the person's other devices. Anyone who can read the browser profile can use it.",
    fix: "Keep access tokens in `chrome.storage.session`, which is held in memory and cleared when the browser closes. For Google accounts, call `chrome.identity.getAuthToken` when needed and store nothing. If you must keep a refresh token, use `chrome.storage.local`, make it short-lived and revocable, and delete it on sign-out.",
    effort: "M",
  },
  ext_update_url_https: {
    problem: "The extension checks for updates over plain http",
    why: "Someone on the same network could interfere with the update answer, block new versions or offer a different file.",
    fix: "Change `update_url` in `manifest.json` to an `https://` address. If you publish in the Chrome Web Store, remove the key altogether, because the store sets it for you.",
    effort: "S",
  },
  ext_x_privacy_policy: {
    problem: "No privacy policy is declared for an extension that handles personal data",
    why: "The Chrome Web Store requires one when an extension collects user data, and can reject or remove a listing without it.",
    fix: "Publish a page saying what you collect, why, who receives it and how to have it deleted. Add its address in the Chrome Web Store developer dashboard, on the Privacy tab, and make sure your data-use answers there match it. The manifest has no field for this.",
    effort: "M",
  },
  ext_x_storage_sync_size: {
    problem: "Whole objects are saved to synced storage, which has small limits",
    why: "Chrome refuses anything over about 8 KB an item or 100 KB in total. When someone's data grows past that, their changes stop saving.",
    fix: "Keep only small settings in `chrome.storage.sync` and put lists, history and cached data in `chrome.storage.local`. Check `chrome.storage.sync.QUOTA_BYTES_PER_ITEM` before writing, and catch the rejected promise so the person is told. Test with a very large saved list.",
    effort: "S",
  },
  ext_x_declarative_net_request: {
    problem: "The extension watches network requests with the older webRequest API",
    why: "It can see everything the person loads on the sites it covers. In Manifest V3, using it to block or change requests works only for extensions installed by company policy.",
    fix: "If you block, redirect or change headers, write rules for `chrome.declarativeNetRequest` in a JSON file and list it under `declarative_net_request.rule_resources`. Remove `webRequestBlocking`. If you only observe requests, `webRequest` is still allowed, so keep it but limit the host permissions.",
    effort: "M",
  },
  ext_x_service_worker_lifetime: {
    problem: "The background script keeps information in memory that Chrome will clear",
    why: "Chrome stops an idle background script after about 30 seconds. Counters, sign-in state and queued work held in variables disappear, which looks like random bugs.",
    fix: "Save state with `chrome.storage.session` or `chrome.storage.local` when it changes and read it back at the start of each event. Replace long `setTimeout` or `setInterval` calls with `chrome.alarms`, and register all listeners at the top level of the file. Test by pressing Stop on the worker in `chrome://serviceworker-internals`.",
    effort: "M",
  },
  ext_x_version_scheme: {
    problem: "The extension's version number is missing or not in a form Chrome accepts",
    why: "Chrome will not load the extension and the store will refuse the upload.",
    fix: "Set `version` in `manifest.json` to one to four whole numbers separated by dots, each from 0 to 65535 with no leading zeros, such as `\"1.4.2\"`. Put labels like `1.4.2-beta` in `version_name`. Each upload needs a higher number than the last.",
    effort: "S",
  },
  ext_x_icons_complete: {
    problem: "One or more of the standard extension icon sizes is missing",
    why: "Chrome stretches another size or shows a plain letter, so the extension looks unfinished at install and in the store.",
    fix: "Add PNG files at 16, 48 and 128 pixels under `icons` in the manifest: `{ \"16\": \"icons/16.png\", \"48\": \"icons/48.png\", \"128\": \"icons/128.png\" }`. A 32-pixel version helps on Windows. Draw the smallest one separately if detail is lost.",
    effort: "S",
  },
  ext_x_minimum_chrome_version: {
    problem: "The extension does not say which Chrome version it needs",
    why: "Someone on an older browser can install it and find that features fail with no explanation.",
    fix: "Find the newest API you use and look up the version that added it in Chrome's extension reference. Set, for example, `\"minimum_chrome_version\": \"116\"` in the manifest. The store then stops older browsers installing it.",
    effort: "S",
  },

  // ── Command-line packages ──
  cli_install_scripts: {
    problem: "The package runs code automatically when it is installed",
    why: "Attackers often use install scripts to spread harmful packages, so many companies block them. Your tool may then fail to install or arrive half set up.",
    fix: "Move build steps to `prepack`, which runs before publishing, and ship the built files. Do any set-up the first time the command runs, with a clear message. For native code, publish ready-made binaries as `optionalDependencies` for each platform. Test with `npm install --ignore-scripts`.",
    effort: "M",
  },
  cli_bin_name_safe: {
    problem: "The command has the same name as a standard system command",
    why: "Installing the package could change what happens when someone types that command, breaking their scripts or hiding the real tool.",
    fix: "Rename the entry in `bin` to something specific to your product, such as `\"acme-deploy\": \"dist/cli.js\"`. Check it is free with `command -v acme-deploy` on macOS and Linux. Publish it as a major version and tell users the new name.",
    effort: "S",
  },
  cli_publish_provenance: {
    problem: "Published versions carry no visible proof of where they were built",
    why: "People installing the package cannot confirm it came from your source code. If a publishing token is stolen, a fake release looks the same as a real one.",
    fix: "Set up trusted publishing for the package on npmjs.com, naming your repository and workflow. In that GitHub Actions job use npm 11.5.1 or later, add `permissions: { id-token: write, contents: read }` and run `npm publish`; provenance is then added for public packages and no token is stored. Check with `npm audit signatures`.",
    effort: "S",
  },
  cli_lockfile_committed: {
    problem: "The tool's repository has no lockfile",
    why: "Your release build can use different library versions from the ones you tested, so a bad or compromised update can end up in what you publish.",
    fix: "Commit `package-lock.json`, `pnpm-lock.yaml` or `yarn.lock`, and use `npm ci` in your build and release jobs. Check it is not listed in `.gitignore`. People who install your tool still resolve their own versions, so bundle dependencies or publish `npm-shrinkwrap.json` if they must match.",
    effort: "S",
  },
  cli_embedded_secret: {
    problem: "A secret key is written into the package's code",
    why: "Everyone who installs the package gets the key, and old versions stay downloadable. They can use the service in your name and at your cost.",
    fix: "Replace the key at the provider first; unpublishing does not recall copies. Then have each user supply their own through an environment variable or a `login` command, or send requests through your server. Before the next release, run `npm pack` and search the unpacked files for the key's prefix.",
    effort: "M",
  },
  cli_secret_via_argv: {
    problem: "The tool accepts a password or token as a command option",
    why: "Command options are saved in shell history and can be seen by other users of the same computer, and by anyone reading build logs.",
    fix: "Read the value from an environment variable such as `ACME_TOKEN`, from standard input with a `--token-stdin` flag, or from a hidden prompt. Keep the old option for one release with a warning, then remove it. Change the examples in your README too.",
    effort: "S",
  },
  cli_files_allowlist: {
    problem: "The package does not list exactly which files get published",
    why: "Anything left in the folder, such as test data, notes or a settings file with a password, can be published to everyone.",
    fix: "Add a `files` list to `package.json`, for example `\"files\": [\"dist\"]`. The README, licence and `package.json` are always included. Run `npm pack --dry-run` and read the list before each release; an `.npmignore` file only removes what you remember to name.",
    effort: "S",
  },
  cli_shell_injection: {
    problem: "The tool builds shell commands from values it is given",
    why: "A file or branch name containing symbols such as `;` or `$( )` could run extra commands on the user's computer.",
    fix: "Use `execFile` or `spawn` with a list of arguments and no `shell: true`: `execFile(\"git\", [\"checkout\", \"--\", name])`. Put `--` before values so they are not read as options. Test with a value such as `x; echo hacked`, which should be treated as plain text.",
    effort: "S",
  },
};
