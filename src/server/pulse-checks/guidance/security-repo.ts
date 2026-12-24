import type { GuidanceTable } from "./types";

/** Web project source, CI workflows, containers, dependencies and secrets in the repository. */
export const SECURITY_REPO_GUIDANCE: GuidanceTable = {
  // ── Secrets ──
  repo_secret_keys: {
    problem: "A working-looking secret key is saved in the code",
    why: "Everyone who can see the repository, now or later, can use it. Keys in public repositories are found by automated scanners very quickly.",
    fix: "Replace the key at its provider first; deleting the line is not enough, as git keeps the old version. Put the new value in your host's environment settings and read it with `process.env.NAME`. Check the provider's usage log for calls you do not recognise, then turn on secret scanning and push protection in GitHub.",
    effort: "S",
  },
  repo_env_committed: {
    problem: "An environment settings file is stored in the repository",
    why: "These files usually hold passwords and keys. Anyone with a copy of the code has whatever is in it, now or in an older version.",
    fix: "Read the file and replace every password or key in it at its provider. Then run `git rm --cached .env`, add `.env*` and `!.env.example` to `.gitignore`, and commit. Put live values in your host's environment settings. If it holds only harmless settings, move them to `.env.example` or a config file.",
    effort: "S",
  },
  secrets_in_git_history: {
    problem: "A deleted file with passwords or keys can still be read in git history",
    why: "Deleting a file does not remove its past versions. Anyone who can clone the repository can bring it back and use what is inside.",
    fix: "Replace every credential named in the finding first, because that is what makes the old copy worthless. Cleaning up is optional after that: run `git filter-repo --invert-paths --path path/to/file`, force-push, and have everyone clone again. Forks and existing copies keep the old history, so never rely on the clean-up alone.",
    effort: "M",
  },
  repo_prompt_injection_risk: {
    problem: "Text from users is placed straight into instructions for an AI model",
    why: "Someone can type their own instructions, and the model may follow them: revealing private data, ignoring your rules or using tools it was given.",
    fix: "Keep your instructions in the `system` message and send the user's text as a separate `user` message, clearly marked as content to work on. That lowers the risk but does not remove it, so check permissions in code, not in the prompt, and ask for confirmation before any action with real effects. Treat the answer as untrusted before displaying it.",
    effort: "M",
  },
  web_gitignore_covers_env: {
    problem: "Environment files are not reliably kept out of the repository",
    why: "It takes one `git add .` to publish your database password or payment key along with the code.",
    fix: "Add `.env`, `.env.*` and then `!.env.example` to `.gitignore`. Run `git ls-files | grep .env` to see whether one is already tracked; if so, remove it with `git rm --cached <file>` and replace any real key it held. `git check-ignore -v .env` should name your new rule.",
    effort: "S",
  },
  web_hardcoded_password: {
    problem: "A password appears to be written directly in the code",
    why: "If it is real, everyone with the code has it, and changing it means a new release. Old versions stay in git after you remove it.",
    fix: "If it is real, change it on the system it belongs to, then read the new one from the environment, for example `process.env.DB_PASSWORD`, and stop at start-up if it is missing. If it is only an example or test value, use an obvious stand-in such as `change-me` and keep it in test or sample files.",
    effort: "S",
  },
  pulse_url_secret: {
    problem: "A key or token is placed inside a web address in the code",
    why: "Web addresses are saved in browser history, server logs and analytics, and passed on to other sites. The key ends up in places you cannot control.",
    fix: "Send it in a header instead: `fetch(url, { headers: { Authorization: \"Bearer \" + process.env.API_TOKEN } })`, and make the call from your server. Replace the key, since it is already in the code and probably in logs. If the provider accepts keys only in the address, call it from the server and keep the address out of your logs.",
    effort: "S",
  },
  pulse_container_secret_layer: {
    problem: "The container image appears to have a password or key built in",
    why: "Anyone who can download the image can read the value with one command, even if a later step removes it.",
    fix: "Remove the `ARG` or `ENV` line and replace the credential. If it is needed only while building, use a build secret: `RUN --mount=type=secret,id=npm_token ...` with `docker build --secret id=npm_token,src=token.txt .`. If the running app needs it, pass it in when the container starts. Check with `docker history --no-trunc <image>`.",
    effort: "S",
  },

  // ── Code that handles untrusted input ──
  web_raw_html_injection: {
    problem: "Changing content is put on the page as raw HTML",
    why: "If any of it comes from a person or another system, hidden code in it can run in other customers' browsers and act as them.",
    fix: "Show plain text normally, as `{value}` in React or with `textContent`. Where you need formatting, clean it at that exact line: `dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }}` (`isomorphic-dompurify` if it runs on the server). Test with `<img src=x onerror=alert(1)>`. Content only your team writes is lower risk, but still worth cleaning.",
    effort: "M",
  },
  web_sql_string_building: {
    problem: "Database queries are built by joining text together",
    why: "Someone could type part of a query into a form or address and read, change or delete your data.",
    fix: "Pass values separately: `db.query(\"SELECT * FROM users WHERE email = $1\", [email])`, or `cursor.execute(\"... WHERE email = %s\", (email,))` in Python. In Prisma use `$queryRaw` with a template, not `$queryRawUnsafe`. Choose table and column names from a fixed list. Test the form with `' OR '1'='1`.",
    effort: "M",
  },
  web_dynamic_code_execution: {
    problem: "The code runs text as a program",
    why: "If a visitor can influence that text, they can run their own instructions on your server or in other people's browsers.",
    fix: "Replace `eval`, `new Function` or `exec` with something limited: `JSON.parse` for data, `ast.literal_eval` for simple Python values, or a lookup of named functions for choices. For formulas, use a parser library that understands only arithmetic. If you must run customers' code, do it in an isolated sandbox service.",
    effort: "M",
  },
  web_shell_injection: {
    problem: "The code runs operating system commands through a shell",
    why: "If a file name or form value reaches that command, a visitor could add their own command and take over the server.",
    fix: "Pass the program and its arguments separately. In Node: `execFile(\"convert\", [input, output])`. In Python: `subprocess.run([\"convert\", input, output], check=True)`, without `shell=True`, in place of `os.system`. Check values against a strict pattern first, or use a library that does the job without a command.",
    effort: "S",
  },
  web_unsafe_deserialization: {
    problem: "Saved data is loaded in a way that can run code",
    why: "If someone can supply or change that data, loading it can run their program on your server.",
    fix: "Use `yaml.safe_load` in place of `yaml.load`. Replace `pickle` and `marshal` with JSON and check the result against a schema, for example with Pydantic. If a machine-learning model forces you to use pickle, load only files you made, or switch to the `safetensors` format.",
    effort: "M",
  },
  pulse_open_redirect: {
    problem: "The site sends people to an address taken from the request",
    why: "A scammer can share a link that starts with your domain and ends on a copied sign-in page. People trust it because it begins with your name.",
    fix: "Accept only paths on your own site: `const u = new URL(next, \"https://example.com\"); res.redirect(u.origin === \"https://example.com\" ? u.pathname + u.search : \"/\")`. Checking that it starts with `/` is not enough, because `//evil.test` does too. For outside addresses, use a short name that maps to a fixed list.",
    effort: "S",
  },
  pulse_ssrf: {
    problem: "The server fetches whatever address a request gives it",
    why: "Someone can use your server to reach private systems, including the cloud address that hands out access keys.",
    fix: "If you know which sites are needed, allow only those hostnames over `https`. If any address must work, look up its IP, refuse private, loopback and link-local ranges such as `169.254.169.254`, connect to the IP you checked, and repeat the check on each redirect. Add a timeout and a size limit. Test with `http://127.0.0.1` and `http://169.254.169.254`.",
    effort: "M",
  },
  pulse_webhook_replay: {
    problem: "Incoming webhooks are not fully checked for fakes or repeats",
    why: "Someone could send a false or copied event, such as a payment that never happened, and your system would act on it.",
    fix: "Check the provider's signature against the raw request body before anything else. For Stripe: `stripe.webhooks.constructEvent(rawBody, req.headers[\"stripe-signature\"], secret)`, which also refuses old timestamps. For others, compare an HMAC with `crypto.timingSafeEqual`. Save each event's ID with a unique constraint and ignore repeats. An unsigned request should get a 400.",
    effort: "S",
  },
  pulse_upload_limit: {
    problem: "File uploads have no size limit",
    why: "One huge file, sent by accident or on purpose, can fill the disk or memory and stop the service for everyone.",
    fix: "Set it where the file is received: `multer({ limits: { fileSize: 10 * 1024 * 1024, files: 1 } })`, `MAX_CONTENT_LENGTH` in Flask, or count bytes while reading in FastAPI. Add the same cap at the proxy, such as `client_max_body_size 10m;` in nginx. Send a larger file and expect a 413 with a clear message on the form.",
    effort: "S",
  },

  // ── Data access ──
  web_supabase_rls_migrations: {
    problem: "Supabase tables are missing the rules that keep strangers out",
    why: "The public key in your website lets anyone ask the database for data. Without row-level rules, or with a rule that always says yes, they can read and possibly change other customers' records.",
    fix: "For each table, add `alter table public.orders enable row level security;` and a rule such as `create policy \"own orders\" on public.orders for select to authenticated using ((select auth.uid()) = user_id);`, plus rules for insert, update and delete with `with check`. Keep `using (true)` only for data meant to be public. Test signed out, using the public key, and as two different users.",
    effort: "M",
  },
  pulse_public_storage_policy: {
    problem: "File storage appears to be open to the public in the code",
    why: "If the files are private, anyone with a link, or anyone at all, could view them. If uploads are open too, strangers can store files at your expense.",
    fix: "Make the bucket private (`public: false` in Supabase, Block Public Access in S3) and give out short-lived links, for example `createSignedUrl(path, 60)`. In Firebase, replace `if true` with a rule such as `if request.auth.uid == userId`. Keep public access only for files meant for everyone, such as product photos, and never allow public writes.",
    effort: "M",
  },

  // ── Server configuration ──
  web_debug_mode_enabled: {
    problem: "The code switches the framework's debug mode on",
    why: "If this reaches the live site, errors show visitors your code and settings. In Flask, the debug page can also let someone run commands on the server.",
    fix: "Remove `DEBUG = True` or `app.run(debug=True)` and read it from the environment, with off as the default. Run the live app under Gunicorn or Uvicorn, not the built-in development server. Visit an address that causes an error on the live site; you should see a plain message.",
    effort: "S",
  },
  web_allowed_hosts_wildcard: {
    problem: "The Django site accepts requests for any domain name",
    why: "Links the site builds, such as those in password-reset emails, can be made to point to someone else's domain.",
    fix: "Replace `\"*\"` in `ALLOWED_HOSTS` with your own domains, for example `[\"example.com\", \".example.com\"]`, where the leading dot covers subdomains. Use `[\"localhost\", \"127.0.0.1\"]` in development settings. A request with a false `Host` header should then return 400.",
    effort: "S",
  },
  web_cors_source_config: {
    problem: "The code lets any website read your API's responses",
    why: "For a public API that can be fine. Where people sign in with cookies, it can let another site read a customer's data while they are visiting it.",
    fix: "Name your own sites: `cors({ origin: [\"https://app.example.com\"] })`, or `allow_origins=[\"https://app.example.com\"]` in FastAPI. Add `credentials: true` only alongside a named list. If the API really is public, keep `*`, accept no cookies, and leave a comment saying so.",
    effort: "S",
  },
  web_security_headers_middleware: {
    problem: "The Node server does not add protective browser headers",
    why: "Without them, browsers fall back to looser rules, so a flaw such as an injected script does more damage. This may already be handled at your CDN or proxy.",
    fix: "Install the package for your framework and register it before your routes: `helmet` for Express, `@fastify/helmet` for Fastify, `koa-helmet` for Koa. Start its content security policy with `reportOnly: true`, fix what it reports, then enforce it. Scan the live site again to see the headers arrive.",
    effort: "S",
  },
  web_tls_verification_disabled: {
    problem: "The code ignores security certificate errors on outgoing calls",
    why: "Someone between your server and the other service could pretend to be it, then read or change what you send.",
    fix: "Remove `verify=False`, `rejectUnauthorized: false` or `NODE_TLS_REJECT_UNAUTHORIZED=0`. If the other server uses a private certificate, trust that one: `verify=\"/path/ca.pem\"` in Python, or `NODE_EXTRA_CA_CERTS=/path/ca.pem` for Node. If its certificate has expired, get it renewed.",
    effort: "S",
  },
  web_plaintext_api_calls: {
    problem: "The code calls an outside service over unencrypted http",
    why: "Anything sent, including keys and customer details, can be read or changed on the way.",
    fix: "Change the address to `https://` and check it responds with `curl -I https://service.example.com`. If the provider does not offer https, look for a newer endpoint or another provider, and send nothing private until then. Calls inside your own private network are lower risk.",
    effort: "S",
  },

  // ── Libraries and set-up ──
  web_dependency_pinning: {
    problem: "The project's libraries are not fixed to known versions",
    why: "A fresh install can bring in different code from the last one. That can break a release or let in a compromised package without anyone noticing.",
    fix: "Replace `*`, `latest` and links to git branches with version numbers. Run `npm install` (or your own tool's equivalent), commit the lockfile, and use `npm ci` in CI and deployment. Turn on Dependabot or Renovate so updates arrive as changes you can test.",
    effort: "S",
  },
  dependency_osv_vulnerabilities: {
    problem: "The project uses library versions with known security flaws",
    why: "These flaws are public, so attackers know what to look for. How much it matters depends on whether your app uses the affected part.",
    fix: "Work down the libraries table: it puts what reaches the live product first, and says what to do for each. Upgrade the library named, for example `npm install next@15.5.29`. If another library brings it in, upgrade that one, or set `overrides` in `package.json` if it has no newer version. Run your tests and deploy. Ones only developers use can wait for the next round.",
    effort: "M",
  },
  web_curl_pipe_shell: {
    problem: "Set-up instructions run a script straight from the internet",
    why: "Whoever controls that address decides what runs on your developers' computers or servers. If it is hacked, so are they.",
    fix: "Use a package manager with a set version where there is one. Otherwise download a specific release, check it and then run it: `curl -fsSLO https://example.com/v1.2.3/install.sh && echo \"<sha256>  install.sh\" | sha256sum -c && sh install.sh`. Link to the script's source in the README so people can read it first.",
    effort: "S",
  },
  pulse_install_lifecycle_risk: {
    problem: "Installing the project's packages runs a shell script or inline code",
    why: "It runs on every developer's computer and build server without being asked for. A change to that script or its download reaches all of them.",
    fix: "Look at `preinstall`, `install`, `postinstall` and `prepare` in `package.json`. Move downloads and set-up to a command people run on purpose, such as `npm run setup`. If a step must stay automatic, run a file kept in the repository, such as `node scripts/setup.js`, use exact versions and check downloads against a checksum. Confirm the project works after `npm ci --ignore-scripts`.",
    effort: "S",
  },

  // ── CI and containers ──
  pulse_ci_untrusted_checkout: {
    problem: "An automated workflow runs outsiders' code with your project's access",
    why: "A stranger could open a pull request whose code runs with your repository's token, and possibly its secrets, before anyone reviews it.",
    fix: "Build and test outside contributions in a workflow triggered by `pull_request`, which gets no secrets for forks. If a job uses `pull_request_target` or `workflow_run`, remove the checkout of `github.event.pull_request.head.sha`, or limit it to work that never runs that code. Set `permissions: contents: read` at the top of the file.",
    effort: "M",
  },
  pulse_ci_untrusted_privilege: {
    problem: "Outsiders' input reaches a workflow that holds secrets or write access",
    why: "Someone could use a pull request to steal your deployment keys or change your code without approval.",
    fix: "Split it in two: a `pull_request` workflow with no secrets that builds and saves a result, and a separate one that uses secrets but never runs the contributor's code and treats the saved result as untrusted. Pass titles and branch names through `env:` and use `\"$TITLE\"` in the script, never `${{ }}` inside `run:`. Replace any secret that may have been exposed.",
    effort: "M",
  },
  pulse_ci_remote_shell: {
    problem: "The build downloads a script and runs it without checking it",
    why: "If that address is hacked, the attacker's code runs in your build, where it can reach deployment keys and change what you release.",
    fix: "Use the tool's official action or package at a fixed version. If you need the script, download a numbered release, compare it with a checksum stored in your repository (`echo \"<sha256>  install.sh\" | sha256sum -c -`), then run it. The build should fail if you change one character of the checksum.",
    effort: "S",
  },
  pulse_container_nonroot: {
    problem: "The app's container runs as the all-powerful root user",
    why: "If someone breaks into the app, they control everything in the container and have a better chance of reaching the server beneath it.",
    fix: "In the final stage of the Dockerfile, copy files with `COPY --chown=node:node . .` and add `USER node` before `CMD` in Node images. In others, create a user first: `RUN useradd --system --uid 10001 app` then `USER 10001`. Listen on a port above 1024. `docker run --rm <image> id -u` should not print 0.",
    effort: "S",
  },
};
