import type { GuidanceTable } from "./types";

/** Infrastructure: hosting, DNS, deploys, repository basics, and what the scan itself could reach. */
export const PLATFORM_INFRA_GUIDANCE: GuidanceTable = {
  // ── Whether the scan could look ──────────────────────────────────────────
  "target_content_accessible": {
    problem: "Pulse could not read the page, so nothing else was checked",
    why: "If the site is down or its certificate is broken, visitors cannot get in either. If a sign-in page or bot protection stopped the scan, visitors may be fine and only this report is affected.",
    fix: "Open the address in a private browser window. If it fails for you too, fix the cause named in this finding first: an expired certificate, a wrong DNS record, a redirect loop or a server error. If it works for you, scan a public page, allow Pulse through your firewall or bot protection, or wait a few minutes after a rate limit, then scan again.",
    effort: "M",
  },
  "scan_collector_completeness": {
    problem: "Part of this scan did not finish, so some results are missing",
    why: "This is a problem with the scan, not proof of a fault in your product. The checks it affects are unknown, so do not read them as passed.",
    fix: "Run the scan again; most of these failures are brief network problems. If the same part fails twice, open the site in a private window and check that it loads without signing in and that a firewall is not blocking automated visits. Treat the missing areas as unchecked until a scan completes.",
    effort: "S",
  },
  "scan_extended_collector_completeness": {
    problem: "Some of the deeper checks in this scan did not finish",
    why: "The main results still stand, but the deeper areas named in this finding are unknown. It says nothing good or bad about your product.",
    fix: "Scan again at a quieter time, since these checks make extra requests that a busy or protected server may refuse. Look in your firewall log for blocked requests at the time of the scan. If it still fails, check the areas named in the finding by hand.",
    effort: "S",
  },
  "repo_collector_completeness": {
    problem: "Part of the code could not be read during this scan",
    why: "Some code checks are missing from this report. A clean result in those areas may only mean that nobody looked.",
    fix: "Check that the GitHub connection still has read access to the repository and its contents, and that GitHub's hourly request limit has not been reached, then scan again. Very large repositories may be read only in part; scanning the folder that holds the app can help.",
    effort: "S",
  },
  // ── Read from the live site ──────────────────────────────────────────────
  "http_redirect": {
    problem: "The insecure http address does not send visitors to https",
    why: "Someone who types your address or follows an old link may stay on an unprotected connection, where others on the same network can read or change what they see.",
    fix: "Redirect every http request to https with a 301 or 308. In nginx use `return 301 https://$host$request_uri;` in the port 80 block; in Cloudflare turn on \"Always Use HTTPS\"; Vercel and Netlify do it for you. Check with `curl -I http://example.com`: expect a 301 or 308 and a `Location` starting `https://`.",
    effort: "S",
  },
  "response_time": {
    problem: "The page was slow to load, or its speed could not be measured",
    why: "People leave when a page takes too long, especially on a phone. One slow result can be a passing moment, so confirm it before spending time on it.",
    fix: "Run `curl -o /dev/null -s -w \"%{time_starttransfer}\\n\" https://example.com` five times. If the first byte takes over about 0.8 seconds, look for slow database queries, a server far from your visitors, or an app that sleeps when idle. Cache pages that are the same for everyone, for example `export const revalidate = 300` in Next.js.",
    effort: "M",
  },
  "status_200": {
    problem: "The page did not return the normal \"OK\" response",
    why: "Search engines may leave the page out, and monitoring tools may report the site as down, even if something appears on screen. An error status usually means visitors are affected.",
    fix: "Run `curl -IL https://example.com` and read each status line. A 4xx points to a wrong address, a missing route or blocked access; a 5xx to an error in the server logs. If a redirect was reported, scan the final address instead. The last response for a working page should be 200.",
    effort: "M",
  },
  "custom_domain": {
    problem: "The site is on the hosting company's address, not your own domain",
    why: "Customers are less likely to trust an address that ends in someone else's name, and if you change host later, every link and search result has to be rebuilt.",
    fix: "Buy a domain, add it in your host's domain settings, and create the DNS records it shows: usually an A record for `example.com` and a CNAME for `www`. The certificate is normally issued for you. Then redirect the old address to the new one with a 301 or 308, and update sign-in callback addresses and email links.",
    effort: "S",
  },
  "cdn_detected": {
    problem: "No sign of a content delivery network was seen",
    why: "A delivery network keeps copies of your pages close to visitors. Without one, people far from your server wait longer and a busy day puts more strain on it. If all your visitors are local, it matters less.",
    fix: "Put Cloudflare, Fastly, Amazon CloudFront or your host's own network in front of the site, and give files with a hash in their name `Cache-Control: public, max-age=31536000, immutable`. Never cache pages that show account data. Check with `curl -I` on an image or script for a header such as `cf-cache-status` or `age`.",
    effort: "M",
  },
  "cdn_custom_caching_rules": {
    problem: "The page does not show how long it may be cached",
    why: "Without instructions, a delivery network may fetch the page from your server every time, so visitors wait longer than they need to.",
    fix: "Set `Cache-Control` by type of page: `public, s-maxage=300, stale-while-revalidate=86400` for public pages, and `private, no-store` for signed-in ones. In Next.js, use `revalidate` on the page or `headers()` in the config. Request the page twice with `curl -I`: the second reply should show a cache hit or a rising `age`.",
    effort: "S",
  },
  "mx_record": {
    problem: "This address is not set up to receive email",
    why: "Messages sent to people at this exact domain will bounce. If you use the address only for a website and your email lives elsewhere, that is normal.",
    fix: "If you expect email here, add the MX records your mail provider gives you, for example `smtp.google.com` with priority 1 for Google Workspace. If no email should ever arrive, publish a null MX, `0 .`, so senders know at once. Check with `dig MX example.com +short`, then send a test message from another account.",
    effort: "S",
  },
  "ipv6_dns_record": {
    problem: "The site has no IPv6 address",
    why: "Nice to have: some mobile and office networks prefer IPv6. Nearly all of them can still reach you through a translation service, so few visitors will notice.",
    fix: "If you use Cloudflare's proxy, IPv6 is on by default; check the Network settings. On your own server, ask your host for an IPv6 address, listen on it (`listen [::]:443 ssl;` in nginx), open the firewall for it, then add an AAAA record. Test with `curl -6 -I https://example.com` before announcing it.",
    effort: "S",
  },
  "load_balancer_detected": {
    problem: "Nothing showed whether several servers share the traffic",
    why: "With one server, any restart or fault takes the whole site down. Most load balancers do not announce themselves, so this scan cannot tell.",
    fix: "Ask whoever runs your hosting whether more than one copy of the app is running. Vercel, Cloud Run and similar platforms handle this for you. On your own servers, run at least two copies behind a load balancer with a health check, and test by stopping one while you browse the site.",
    effort: "L",
  },
  "backup_domain_configured": {
    problem: "The address with or without \"www\" does not work",
    why: "People type both. Those who use the version that is not set up see an error and may think you have closed.",
    fix: "Add the missing DNS record, a CNAME for `www` or an A or ALIAS record for the bare domain, and add both names in your host's domain settings so the certificate covers them. Pick one as the main address and redirect the other to it with a 301 or 308. Open both, with https, to check.",
    effort: "S",
  },
  "dns_ttl_healthy": {
    problem: "A change to your website's address could take over a day to spread",
    why: "If you had to move to another server in an emergency, some visitors would keep being sent to the old one until their network's saved copy ran out.",
    fix: "In your DNS settings, lower the TTL on the A, AAAA and CNAME records to 3600 seconds, or 300 a day or two before a planned move. The old value still applies until it runs out, so change it early. Check the published value by asking your own name server: `dig example.com @ns1.your-dns-host.com`.",
    effort: "S",
  },
  // ── Cannot be seen from outside: confirm with whoever runs the hosting ───
  "multi_region_signals": {
    problem: "It is not known whether the site runs in more than one region",
    why: "If everything is in one place and that place fails, you are offline until it returns. Many businesses accept that risk; it is worth choosing on purpose.",
    fix: "Write down how long you could afford to be offline. If it is hours, tested backups in a second region are enough. If it is minutes, run a standby copy of the app and database elsewhere, for example with Fly.io regions or a cross-region replica in Amazon RDS, and practise switching over.",
    effort: "L",
  },
  "auto_scaling_configured": {
    problem: "It is not known whether the site can grow with demand",
    why: "A newsletter, a press mention or a sale can bring far more visitors than usual, and a fixed server may slow down or stop at the worst time.",
    fix: "Check your host's scaling settings. Vercel and Cloud Run scale by themselves; set a maximum so costs stay under control. On Kubernetes use a HorizontalPodAutoscaler, for example 2 to 10 copies at 70% CPU. Check that the database can take the extra connections. Try a load test with k6 against a test copy.",
    effort: "M",
  },
  "circuit_breaker_pattern": {
    problem: "It is not known what happens when a service you rely on fails",
    why: "If a payment or email service goes down, your whole site can hang while waiting for it, even the parts that do not need it.",
    fix: "List the outside services you call and decide what customers should see when each is down. Add time limits first, then a breaker that stops calling for a while after repeated failures: `opossum` in Node, Resilience4j in Java or Polly in .NET. Test by blocking one service on a test copy and using the site.",
    effort: "M",
  },
  "graceful_shutdown_configured": {
    problem: "It is not known whether updates cut off people mid-request",
    why: "If the server stops the moment you release a new version, someone who is paying or saving at that time may see an error or lose their work.",
    fix: "On `SIGTERM`, stop taking new requests, finish the current ones, then close the database: `process.on(\"SIGTERM\", () => server.close(() => pool.end()))` in Node. In Docker, start the app with `CMD [\"node\", \"server.js\"]` so it receives the signal. Test by releasing while a slow request is running. Serverless hosts handle this for you.",
    effort: "S",
  },
  "environment_separation": {
    problem: "It is not known whether testing is kept apart from the live site",
    why: "When tests use the live database, a mistake can delete real customer records or send emails to real people.",
    fix: "Use a separate database, separate keys and test payment details for anything that is not live. On Vercel, give Production and Preview different environment variables; in Supabase, use another project or branches. Then check that `DATABASE_URL` in your test copy and on each developer's computer does not point at the live one.",
    effort: "M",
  },
  "blue_green_canary_deploy": {
    problem: "It is not known how quickly a bad release can be undone",
    why: "Every team ships a mistake at some point. What matters to customers is whether it lasts two minutes or two hours.",
    fix: "Keep the previous version ready to switch back to. Vercel has Instant Rollback and Rolling Releases, Kubernetes has `kubectl rollout undo`, and with Docker you can start the last image tag again. Keep database changes compatible with the older version. Practise a rollback once and write down the steps.",
    effort: "M",
  },
  "feature_flags_system": {
    problem: "It is not known whether features can be switched off without a release",
    why: "Nice to have: a switch lets you turn off something faulty in seconds, or try a change with a few customers first.",
    fix: "Start small, with a `feature_flags` table read on the server and saved for a minute, or use a service such as PostHog, LaunchDarkly or Vercel Flags. Put a switch on risky changes, make \"off\" the safe default, and delete each switch once the feature has settled.",
    effort: "M",
  },
  "secrets_manager_used": {
    problem: "It is not known how passwords and keys are stored",
    why: "Keys kept in files, chat messages or spreadsheets are easily copied, and it is hard to know who has them when someone leaves.",
    fix: "Your host's encrypted environment settings are fine for a small team; mark them as sensitive on Vercel. Larger teams can use AWS Secrets Manager, Google Secret Manager, Doppler or 1Password. Make sure no `.env` file is in Git with `git log --all --full-history -- .env`, and replace any key you find there.",
    effort: "M",
  },
  "database_read_replicas": {
    problem: "It is not known whether the database has a second copy for reading",
    why: "Nice to have: large reports can slow the database for everyone else. A second copy takes that load. Most small products do not need one.",
    fix: "First find the slow queries with `pg_stat_statements` and add the missing indexes, which is cheaper and usually enough. If reads are still the limit, add a replica in Supabase, Amazon RDS or Neon and send reports to it. Replicas run slightly behind, so read from the main database straight after a save.",
    effort: "L",
  },
  "object_storage_signals": {
    problem: "It is not known where uploaded files are kept",
    why: "Files saved on the server's own disk can disappear when the app is redeployed or moved, taking customers' photos and documents with them.",
    fix: "Upload a file, redeploy, and check it is still there. If not, move uploads to Amazon S3, Cloudflare R2, Supabase Storage or Vercel Blob. Keep private files in a private bucket and give people short-lived signed links. Turn on versioning so a deleted file can be brought back.",
    effort: "M",
  },
  // ── Read from the repository ─────────────────────────────────────────────
  "has_manifest": {
    problem: "No list of the project's code libraries was found",
    why: "Without one, another developer cannot reliably set up or run the project, and nobody can check its libraries for known security problems.",
    fix: "Add the file your language uses and commit it with its lock file: `package.json` with `package-lock.json` for Node, `pyproject.toml` with `uv.lock` for Python, `go.mod` with `go.sum` for Go. Then clone the project into an empty folder and follow the install steps to prove it works. A site made only of HTML files does not need one.",
    effort: "S",
  },
  "dockerfile_present": {
    problem: "No container setup file was found",
    why: "Nice to have if you use a host like Vercel or Netlify. If you run your own servers, it makes sure the app behaves the same on every machine.",
    fix: "If you need one, add a `Dockerfile` with a fixed base image such as `node:24-slim`, install with `npm ci`, copy only the build output into a final stage and end with `USER node`. Add a `.dockerignore` listing `.env`, `.git` and `node_modules`. Test with `docker build -t app . && docker run -p 3000:3000 app`.",
    effort: "M",
  },
  "has_orm_config": {
    problem: "No database library setup was found in the code",
    why: "This is information, not a fault. The project may have no database, or may use one directly, which is also fine.",
    fix: "If the app does use a database, make sure every query passes values as parameters, such as `query(\"SELECT * FROM users WHERE id = $1\", [id])`, and never joins them into the text. A tool such as Prisma, Drizzle or SQLAlchemy does this for you. If there is no database, no change is needed.",
    effort: "S",
  },
  "has_migrations": {
    problem: "No history of database changes was found in the code",
    why: "If the database is changed by hand, nobody can rebuild it exactly after a failure, and the test and live versions drift apart until something breaks.",
    fix: "Record each change as a file in the repository: `npx prisma migrate dev --name add_orders`, `npx drizzle-kit generate`, or `supabase migration new add_orders`. For an existing database, start with a baseline of today's structure. Apply them during release with `npx prisma migrate deploy` or your tool's equivalent. If the project has no database, ignore this.",
    effort: "M",
  },
  "has_devcontainer": {
    problem: "No ready-made development setup was found",
    why: "Nice to have: a new developer can start work in minutes instead of spending a day installing tools. A clear README does much of the same job.",
    fix: "Add `.devcontainer/devcontainer.json` with a base image such as `mcr.microsoft.com/devcontainers/typescript-node`, your `forwardPorts` and a `postCreateCommand` of `npm ci`. It then works in VS Code and GitHub Codespaces. Open the project in a new Codespace to check that it starts.",
    effort: "S",
  },
  "has_infra_code": {
    problem: "The server setup is not recorded in the code",
    why: "Nice to have: if servers were set up by clicking through screens, only the person who did it knows how to rebuild them. On a fully managed host this matters much less.",
    fix: "Start by writing down what exists: servers, databases, domains and who has access. Then describe the parts that would hurt most to lose in Terraform, OpenTofu or Pulumi, bringing in what is already running with `terraform import`. Keep secrets out of those files. A plan showing no changes means the code matches reality.",
    effort: "L",
  },
  "infra_depth_restore_drill": {
    problem: "No sign was found that backups have been tested",
    why: "A backup that has never been restored is only a hope. Many businesses find out that theirs does not work on the day they need it.",
    fix: "Restore the latest backup into an empty database, with `pg_restore --clean --if-exists -d restore_test latest.dump` or your host's restore button, then check row counts and the newest record. Note how long it took. Run it monthly from a scheduled job that alerts someone if it fails, and delete the copy afterwards.",
    effort: "M",
  },
  "infra_depth_database_tls": {
    problem: "The connection to the database may not be properly protected",
    why: "If the database is reached over the internet or a shared network, someone in between could read or change customer records.",
    fix: "Use `sslmode=verify-full` in the Postgres address together with your provider's certificate, `sslrootcert=/path/ca.pem`, or in node-postgres `ssl: { ca: fs.readFileSync(\"ca.pem\", \"utf8\") }`. Remove `rejectUnauthorized: false` and `sslmode=disable`. If the database is on the same machine or private container network, the risk is much lower; note that decision.",
    effort: "S",
  },
  "infra_depth_resource_limits": {
    problem: "No limits on memory and processor use were found",
    why: "One faulty part of the app could use up the whole server and take everything else on it down, including the database.",
    fix: "In Kubernetes add `resources` with `requests` and `limits`, for example `memory: 512Mi`. In Docker Compose set `mem_limit: 512m` and `cpus: \"1.0\"` for each service. Start at about twice the normal use shown by `docker stats`, and set an alert for restarts caused by running out of memory.",
    effort: "S",
  },
  "infra_depth_readiness_liveness": {
    problem: "The app may not tell the server when it is ready for visitors",
    why: "Nice to have on a single server: without two separate checks, visitors can be sent to a copy that is still starting, or a healthy copy can be restarted for no reason.",
    fix: "In Kubernetes, point `livenessProbe` at a page that only shows the process is running, such as `/livez`, and `readinessProbe` at one that also checks the database, such as `/readyz`. Never check the database in the liveness one, or a database fault restarts every copy. In Docker Compose use `healthcheck` with `start_period`.",
    effort: "S",
  },
  "infra_depth_iac_plan_gate": {
    problem: "Server changes do not appear to be reviewed before they happen",
    why: "One wrong line can delete a database. Seeing the list of changes first gives someone a chance to stop it.",
    fix: "In CI, run `terraform plan -out=tfplan` on each pull request and post the result as a comment, then run `terraform apply tfplan` only after merging and with approval through a protected GitHub environment. Add `lifecycle { prevent_destroy = true }` to databases and storage. Test with a harmless change such as a tag.",
    effort: "M",
  },
  "infra_depth_remote_state_protection": {
    problem: "The record of your server setup may not be stored safely",
    why: "Terraform's state file can contain passwords and is needed to make changes. On one laptop it can be lost, and two people can overwrite each other's work.",
    fix: "Keep state in a shared, private, versioned place. For Amazon S3 use `backend \"s3\" { bucket = \"...\" key = \"...\" region = \"...\" encrypt = true use_lockfile = true }` with Terraform 1.10 or later. Google Cloud Storage, Azure and HCP Terraform lock and encrypt already. Run `terraform init -migrate-state`, and remove any `terraform.tfstate` from Git.",
    effort: "M",
  },
  "infra_depth_dead_letter_queue": {
    problem: "Background jobs that keep failing may disappear unnoticed",
    why: "A failed job might be an order that was never sent or an invoice that never went out. If it vanishes, the customer finds out before you do.",
    fix: "Keep failed jobs: set `removeOnFail: false` (or keep the last 1,000) in BullMQ, a `RedrivePolicy` with `maxReceiveCount` of 5 in Amazon SQS, or leave Sidekiq's dead set on. Send an alert when anything lands there, and add a way to run it again. Test by queuing a job that always throws an error.",
    effort: "M",
  },
  "infra_depth_secret_versions": {
    problem: "The live setup does not pin which version of a secret it uses",
    why: "When a password is changed, some parts of the app may use the new one and others the old, which can lock the site out. Fixed versions make changing back quick.",
    fix: "Store secrets somewhere that keeps versions and name the one you want: `my-secret:3` in Google Cloud Run, or a version ID with AWS Secrets Manager. In Kubernetes, give each version its own name. To change a key, add the new one, release, check it works, then disable the old. If your host manages this for you, record how to replace a key.",
    effort: "M",
  },
  // ── Desktop apps ─────────────────────────────────────────────────────────
  "electron_code_signing": {
    problem: "No code signing setup was found for the desktop app",
    why: "Without a signature, Windows and macOS warn people that the app may be unsafe, and many will stop there. Signing may be set up in your build service, where this scan cannot see it.",
    fix: "For macOS, use a Developer ID Application certificate, set `hardenedRuntime: true` and `notarize: true` in electron-builder, and keep the Apple credentials as CI secrets. For Windows, use Azure Artifact Signing (formerly Trusted Signing) or a certificate from a recognised authority. Check with `spctl -a -vv YourApp.app`, and `Get-AuthenticodeSignature` in PowerShell.",
    effort: "M",
  },
  "electron_auto_update": {
    problem: "The desktop app has no visible way to update itself",
    why: "People rarely download new versions by hand. Security fixes would not reach most of them, and you would be supporting many old versions.",
    fix: "Add `electron-updater`, set `publish` in your electron-builder config to GitHub Releases or a storage bucket, and call `autoUpdater.checkForUpdatesAndNotify()` once the app is ready. For Tauri, use its updater plugin with a signing key. macOS needs a signed app. Install an older version and confirm it moves to the new one. App stores handle updates for you.",
    effort: "M",
  },
  // ── App builders and deploys ─────────────────────────────────────────────
  "replit_production_deployment": {
    problem: "This address is a Replit workspace, not a published app",
    why: "A workspace is for building. It can go to sleep or change while someone is editing, so customers may find it broken or missing.",
    fix: "In Replit, press Publish and choose Autoscale or Reserved VM. Check the app's secrets are present in the published version, and give it its own production database. Then add your domain and use the published address everywhere, including sign-in callbacks and payment webhooks. Scan the new address to confirm.",
    effort: "S",
  },
  "v0_preview_host_production": {
    problem: "This address is a v0 preview, not a published site",
    why: "Preview addresses are for looking at work in progress. They can change or stop working, and customers may not trust them.",
    fix: "In v0, press Publish to put the project on Vercel, then add your own domain in the Vercel project's domain settings. Copy the environment variables to Production as well as Preview. Share only the new address, and scan it again.",
    effort: "S",
  },
  "lovable_preview_host_production": {
    problem: "The site uses a Lovable address, not your own domain",
    why: "Customers may see it as unfinished. If it is a preview address, they could also see changes while you are still working on them.",
    fix: "In Lovable, press Publish, then add your own domain in the project's domain settings; this needs a paid plan. Update the Site URL and redirect addresses in Supabase under Authentication, or sign-in links will still point to the old address. Set the new domain as the main one, then scan it.",
    effort: "S",
  },
  "build_time": {
    problem: "New versions take longer than a minute to build",
    why: "Nice to have: shorter builds mean fixes reach customers sooner. A few minutes is normal for a larger project and does not affect visitors.",
    fix: "Open a recent build log in Vercel and find the slowest step. Check that the build cache is being restored, move type checks and tests into CI so they do not run twice, remove unused packages, and make rarely visited pages on demand by returning fewer paths from `generateStaticParams`. Compare the average over the next ten builds.",
    effort: "M",
  },
  "deployment_success_rate": {
    problem: "More than one in ten recent releases failed",
    why: "A failed release does not usually take the site down, but it delays fixes and makes the team nervous about shipping, often when something urgent is waiting.",
    fix: "Open the failed deployments in Vercel and group them by error; most come from type errors, missing environment variables or a lock file that does not match. Run `npm ci && npm run build` in CI on every pull request and require it to pass before merging. Check that Preview has the same variables as Production.",
    effort: "M",
  },
};
