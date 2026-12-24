import type { GuidanceTable } from "./types";

/** Checks added in December 2026. */
export const NEW_2026_GUIDANCE: GuidanceTable = {
  framework_known_exploited_version: {
    problem: "The site runs a framework version with a serious published security flaw",
    why: "Attackers scan the whole internet for versions like this, so a small site is found as easily as a large one. The worst of these flaws let a stranger take over the server without signing in.",
    fix: "For Next.js, run `npx @next/codemod@latest upgrade` or `npm install next@latest`, then deploy and check the version again. For WordPress, open Dashboard, then Updates, update core, and turn on automatic updates. If the report says the flaw is being used by attackers, also replace the server's secrets and look for files or administrators you did not add.",
    effort: "M",
  },
  dependency_malicious_packages: {
    problem: "The project installs a package that was published to do harm",
    why: "These packages usually run as soon as they are installed and copy passwords and keys from the developer's computer or build server. Removing the package does not undo that.",
    fix: "Pin a clean version of the package, or remove it, then delete `node_modules` and the lockfile entry and reinstall with `npm ci --ignore-scripts`. From a different, clean computer, replace every key the affected machines could read: npm, GitHub, cloud, database and `.env` values. Read the linked advisory for files it leaves behind.",
    effort: "L",
  },
  // ── What the browser reports ──
  rendered_no_script_errors: {
    problem: "A script on this site crashes when the page opens",
    why: "When a script stops, whatever it was going to set up never happens: a menu that will not open, a form that does nothing, a basket that stays empty. The page can still look finished, so nobody reports it.",
    fix: "Open the page named in the report in Chrome, press F12 and choose Console. The red line gives the same file and line. If the error says something is null, the script is looking for an element that is not on this page: check it exists first, or load the script only where it is needed. Reload and confirm the Console is clear.",
    effort: "S",
  },
  rendered_own_files_load: {
    problem: "The page asks for one of its own files and it is not there",
    why: "A missing stylesheet leaves a page looking broken, and a missing script leaves part of it not working. It often starts with a release that removed old files while people, or a cache, still had the old page.",
    fix: "Open the address of the missing file. If the file was renamed or removed, take out the line that asks for it or point it at the new name. If it appeared after a release, publish the new files before the new pages, keep the previous release's files for a while, and clear the CDN cache.",
    effort: "S",
  },
  rendered_browser_log_clean: {
    problem: "The browser lists smaller problems on this site",
    why: "Nice to have: these are files the browser refused, requests that came back empty and features due to be removed. Visitors may not notice today, but each one is something that was meant to work.",
    fix: "Open the page in Chrome, press F12, and look at Console and then Issues. Change `http://` addresses to `https://`, add a blocked address to the Content-Security-Policy if you meant to allow it, and remove code that asks for things that no longer exist.",
    effort: "S",
  },
  // ── Certificate, domain and links ──
  tls_certificate_chain: {
    problem: "The server leaves out part of its security certificate",
    why: "Desktop browsers usually fetch the missing part themselves, so the site looks fine to you. Some phones, apps and services that call your site, including payment webhooks, refuse to connect.",
    fix: "Install the full chain, not only your own certificate. With nginx, point `ssl_certificate` at `fullchain.pem` rather than `cert.pem`. On shared hosting, paste the issuer's CA bundle into the certificate settings, or ask the host to install the intermediate certificate. Confirm at ssllabs.com/ssltest that the chain is complete.",
    effort: "S",
  },
  tls_old_versions_refused: {
    problem: "The server still accepts versions of encryption retired in 2021",
    why: "Nice to have: every current browser picks a newer version, so visitors are not at risk today. Card-payment and security reviews fail a site for it.",
    fix: "Set the minimum to TLS 1.2. On Cloudflare: SSL/TLS, Edge Certificates, Minimum TLS Version. With nginx: `ssl_protocols TLSv1.2 TLSv1.3;`. Behind a load balancer, change its security policy instead. Only very old devices are turned away, such as Android 4 and Internet Explorer 10.",
    effort: "S",
  },
  domain_registration_expiry: {
    problem: "The domain name is close to running out",
    why: "If it lapses, the website and every email address on it stop together, and somebody else may be able to register the name. Renewals usually fail quietly, because a card expired or the reminder went to someone who has left.",
    fix: "Sign in to the registrar (GoDaddy, Namecheap, 123 Reg or whoever you bought it from) and check auto-renew is on and the card is current. Renew it now if you are not sure: the extra year is added to the end. Check the account's email address belongs to someone who still works there.",
    effort: "S",
  },
  crawl_broken_external_links: {
    problem: "Links on this site lead to pages that no longer exist",
    why: "A visitor who clicks one reaches an error on somebody else's site and may not come back. If the domain itself has gone, anyone can buy it and receive your visitors.",
    fix: "Open each link in the report. Point it at the page's new address, link to another source, or remove it. Deal first with any whose domain no longer exists.",
    effort: "S",
  },
  runtime_end_of_life: {
    problem: "The project runs on a version that no longer gets security fixes, or soon won't",
    why: "Once support ends, new security holes in that version are published but never repaired. Hosting companies and libraries drop old versions too, so waiting turns a small upgrade into a large one.",
    fix: "Move to the newest long-term version, one major version at a time. Change it everywhere it is set: `.nvmrc`, `engines` in `package.json`, the Dockerfile's `FROM` line, the build workflow and your hosting settings. Read the upgrade guide for that version, run the tests, try it on a preview, then deploy.",
    effort: "M",
  },
  dependency_undeclared_imports: {
    problem: "The code uses a package that the project never lists",
    why: "The app may work on one computer and fail on the next. If the name isn't on the npm registry at all, which happens when an AI assistant makes one up, a stranger can register it and have their code installed.",
    fix: "For each package named, check it is the one you meant, on npmjs.com. If it is, run `npm install <name>` and commit `package.json` and the lockfile. If the name doesn't exist, remove the import and use a real library. Don't install a name you haven't checked.",
    effort: "S",
  },
  dependency_deprecated_packages: {
    problem: "The project uses library versions their makers have retired",
    why: "A retired version gets no more fixes, so a security hole found tomorrow stays open. It is not a hole today.",
    fix: "Read the note beside each library. If it says to upgrade, install the newest version, for example `npm install next@latest`. If the whole library has been retired, move to the replacement the note suggests. Do one at a time and run the tests after each.",
    effort: "M",
  },
  dependency_registry_sources: {
    problem: "Some libraries are downloaded from outside the package registry",
    why: "A registry keeps every version for good and security warnings are matched against it. A repository or web address can change, disappear or change hands, and nobody will warn you about flaws in what it holds.",
    fix: "If the library has a published version, install that: `npm install <name>`. If you need your own changes, publish them as a private package under your own name. If it has to stay a repository link, point it at an exact commit, and never at a plain `http://` address.",
    effort: "S",
  },
  route_auth_outliers: {
    problem: "A few routes change data without checking who is calling",
    why: "Almost every other route in the project asks first, so these were probably missed. Anyone who finds the address could change or delete data without signing in.",
    fix: "Open each file named and add the same check the other routes start with, such as `const user = await requireUser()`. Then call it signed out, for example `curl -X POST https://your-site/api/orders`, and expect a 401. If a route is meant to be open, add a rate limit and a comment that says so, then dismiss this.",
    effort: "S",
  },
  supabase_public_functions: {
    problem: "Strangers may be able to call database functions that skip your rules",
    why: "These functions run with the owner's rights, so the row-level rules on your tables do not apply. The public key in your website is enough to call one, and it can read or change anything the function touches.",
    fix: "If only your server calls it, run `revoke execute on function public.my_function from public, anon, authenticated;`. If signed-in people call it, start the body with a check such as `if auth.uid() is null then raise exception 'not signed in'; end if;` and only touch their own rows. If it does not need the owner's rights, use `alter function public.my_function security invoker;`. Then call it with the public key and expect a refusal.",
    effort: "M",
  },
  supabase_function_search_path: {
    problem: "Some database functions do not say which schemas to look in",
    why: "Nice to have. A function that runs with the owner's rights could be steered to a table or function of the same name somewhere else. It takes someone who can already create things in your database.",
    fix: "Add `set search_path = ''` to each function, and write table names in full inside it, such as `public.orders`. For one that exists, run `alter function public.my_function set search_path = '';` after changing the names, then test it.",
    effort: "S",
  },
  supabase_bucket_listing: {
    problem: "Anyone can list every file in a public storage bucket",
    why: "Files in a public bucket open by their address, which is fine when only the right people know it. With this rule anyone can ask for the whole list, and then open each one.",
    fix: "Remove the rule: `drop policy \"Public read\" on storage.objects;`. Links to the files carry on working. If your app does need to list files, limit the rule to each person's own folder, such as `(storage.foldername(name))[1] = (select auth.uid())::text`. If the files are private, make the bucket private as well.",
    effort: "S",
  },
  save_errors_swallowed: {
    problem: "A save can fail without anyone being told",
    why: "The error is caught and thrown away, so the screen says it worked. The customer finds out later that their order, payment or message was never there, and there is nothing in the logs to explain it.",
    fix: "In each place named, let the error through, or handle it: record it with `console.error` or your error tracker, and return a failure so the screen can say so. If it really does not matter whether this one works, put a short comment in the `catch` that says why. Test by switching off the network or giving it a bad value.",
    effort: "S",
  },
  code_hidden_characters: {
    problem: "The code contains characters you cannot see",
    why: "They are used to hide instructions for AI tools, or code that runs, in what looks like an empty line. A reviewer would approve it without noticing.",
    fix: "Open each line named in an editor that marks invisible characters, as VS Code does. Find out who added it with `git blame`. If you did not, treat it as an attack: remove it, look at what else came in with that change, and replace the keys used on computers that ran it. If it came from pasted text, delete the line and type it again.",
    effort: "S",
  },
  agent_config_safe: {
    problem: "The settings for AI coding tools put your developers at risk",
    why: "These files are shared with everyone who opens the project, and the tools act on them by themselves. A key in one is a key everybody has, and a command in one runs on every developer's computer.",
    fix: "Move keys out: write `\"${MY_TOKEN}\"` in the settings and keep the value in your own environment, then replace the key that was shared. Instead of a command that downloads a script and runs it, install a fixed version of the tool. Use `https://` addresses, and keep settings that skip permission questions in your own `.claude/settings.local.json`, which is not shared.",
    effort: "S",
  },
  docs_match_code: {
    problem: "The project's documents name files or commands that are not there",
    why: "Nice to have. A new developer, or an AI coding tool, follows these instructions first and loses time when they do not work.",
    fix: "Go through the list and correct each one, or delete the line if the thing has gone. `git log --diff-filter=D --name-only` shows when a file was removed. Check the setup steps by following them in a fresh copy of the project.",
    effort: "S",
  },
  form_data_shared_before_submit: {
    problem: "What people type in your forms goes to other companies before they press Submit",
    why: "Somebody who changes their mind and leaves has still given their email address or phone number to a company they never agreed to. It is personal data shared without a choice.",
    fix: "In the settings of each company named, turn off the option that reads form fields: Meta Pixel calls it automatic advanced matching, TikTok calls it automatic advanced matching too, and Google calls it user-provided data. In session recording tools, mask all inputs. If you do want to match customers, send it from your server after they submit and have agreed. Then scan again.",
    effort: "S",
  },
  cookie_lifetime_over_13_months: {
    problem: "Some analytics or advertising cookies last longer than 13 months",
    why: "Nice to have. A shorter life means less history kept about each visitor. 13 months is what France's regulator gives for audience measurement; it is a sensible line elsewhere, not a rule everywhere.",
    fix: "Shorten the life in each tool. For Google Analytics, add `cookie_expires: 34128000` (395 days) to the `gtag('config', ...)` call, or set it in the tag in Tag Manager. For others, look for cookie expiry in the tool's settings. Then update the length in your cookie policy.",
    effort: "S",
  },
};
