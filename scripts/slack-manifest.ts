// Prints a Foundry Slack app manifest for a host (§426), ready to paste into
// https://api.slack.com/apps → your app → App Manifest (JSON tab).
//
//   npx tsx scripts/slack-manifest.ts                       # the shared app, production
//   npx tsx scripts/slack-manifest.ts --app gitwork         # Gitwork's own app
//   npx tsx scripts/slack-manifest.ts --base https://staging.example.com
//   npx tsx scripts/slack-manifest.ts --write               # rewrite both files in docs/
//
// docs/slack-app-manifest.multi.json (shared) and docs/slack-app-manifest.json (Gitwork) are
// this script's output for production; src/lib/__tests__/slack-manifest.test.ts fails if they drift.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SLACK_MANIFEST_DEFAULT_BASE, slackManifestJson, type SlackManifestApp } from "../src/lib/slack-manifest";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const base = arg("base") ?? SLACK_MANIFEST_DEFAULT_BASE;

if (process.argv.includes("--write")) {
  const root = join(__dirname, "..");
  writeFileSync(join(root, "docs/slack-app-manifest.multi.json"), slackManifestJson("shared"));
  writeFileSync(join(root, "docs/slack-app-manifest.json"), slackManifestJson("gitwork"));
  console.log("Wrote docs/slack-app-manifest.multi.json and docs/slack-app-manifest.json");
} else {
  const app = (arg("app") ?? "shared") as SlackManifestApp;
  if (app !== "shared" && app !== "gitwork") {
    console.error('--app must be "shared" or "gitwork"');
    process.exit(1);
  }
  process.stdout.write(slackManifestJson(app, base));
}
