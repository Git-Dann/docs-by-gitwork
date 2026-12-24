# Pulse CI/CD gate — exit on the release decision

`pulse-gate.mjs` runs a Pulse scan via the authenticated agent endpoint and **exits
non-zero** when a build shouldn't ship. This is the literal "prompt → production" gate: every
deploy gets validated.

It exits on the **release decision**, not on a score. The decision comes from the same
deterministic policy engine the report renders (`src/server/pulse-checks/release-decision.ts`),
so the pipeline and the human looking at the scan are reading one answer. No AI output reaches
it — a release decision made from generated prose is a guess with a confident voice.

## The four decisions

| Decision | Means | Default exit |
|---|---|---|
| `READY` | Nothing blocking, coverage above the policy floor. | 0 |
| `CONDITIONAL` | Ships with reservations — debt to schedule, not a blocker. | 0 (`--strict` → 4) |
| `BLOCKED` | A confirmed, non-negotiable control is failing. | **1** |
| `INCONCLUSIVE` | Pulse did not see enough of the product to judge it. | **3** |

⚠️ **`INCONCLUSIVE` is not a pass, and this is the state worth understanding.** A scan that
verified 42% of what a policy expects and found nothing wrong has *found nothing*. Absence of
evidence is the most common way an assurance tool overstates itself, so the gate fails on it by
default. `--allow-inconclusive` exists for teams that consciously accept shipping unverified —
it does not make the scan better, it makes the risk explicit.

The precedence is `BLOCKED > INCONCLUSIVE > CONDITIONAL > READY`. A confirmed blocker outranks
thin coverage because it is knowledge, not the absence of it: if Pulse proved an exposed `.env`,
it does not matter that it also failed to reach PageSpeed — the answer is already no.

## Policies

`--policy <id>` picks the bar. Each is versioned, and the verdict records which one judged it.

| id | For | Coverage floor | Health floor | Required collectors |
|---|---|---|---|---|
| `launch-ready` (default) | Putting something in front of real users | 70% | 60 | url-checks |
| `saas-production` | Multi-tenant software — adds auth/roles/AI-safety to the blocking set | 80% | 70 | url-checks |
| `handover` | Giving a build to the client who will own it | 85% | 65 | url-checks, github-checks, code-agent |

`handover` requires source access on purpose: handing over a product whose repository was never
read is the one thing that policy exists to prevent.

## Judging the change, not the history (§476)

The decision above is about the product as it stands. A team that adopts Pulse on an existing
product is usually `BLOCKED` on day one, and a gate that fails every pull request for a problem
nobody touched gets switched off within a week.

`--new-only` asks the other question: **did this change make something worse than the last scan in
Foundry?** It fails (exit 5) only for problems that passed last time and fail now, or that only
warned and now fail. It never fails for polish ("Nice to have"), for a check that could not run last
time, or for a risk the team has accepted in Pulse.

- `--compare <url or owner/repo>` picks what to measure against. For a preview deploy that is the
  live site: `--url $PREVIEW --compare https://example.com --new-only`. Left out, it is the thing
  being scanned.
- It compares with the newest finished scan of that project in your Foundry, so scan it there once
  first. With nothing to compare with it exits 2 and says so: no comparison is not a pass.
- The product's own decision is always printed beside the answer, and `INCONCLUSIVE` still fails,
  because a scan that saw too little can't say nothing got worse. The one exception is a question
  that had no answer last time either: that says nothing about this change.
- `--compare` without `--new-only` prints what changed and still exits on the decision.

A comparing scan opens the page in a browser, as a scan in the app does, so it takes a minute or two.

## Local / manual

```bash
export PULSE_API_URL="https://foundry.gitwork.co.uk"
export PULSE_API_KEY="<workspace API key>"
node scripts/pulse-gate.mjs --url https://staging.example.com --policy saas-production
```

The script is `public/pulse-gate.mjs` (`scripts/pulse-gate.mjs` runs the same file), so any other
repository can fetch it from Foundry: `curl -fsSL "$PULSE_API_URL/pulse-gate.mjs"`. It has no
dependencies.

Flags: `--url` and/or `--repo <owner/repo>` (one is required; with both, one verdict covers the site
and its code) · `--compare [target]` · `--new-only` · `--policy <id>` · `--strict` (also fail on
CONDITIONAL) · `--allow-inconclusive` · `--min-score <0-100>` (extra floor on top of the decision) ·
`--no-fail-on-confirmed` (defer entirely to the decision, rather than failing on any confirmed
issue) · `--markets EU,US-CA` · `--json`.

⚠️ `--repo` reads the code on the **default branch**, not the pull request's branch.

Apart from `--new-only`, which asks a different question, every flag can only make the gate
**stricter**. None of them turns a `BLOCKED` or an `INCONCLUSIVE` into a pass.

Exit codes: `0` pass · `1` BLOCKED · `2` the gate could not run (bad config, unreachable API, nothing
to compare with) · `3` INCONCLUSIVE · `4` an extra floor not met · `5` the change made something
worse. Any non-zero fails the build; they are distinct so a pipeline can branch.

In GitHub Actions it also writes a run summary (what is new, what got fixed) and marks the files a
finding points at.

## GitHub Actions

**Open the project in Pulse → Projects and copy the file from "Check every deploy".** It is filled in
for that project (`src/lib/pulse-gate-workflow.ts`). Save it as `.github/workflows/pulse.yml` and add
the secret `PULSE_API_KEY`. The one for "when a deploy finishes, fail when the change made something
worse" is:

```yaml
name: Pulse
on:
  deployment_status:
permissions:
  contents: read
jobs:
  pulse:
    if: github.event.deployment_status.state == 'success' && github.event.deployment_status.environment_url != ''
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: Check with Pulse
        env:
          PULSE_API_URL: "https://foundry.gitwork.co.uk"
          PULSE_API_KEY: ${{ secrets.PULSE_API_KEY }}
          PROJECT: "https://example.com"
          DEPLOY_URL: ${{ github.event.deployment_status.environment_url }}
        run: |
          curl -fsSL "$PULSE_API_URL/pulse-gate.mjs" -o "$RUNNER_TEMP/pulse-gate.mjs"
          node "$RUNNER_TEMP/pulse-gate.mjs" --url "$DEPLOY_URL" --compare "$PROJECT" --new-only
```

The endpoint is auth-gated (Pulse stays internal): the API key grants the same access as the
in-app Pulse scanner.

## Other CI

It's just a Node script hitting one HTTPS endpoint — works anywhere (GitLab CI, CircleCI, a
post-deploy hook). Set the two env vars and run it with the deployed URL.

## Reading the decision yourself

`POST /api/agents/pulse-scan` returns `verdict.gate`, which carries the decision, the policy that
made it (`id@version`), the metrics it used, and three reason arrays — `blocking`, `conditional`
and `unverified`. Every reason has a stable `code` so it can be matched without parsing prose,
and `checkKeys` so it is traceable back to the controls it rests on.

Send `compareTo` to also get `verdict.comparison`: `newIssues`, `newGating` (how many of them are more
than polish), `fixed`, `stillOpen`, `notCheckedBefore` and `setAside`. `comparedWith` is null when there
was nothing to compare with, and `reason` says why. A comparing call answers 200 straight away and
sends spaces while it works, so read the body for `verdict` or `error`.

`unverified` is populated whatever the decision, including on a `READY` — a pass that quietly
omits what it could not check is exactly the overstatement this is built to avoid.
