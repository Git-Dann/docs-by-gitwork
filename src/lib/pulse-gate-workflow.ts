/** The GitHub Actions workflow that runs the deploy gate for one project. PURE. docs/pulse-ci.md */

export type GateMoment = "deploy" | "main";
export type GateBar = "new" | "decision";

export interface GateTarget { site: string | null; repo: string | null }

/** What a gate for this project scans, from its key. Null for a store listing or a description. */
export function gateTarget(key: string): GateTarget | null {
  if (key.startsWith("repo:")) return { site: null, repo: key.slice(5) };
  if (!key.startsWith("url:")) return null;
  const site = key.slice(4);
  if (/^(?:apps|itunes)\.apple\.com|^play\.google\.com|^chromewebstore\.google\.com|^chrome\.google\.com\/webstore/.test(site)) return null;
  return { site: `https://${site}`, repo: null };
}

/** A YAML double-quoted string is a JSON string. */
const y = (s: string) => JSON.stringify(s);

export function gateWorkflow(target: GateTarget, foundryUrl: string, moment: GateMoment, bar: GateBar): string {
  const onDeploy = moment === "deploy" && target.site !== null;
  const project = (target.site ?? target.repo)!;
  const flags = target.site ? [`--url "$DEPLOY_URL"`] : [`--repo "$PROJECT"`];
  if (target.site || bar === "new") flags.push(`--compare "$PROJECT"`);
  if (bar === "new") flags.push("--new-only");
  return `name: Pulse
on:
${onDeploy ? "  deployment_status:" : "  push:\n    branches: [main]"}
permissions:
  contents: read
jobs:
  pulse:
${onDeploy ? "    if: github.event.deployment_status.state == 'success' && github.event.deployment_status.environment_url != ''\n" : ""}    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: Check with Pulse
        env:
          PULSE_API_URL: ${y(foundryUrl)}
          PULSE_API_KEY: \${{ secrets.PULSE_API_KEY }}
          PROJECT: ${y(project)}${target.site ? `
          DEPLOY_URL: ${onDeploy ? "${{ github.event.deployment_status.environment_url }}" : y(target.site)}` : ""}
        run: |
          curl -fsSL "$PULSE_API_URL/pulse-gate.mjs" -o "$RUNNER_TEMP/pulse-gate.mjs"
          node "$RUNNER_TEMP/pulse-gate.mjs" ${flags.join(" ")}
`;
}
