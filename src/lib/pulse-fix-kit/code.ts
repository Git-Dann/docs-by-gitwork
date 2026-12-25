/** Fixes for a repository: containers, GitHub Actions, dependency updates and what is kept out of git. */

import { ecosystemOf, type Ecosystem } from "@/server/pulse-checks/ecosystem";
import type { RepoFacts, RepoFile } from "./facts";
import { PLACEHOLDER, type EditPart, type FixDraft, type FixFile, type Generator, type KitContext, type Part } from "./types";

const base = (p: string) => p.split("/").pop() ?? p;
const dir = (p: string) => p.slice(0, p.length - base(p).length);
const list = (items: string[], max = 4) => items.length > max ? `${items.slice(0, max).join(", ")} and ${items.length - max} more` : items.join(", ");

// ── Dockerfile ────────────────────────────────────────────────────────────────

export const isDockerfile = (p: string) => /^Dockerfile(?:\.[\w-]+)?$/i.test(base(p)) && !/\.dockerignore$/i.test(p) && !/(?:^|\/)\.devcontainer\//.test(p);

interface Stage {
  image: string;
  /** Index of its FROM line, and one past its last line. */
  from: number;
  to: number;
}

interface Instruction { line: number; end: number; name: string; args: string }

function instructions(text: string): Instruction[] {
  const src = text.split("\n");
  const out: Instruction[] = [];
  for (let i = 0; i < src.length; i++) {
    const m = /^\s*([A-Za-z]+)\s+(.*)$/.exec(src[i]!);
    if (!m || /^\s*#/.test(src[i]!)) continue;
    let end = i;
    let args = m[2]!;
    while (/\\\s*$/.test(src[end]!) && end + 1 < src.length) { end++; args = `${args.replace(/\\\s*$/, "")} ${src[end]!.trim()}`; }
    // A heredoc's body is not instructions.
    const doc = /<<-?\s*["']?(\w+)["']?/.exec(args);
    if (doc && /^(?:RUN|COPY)$/i.test(m[1]!)) { const stop = src.findIndex((l, n) => n > end && l.trim() === doc[1]); if (stop > 0) end = stop; }
    out.push({ line: i, end, name: m[1]!.toUpperCase(), args: args.trim() });
    i = end;
  }
  return out;
}

/** The last stage, with its base image followed through earlier stages it is built from. */
function lastStage(text: string): Stage | null {
  const froms = instructions(text).filter((i) => i.name === "FROM").map((i) => {
    const parts = i.args.split(/\s+/).filter((p) => !p.startsWith("--"));
    return { line: i.line, image: parts[0]!, as: /^as$/i.test(parts[1] ?? "") ? parts[2]?.toLowerCase() : undefined };
  });
  const last = froms.at(-1);
  if (!last) return null;
  let image = last.image;
  for (let n = 0; n < froms.length; n++) {
    const parent = froms.find((f) => f.as && f.as === image.toLowerCase() && f.line < last.line);
    if (!parent) break;
    image = parent.image;
  }
  return { image, from: last.line, to: text.split("\n").length };
}

const imageName = (image: string) => image.split("@")[0]!.replace(/:[^/]*$/, "").replace(/^(?:docker\.io\/)?(?:library\/)?/, "");

/** Lines that leave the last stage running as an ordinary user, or null when Pulse cannot say how. */
function userLines(text: string): { lines: string[]; user: string; home: string } | null {
  const stage = lastStage(text);
  if (!stage) return null;
  const name = imageName(stage.image);
  const home = instructions(text).filter((i) => i.name === "WORKDIR" && i.line > stage.from).at(-1)?.args.replace(/\/$/, "") || "/app";
  if (!/^\/[\w./-]+$/.test(home)) return null;
  // Web servers start as root to open port 80 and then drop to their own user.
  if (/^(?:nginx|httpd|caddy|traefik|haproxy|scratch)$/.test(name) || /nginx/.test(name)) return null;
  if (name.startsWith("gcr.io/distroless/")) return { lines: ["USER nonroot"], user: "nonroot", home };
  if (name === "node") return { lines: ["USER node"], user: "node", home };
  if (name === "oven/bun") return { lines: ["USER bun"], user: "bun", home };
  const alpine = /alpine/.test(stage.image);
  const debian = /^(?:python|ruby|golang|rust|php|openjdk|eclipse-temurin|debian|ubuntu|elixir|denoland\/deno)$/.test(name);
  if (alpine) return { lines: ["RUN addgroup -S app && adduser -S -G app app", "USER app"], user: "app", home };
  if (debian) return { lines: ["RUN groupadd --system app && useradd --system --gid app --create-home app", "USER app"], user: "app", home };
  return null;
}

const isRoot = (text: string) => {
  const stage = lastStage(text);
  if (!stage) return false;
  const users = instructions(text).filter((i) => i.name === "USER" && i.line > stage.from);
  if (users.length === 0) return true;
  return /^(?:root|0)(?::|$)/.test(users.at(-1)!.args);
};

/** Puts lines just before the last stage's start command, or at the end when it has none. */
function beforeStart(text: string, add: string[]): string {
  const src = text.replace(/\n*$/, "").split("\n");
  const stage = lastStage(text)!;
  const start = instructions(text).find((i) => i.line > stage.from && (i.name === "CMD" || i.name === "ENTRYPOINT"));
  const at = start ? start.line : src.length;
  return `${[...src.slice(0, at), ...add, ...src.slice(at)].join("\n")}\n`;
}

function dockerUser(ctx: KitContext): FixDraft | null {
  const files = dockerfilesOf(ctx).filter((f) => isRoot(f.text));
  const plans = files.map((f) => ({ f, plan: userLines(f.text) })).filter((x): x is { f: RepoFile; plan: NonNullable<ReturnType<typeof userLines>> } => x.plan !== null).slice(0, 4);
  if (plans.length === 0) return null;
  return {
    title: "Run the container as an ordinary user",
    why: `${list(plans.map((x) => x.f.path))} ${plans.length === 1 ? "starts" : "start"} the app as root. Someone who breaks into the app then has every right inside the container.`,
    appliesTo: ctx.open(["docker_nonroot_user", "pulse_container_nonroot"]),
    parts: plans.map(({ f, plan }): EditPart => ({
      kind: "edit", path: f.path, language: "dockerfile",
      apply: (text) => {
        const lines = text.split("\n");
        const stage = lastStage(text)!;
        const root = instructions(text).filter((i) => i.name === "USER" && i.line > stage.from && /^(?:root|0)(?::|$)/.test(i.args)).at(-1);
        // A `USER root` last is replaced, so the build steps before it keep the rights they had.
        if (root && !instructions(text).some((i) => i.line > root.line && i.name === "RUN")) {
          lines.splice(root.line, 1, ...plan.lines);
          return lines.join("\n");
        }
        return beforeStart(text, plan.lines);
      },
    })),
    confidence: "check first",
    mustCheck: [
      `If the app writes files while it runs, such as uploads or a cache, give that folder to the user first: RUN chown -R ${plans[0]!.plan.user}:${plans[0]!.plan.user} ${plans[0]!.plan.home}/uploads, before the USER line.`,
      "An ordinary user cannot open a port below 1024 on some hosts. If the app listens on 80, move it to 8080.",
      "Files already in a mounted volume may belong to root. Change their owner before you deploy.",
    ],
    verify: [`docker build -t check ${dir(plans[0]!.f.path) || "."}${base(plans[0]!.f.path) === "Dockerfile" ? "" : ` -f ${plans[0]!.f.path}`} && docker run --rm --entrypoint id check   # should not say uid=0`],
    caution: "If the app writes to a folder its new user does not own, it will fail to start.",
  };
}

function healthLine(ctx: KitContext, text: string): { line: string; sure: boolean } | null {
  const stage = lastStage(text);
  if (!stage || /distroless|scratch/.test(stage.image)) return null;
  const ins = instructions(text).filter((i) => i.line > stage.from);
  const env = ins.filter((i) => i.name === "ENV").map((i) => /\bPORT[= ]"?(\d{2,5})/.exec(i.args)?.[1]).filter(Boolean).at(-1);
  const port = env ?? /^(\d{2,5})/.exec(ins.filter((i) => i.name === "EXPOSE").at(-1)?.args ?? "")?.[1] ?? (/^(?:nginx|httpd|caddy)$/.test(imageName(stage.image)) ? "80" : null);
  const path = ctx.facts?.repo?.healthPath ?? "/";
  const url = `http://127.0.0.1:${port ?? PLACEHOLDER}${path}`;
  const name = imageName(stage.image);
  const probe = name === "node" ? `node -e "fetch('${url}').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`
    : name === "oven/bun" ? `bun -e "fetch('${url}').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`
    : name === "python" ? `python -c "import urllib.request; urllib.request.urlopen('${url}', timeout=4)"`
    : /alpine/.test(stage.image) ? `wget -q -O /dev/null ${url}`
    : `curl -fsS -o /dev/null ${url}`;
  return { line: `HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ${probe} || exit 1`, sure: Boolean(port) };
}

const dockerfilesOf = (ctx: KitContext) => (ctx.facts?.repo?.files ?? []).filter((f) => isDockerfile(f.path) && lastStage(f.text));

function dockerHealth(ctx: KitContext): FixDraft | null {
  const all = dockerfilesOf(ctx)
    .filter((f) => { const s = lastStage(f.text)!; return !instructions(f.text).some((i) => i.line > s.from && i.name === "HEALTHCHECK"); })
    .map((f) => ({ f, plan: healthLine(ctx, f.text) })).filter((x): x is { f: RepoFile; plan: { line: string; sure: boolean } } => x.plan !== null);
  // Beside an image that names its port, one that names none is most likely a worker with no address to ask.
  const named = all.filter((x) => x.plan.sure);
  const plans = (named.length > 0 ? named : all).slice(0, 4);
  if (plans.length === 0) return null;
  const health = ctx.facts?.repo?.healthPath;
  const curl = plans.some((x) => x.plan.line.includes("CMD curl"));
  const unsure = plans.filter((x) => !x.plan.sure);
  return {
    title: "Health check for the container",
    why: "Without one, a container counts as healthy as soon as its process starts, even if the app inside cannot answer.",
    appliesTo: ctx.open(["docker_healthcheck"]),
    parts: plans.map(({ f, plan }): EditPart => ({ kind: "edit", path: f.path, language: "dockerfile", apply: (text) => beforeStart(text, [plan.line]) })),
    confidence: "check first",
    mustCheck: [
      health ? `It asks ${health}, which Pulse found in your code. Make sure it answers without signing in.` : "It asks for the home page. An address that also checks the database, such as /api/health, tells you more.",
      ...(unsure.length > 0 ? [`Pulse could not see which port ${list(unsure.map((x) => x.f.path))} listens on. Swap ${PLACEHOLDER} for it.`] : ["Make sure the port is the one the app listens on inside the container."]),
      ...(curl ? ["It uses curl, which slim images leave out. Install it, or use a tool the image has."] : []),
      "Leave this out of an image that does not serve web requests, such as a background worker.",
      "Kubernetes ignores HEALTHCHECK. There, set a readinessProbe with the same address instead.",
    ],
    verify: ["docker ps   # the STATUS column should say (healthy) after about 30 seconds"],
  };
}

const IGNORE = [".git", ".github", ".env", ".env.*", "!.env.example", "*.log", "*.pem", "*.key", ".DS_Store"];
const BUILT: Record<string, string[]> = {
  npm: ["node_modules", ".next", "dist", "coverage"],
  pip: ["__pycache__", "*.pyc", ".venv", "venv", ".pytest_cache"],
  bundler: ["vendor/bundle", "log", "tmp"],
  composer: ["vendor"],
  cargo: ["target"],
  gomod: [],
  gradle: [".gradle", "build"],
  maven: ["target"],
  nuget: ["bin", "obj"],
  pub: [".dart_tool", "build"],
  swift: [".build"],
};

function dockerignore(ctx: KitContext): FixDraft | null {
  const repo = ctx.facts?.repo;
  if (!repo || repo.otherFiles.some((p) => base(p) === ".dockerignore")) return null;
  const own = [".git", ".env", ".env.*"];
  const existing = repo.files.find((f) => f.path === ".dockerignore") ?? repo.files.find((f) => base(f.path) === ".dockerignore");
  const why = "COPY . . puts everything in the folder into the image, including your git history and any .env file, and anyone with the image can read them.";
  const verify = ["docker build -t check . && docker run --rm --entrypoint ls check -a   # should not list .git or .env"];
  if (existing) {
    const has = new Set(existing.text.split("\n").map((l) => l.trim().replace(/^\/|\/$/g, "")));
    const add = own.filter((l) => !has.has(l));
    if (add.length === 0) return null;
    return {
      title: "Keep secrets and git history out of the image",
      why, verify,
      appliesTo: ctx.open(["docker_dockerignore"]),
      parts: [{ kind: "edit", path: existing.path, language: "text", apply: (t) => `${t.replace(/\n*$/, "\n")}${add.join("\n")}\n` }],
      confidence: "check first",
      mustCheck: ["If your build reads a value from a .env file, pass it as a build argument or a build secret instead."],
    };
  }
  const built = [...new Set(repo.ecosystems.flatMap((e) => BUILT[e.ecosystem] ?? []))];
  // A folder that is committed is there on purpose, so the image may need it.
  const kept = built.filter((b) => !repo.otherFiles.concat(repo.files.map((f) => f.path)).some((p) => p.startsWith(`${b}/`)));
  return {
    title: "Keep secrets and git history out of the image",
    why, verify,
    appliesTo: ctx.open(["docker_dockerignore"]),
    parts: [{ kind: "file", file: { path: ".dockerignore", language: "text", mode: "create", content: `${[...IGNORE, ...kept].join("\n")}\n` } }],
    confidence: "check first",
    mustCheck: [
      "Put it beside the Dockerfile's build folder, which is usually the root of the repository.",
      `Take out any line for something the Dockerfile copies in from outside, such as a dist folder you build first.`,
      "If your build reads a value from a .env file, pass it as a build argument or a build secret instead.",
    ],
  };
}

// ── GitHub Actions ────────────────────────────────────────────────────────────

export const isWorkflow = (p: string) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(p);
const workflows = (ctx: KitContext) => (ctx.facts?.repo?.files ?? []).filter((f) => isWorkflow(f.path));

/** Rights a job plainly needs beyond reading the code, by what its steps do. */
const NEEDS: [scope: string, because: RegExp, what: string][] = [
  ["contents: write", /\bgit\s+push\b|gh\s+release\s+(?:create|upload|edit)|action-gh-release|create-pull-request@|release-please|changesets\/action|semantic-release|gh-pages@|git-auto-commit|create-release@|goreleaser/i, "writes to the repository"],
  ["pull-requests: write", /create-pull-request@|release-please|changesets\/action|gh\s+pr\s+(?:create|comment|edit|merge|review)|sticky-pull-request-comment|actions\/labeler@|create-or-update-comment|semantic-release|actions\/stale@/i, "changes pull requests"],
  ["issues: write", /actions\/stale@|gh\s+issue\s+(?:create|comment|edit|close)|semantic-release|create-or-update-comment|lock-threads/i, "changes issues"],
  ["packages: write", /ghcr\.io|npm\.pkg\.github\.com/i, "publishes to GitHub Packages"],
  ["security-events: write", /codeql-action|upload-sarif/i, "sends results to code scanning"],
  ["pages: write", /actions\/deploy-pages@/i, "publishes to GitHub Pages"],
  ["id-token: write", /actions\/deploy-pages@|role-to-assume|workload_identity_provider|--provenance|azure\/login@|attest-build-provenance|cosign\s+sign/i, "proves who it is to another service"],
  ["attestations: write", /attest-build-provenance|actions\/attest@/i, "signs what it builds"],
];

const uncommented = (text: string) => text.replace(/(^|\s)#.*$/gm, "$1");

function permissionsFix(ctx: KitContext): FixDraft | null {
  const targets = workflows(ctx).filter((f) => {
    const t = uncommented(f.text);
    if (/^\s*permissions:/m.test(t)) return false;
    // One that other workflows call takes its rights from them.
    const on = /^["']?on["']?:([\s\S]*?)(?=^\S)/m.exec(t)?.[1] ?? "";
    return !(/workflow_call/.test(on) && !/push|pull_request|schedule|workflow_dispatch|release/.test(on)) && /^jobs:/m.test(t);
  }).slice(0, 10);
  if (targets.length === 0) return null;
  const script = targets.filter((f) => /actions\/github-script@|GITHUB_TOKEN|github\.token/i.test(f.text));
  const need = (f: RepoFile) => NEEDS.filter(([, re]) => re.test(uncommented(f.text)));
  return {
    title: `Read-only token for ${targets.length === 1 ? base(targets[0]!.path) : `${targets.length} workflows`}`,
    why: "Each run gets a token for your repository. With no permissions block it can be allowed to push code, so one bad dependency in a build could too.",
    appliesTo: ctx.open(["ci_token_permissions"]),
    parts: targets.map((f): EditPart => ({
      kind: "edit", path: f.path, language: "yaml",
      apply: (text) => {
        const wanted = need(f);
        const scopes = [...(wanted.some(([s]) => s === "contents: write") ? [] : ["contents: read"]), ...wanted.map(([s, , what]) => `${s} # it ${what}`)];
        return text.replace(/^jobs:/m, `permissions:\n${scopes.map((s) => `  ${s}`).join("\n")}\n\njobs:`);
      },
    })),
    confidence: "check first",
    mustCheck: [
      "Anything not listed is switched off, so run each workflow once after the change. A step that fails with \"Resource not accessible by integration\" needs one more line.",
      ...(script.length > 0 ? [`${list(script.map((f) => base(f.path)))} ${script.length === 1 ? "uses" : "use"} the token by name, so check ${script.length === 1 ? "it" : "them"} first.`] : []),
    ],
    verify: ["Open the run on GitHub. \"Set up job\" lists the token's permissions."],
    caution: "A workflow that needs a right it is not given will fail.",
  };
}

const USES = /^(\s*-?\s*uses:\s*)(["']?)([\w.-]+\/[\w./-]+)@([\w./-]+)\2([ \t]*#.*)?$/gm;

function pinFix(ctx: KitContext): FixDraft | null {
  const repo = ctx.facts?.repo;
  if (!repo) return null;
  const branch = ctx.open(["ci_actions_branch_ref"]).length > 0;
  const loose = new Set<string>();
  const files = workflows(ctx).filter((f) => {
    let any = false;
    for (const m of f.text.matchAll(USES)) {
      const [, , , action, ref] = m;
      if (/^[0-9a-f]{40}$/.test(ref!) || /^(?:actions|github)\//.test(action!)) continue;
      any = true;
      loose.add(`${action}@${ref}`);
    }
    return any;
  });
  const known = [...loose].filter((r) => /^[0-9a-f]{40}$/.test(repo.pins[r] ?? ""));
  const unknown = [...loose].filter((r) => !known.includes(r));
  const targets = files.filter((f) => [...f.text.matchAll(USES)].some((m) => known.includes(`${m[3]}@${m[4]}`))).slice(0, 10);
  if (loose.size === 0) return null;
  const repoOf = (r: string) => r.split("@")[0]!.split("/").slice(0, 2).join("/");
  return {
    title: known.length > 0 ? `Pin ${known.length === 1 ? "an action" : `${known.length} actions`} to an exact commit` : "Pin actions to an exact commit",
    why: "A tag such as v4 can be moved to new code by whoever controls that action, and it runs with your secrets on the next build.",
    appliesTo: ctx.open(["ci_actions_sha_pinned", "pulse_ci_immutable_actions", "ci_actions_branch_ref"]),
    parts: targets.map((f): EditPart => ({
      kind: "edit", path: f.path, language: "yaml",
      apply: (text) => text.replace(USES, (line, lead: string, q: string, action: string, ref: string) => {
        const sha = known.includes(`${action}@${ref}`) ? repo.pins[`${action}@${ref}`] : null;
        return sha ? `${lead}${q}${action}@${sha}${q} # ${ref}` : line;
      }),
    })),
    steps: unknown.length > 0 ? [`For ${known.length > 0 ? "the rest" : "each one"}, look up the commit and use it in place of the tag:\n${unknown.slice(0, 12).map((r) => `gh api repos/${repoOf(r)}/commits/${r.split("@")[1]} --jq .sha`).join("\n")}`] : undefined,
    confidence: branch || unknown.length > 0 ? "check first" : "ready",
    mustCheck: [
      ...(known.length > 0 ? ["Each commit is the one the tag pointed at when Pulse looked it up. The comment keeps the version readable, and Dependabot updates both."] : []),
      ...(unknown.length > 0 ? [`Pulse could not look up ${list(unknown)}, so ${unknown.length === 1 ? "it is" : "they are"} left as ${unknown.length === 1 ? "it was" : "they were"}.`] : []),
      ...(branch ? ["One of these followed a branch. Pinning stops new commits arriving by themselves, so pick a released version if the action has one."] : []),
    ],
    verify: ["grep -rnE 'uses: .+@(v?[0-9.]+|main|master)$' .github/workflows   # third-party actions should be gone"],
  };
}

/** Actions a new workflow uses, at the major version current in December 2026. */
const ACTIONS: Record<string, string> = {
  "actions/checkout": "v7", "actions/setup-node": "v7", "actions/setup-python": "v7", "actions/setup-go": "v7",
  "github/codeql-action/init": "v4", "github/codeql-action/analyze": "v4",
  "pnpm/action-setup": "v6", "oven-sh/setup-bun": "v2", "ruby/setup-ruby": "v1", "shivammathur/setup-php": "v2",
};
/** For the collector: third-party actions a generated workflow may need a commit for. */
export const RECOMMENDED_THIRD_PARTY = Object.entries(ACTIONS).filter(([a]) => !/^(?:actions|github)\//.test(a)).map(([a, v]) => `${a}@${v}`);

/** As the repository already writes it, else its pin, else the tag. */
function pinned(repo: RepoFacts, action: string): string {
  for (const f of repo.files.filter((x) => isWorkflow(x.path))) {
    for (const m of f.text.matchAll(USES)) if (m[3] === action) return `${action}@${m[4]}${/^[0-9a-f]{40}$/.test(m[4]!) && m[5] ? ` ${m[5].trim()}` : ""}`;
  }
  const tag = ACTIONS[action]!;
  const sha = repo.pins[`${action}@${tag}`];
  return sha ? `${action}@${sha} # ${tag}` : `${action}@${tag}`;
}

const newWorkflow = (path: string, content: string): FixFile => ({ path: `.github/workflows/${path}`, language: "yaml", mode: "create", content });

/** The steps that check one language, or null when the repository doesn't show how it is checked. */
type CiSteps = { steps: string[]; must: string[] } | null;

const atRoot = (repo: RepoFacts, ecosystem: string) => repo.ecosystems.some((x) => x.ecosystem === ecosystem && x.directory === "/");

function nodeSteps(repo: RepoFacts): CiSteps {
  const pm = repo.packageManager;
  if (!pm || !(atRoot(repo, "npm") || atRoot(repo, "bun"))) return null;
  const steps: string[] = [];
  const must: string[] = [];
  if (pm === "bun") steps.push(`      - uses: ${pinned(repo, "oven-sh/setup-bun")}`);
  else {
    if (pm === "pnpm") {
      steps.push(`      - uses: ${pinned(repo, "pnpm/action-setup")}`);
      if (!repo.nodeVersionFile || !/"packageManager"/.test(repo.files.find((f) => f.path === "package.json")?.text ?? "")) must.push('pnpm/action-setup reads the pnpm version from "packageManager" in package.json. Add that, or a version under with:.');
    }
    steps.push(`      - uses: ${pinned(repo, "actions/setup-node")}`, "        with:");
    steps.push(repo.nodeVersionFile ? `          node-version-file: ${repo.nodeVersionFile}` : `          node-version: ${repo.nodeVersion ? `"${repo.nodeVersion}"` : "lts/*"}`);
    if (repo.hasLockfile) steps.push(`          cache: ${pm}`);
    if (!repo.nodeVersion && !repo.nodeVersionFile) must.push("The repository does not say which Node it needs, so this uses the current long-term one. Use the version you run in production.");
  }
  const install = { npm: repo.hasLockfile ? "npm ci" : "npm install", pnpm: "pnpm install --frozen-lockfile", yarn: "yarn install --immutable", bun: "bun install --frozen-lockfile" }[pm];
  if (pm === "yarn") must.push("Yarn 1 wants --frozen-lockfile where this says --immutable.");
  steps.push(`      - run: ${install}`);
  const run = (s: string) => (s === "test" ? (pm === "bun" ? "bun run test" : `${pm} test`) : `${pm} run ${s}`);
  const wanted = [["lint"], ["typecheck", "type-check", "check-types", "tsc"], ["test"], ["build"]].map((names) => names.find((n) => repo.scripts.includes(n))).filter((x): x is string => Boolean(x));
  if (wanted.length === 0) return null;
  steps.push(...wanted.map((s) => `      - run: ${run(s)}`));
  const build = /"build"\s*:\s*"([^"]*)"/.exec(repo.files.find((f) => f.path === "package.json")?.text ?? "")?.[1] ?? "";
  if (/prisma\s+(?:db\s+push|migrate)|migrate|deploy/i.test(build)) { steps.splice(steps.findIndex((s) => s.endsWith(run("build"))), 1); must.push(`Your build script also runs "${build.length > 80 ? `${build.slice(0, 80)}…` : build}", which changes a database or a server, so the build step is left out. Add one that only builds.`); }
  else if (wanted.includes("build")) must.push("If the build or tests need environment variables, add made-up values under env:. Never use live keys here.");
  return { steps, must };
}

function pythonSteps(repo: RepoFacts): CiSteps {
  if (!atRoot(repo, "pip")) return null;
  const files = repo.files.map((f) => f.path).concat(repo.otherFiles);
  const pytest = repo.files.some((f) => /pytest/.test(f.text) && /requirements|pyproject|setup\.cfg|tox/.test(f.path));
  if (!files.includes("requirements.txt") || (!pytest && !files.includes("manage.py"))) return null;
  return {
    steps: [`      - uses: ${pinned(repo, "actions/setup-python")}`, "        with:", '          python-version: "3.x"', "          cache: pip", "      - run: pip install -r requirements.txt", `      - run: ${pytest ? "python -m pytest" : "python manage.py test"}`],
    must: ["Set python-version to the one you run in production."],
  };
}

/** Laravel only: its test command is always the same. Any other PHP project's is not in the files Pulse keeps. */
function laravelSteps(repo: RepoFacts): CiSteps {
  if (!atRoot(repo, "composer") || !repo.frameworks.includes("Laravel")) return null;
  return {
    steps: [
      `      - uses: ${pinned(repo, "shivammathur/setup-php")}`, "        with:", '          php-version: "8.4"', "          coverage: none",
      "      - run: composer install --no-interaction --prefer-dist", "      - run: cp .env.example .env", "      - run: php artisan key:generate", "      - run: php artisan test",
    ],
    must: ["Set php-version to the one you run in production.", "The tests use the database in phpunit.xml. If that is not SQLite in memory, add the database under services: or the run fails."],
  };
}

function goSteps(repo: RepoFacts): CiSteps {
  return atRoot(repo, "gomod") ? { steps: [`      - uses: ${pinned(repo, "actions/setup-go")}`, "        with:", "          go-version-file: go.mod", "      - run: go vet ./...", "      - run: go test ./..."], must: [] } : null;
}

function rustSteps(repo: RepoFacts): CiSteps {
  return atRoot(repo, "cargo") ? { steps: ["      - run: cargo test --locked"], must: [] } : null;
}

function rubySteps(repo: RepoFacts): CiSteps {
  if (!atRoot(repo, "bundler")) return null;
  const rspec = repo.files.some((f) => /Gemfile/.test(f.path) && /rspec/.test(f.text));
  return {
    steps: [`      - uses: ${pinned(repo, "ruby/setup-ruby")}`, "        with:", "          bundler-cache: true", `      - run: ${rspec ? "bundle exec rspec" : "bundle exec rake test"}`],
    must: ["ruby/setup-ruby reads the version from .ruby-version. Add that file if there is none."],
  };
}

/** Node first: a Laravel, Rails or Django page often needs the built scripts before its tests can load it. */
const CI_STEPS: [Ecosystem, (repo: RepoFacts) => CiSteps][] = [
  ["js", nodeSteps], ["python", pythonSteps], ["php", laravelSteps], ["go", goSteps], ["rust", rustSteps], ["ruby", rubySteps],
];

/** The language each package manager is for, and what to call it. */
const MANAGERS: Record<string, [Ecosystem, string]> = {
  npm: ["js", "JavaScript"], pip: ["python", "Python"], composer: ["php", "PHP"], bundler: ["ruby", "Ruby"],
  gomod: ["go", "Go"], cargo: ["rust", "Rust"], maven: ["java", "Java"], gradle: ["java", "Java"], nuget: ["dotnet", ".NET"], pub: ["dart", "Dart"],
};

function ciFix(ctx: KitContext): FixDraft | null {
  const repo = ctx.facts?.repo;
  if (!repo || workflows(ctx).length > 0 || repo.otherFiles.some(isWorkflow)) return null;
  if (repo.otherFiles.concat(repo.files.map((f) => f.path)).some((p) => /^(?:\.gitlab-ci\.yml|\.circleci\/|azure-pipelines\.yml|bitbucket-pipelines\.yml|Jenkinsfile|\.travis\.yml)/.test(p))) return null;
  const main = ecosystemOf({ techStack: ctx.scan.techStack });
  const found = CI_STEPS.flatMap(([ecosystem, write]) => { const w = write(repo); return w ? [{ ecosystem, ...w }] : []; })
    .filter((w) => !main || w.ecosystem === main || w.ecosystem === "js");
  // A Swift or PHP project with a package.json for its tooling needs its own tests run. A file
  // that only checks the tooling would turn the finding green and test nothing.
  if (found.length === 0 || (main && !found.some((w) => w.ecosystem === main))) return null;
  const steps = [`      - uses: ${pinned(repo, "actions/checkout")}`, "        with:", "          persist-credentials: false", ...found.flatMap((w) => w.steps)];
  const done = new Set(found.map((w) => w.ecosystem));
  const left = Object.entries(MANAGERS).filter(([e, [ecosystem]]) => atRoot(repo, e) && !done.has(ecosystem)).map(([, [, name]]) => name);
  const must = [
    ...(left.length > 0 ? [`It does not run your ${list(left)} tests, because Pulse could not tell how they are run. Add that step.`] : []),
    ...found.flatMap((w) => w.must),
  ];
  return {
    title: "Run your checks on every pull request",
    why: "Nothing runs your tests or checks before a change is merged, so a mistake is found after release.",
    appliesTo: ctx.open(["ci_cd_present"]),
    parts: [{ kind: "file", file: newWorkflow("ci.yml", [
      "name: CI", "", "on:", "  push:", "    branches: [main]", "  pull_request:", "", "permissions:", "  contents: read", "",
      "jobs:", "  check:", "    runs-on: ubuntu-latest", "    timeout-minutes: 15", "    steps:", ...steps, "",
    ].join("\n")) }],
    confidence: "check first",
    mustCheck: ["If your main branch has another name, change it under push.", ...must, "Then turn on \"Require status checks to pass\" for the main branch in the repository's settings, or a red run stops nothing."],
    verify: ["Open a pull request. The run should appear at the bottom of it."],
  };
}

function codeql(ctx: KitContext): FixDraft | null {
  const repo = ctx.facts?.repo;
  if (!repo || repo.codeqlLanguages.length === 0) return null;
  if (repo.files.concat().some((f) => /codeql/i.test(f.path)) || repo.otherFiles.some((p) => /codeql/i.test(p))) return null;
  // These need the project's own build steps, which Pulse cannot know.
  const languages = repo.codeqlLanguages.filter((l) => !["swift", "java-kotlin", "c-cpp"].includes(l));
  if (languages.length === 0) return null;
  // GitHub spreads load badly on the hour, and asks for another minute.
  return {
    title: "Weekly security scan with CodeQL",
    why: "It reads the code for known kinds of security mistake, on every pull request and once a week.",
    appliesTo: ctx.open(["ci_security_scanning"]),
    parts: [{ kind: "file", file: newWorkflow("codeql.yml", [
      "name: CodeQL", "", "on:", "  push:", "    branches: [main]", "  pull_request:", "    branches: [main]", "  schedule:", '    - cron: "24 6 * * 1"', "",
      "permissions:", "  contents: read", "",
      "jobs:", "  analyze:", "    runs-on: ubuntu-latest", "    timeout-minutes: 30", "    permissions:", "      contents: read", "      actions: read", "      security-events: write",
      "    strategy:", "      fail-fast: false", "      matrix:", `        language: [${languages.join(", ")}]`, "    steps:",
      `      - uses: ${pinned(repo, "actions/checkout")}`, "        with:", "          persist-credentials: false",
      `      - uses: ${pinned(repo, "github/codeql-action/init")}`, "        with:", "          languages: ${{ matrix.language }}",
      `      - uses: ${pinned(repo, "github/codeql-action/analyze")}`, "",
    ].join("\n")) }],
    confidence: "check first",
    mustCheck: [
      ...(repo.private === false ? [] : ["CodeQL is free for public repositories. A private one needs GitHub Code Security, which is paid: without it, this run fails."]),
      "If CodeQL's default setup is already on in the repository's settings, use that and leave this file out.",
      "If your main branch has another name, change it in both places.",
    ],
    verify: ["Results appear under Security, Code scanning."],
  };
}

const DEPENDABOT = new Set(["npm", "bun", "pip", "uv", "bundler", "composer", "cargo", "gomod", "docker", "github-actions", "maven", "gradle", "nuget", "pub", "mix", "swift"]);

function dependabot(ctx: KitContext): FixDraft | null {
  const repo = ctx.facts?.repo;
  const all = repo ? repo.files.map((f) => f.path).concat(repo.otherFiles) : [];
  if (!repo || all.some((p) => /^\.github\/dependabot\.ya?ml$|(^|\/)renovate\.json5?$|^\.renovaterc/.test(p))) return null;
  const found = repo.ecosystems.filter((e) => DEPENDABOT.has(e.ecosystem));
  const tech = (ctx.scan.techStack ?? []).join(" | ");
  const must: string[] = [];
  // Swift packages usually live inside the Xcode project, so there is no manifest among the files Pulse keeps.
  if (/Swift Package Manager/.test(tech) && !found.some((e) => e.ecosystem === "swift")) {
    found.push({ ecosystem: "swift", directory: "/" });
    must.push("Under swift, set directory to the folder that holds your .xcodeproj, .xcworkspace or Package.swift, if it is not the top one.");
  }
  if (/CocoaPods/.test(tech)) must.push("Dependabot does not read a Podfile. For those libraries use Renovate, which does, or run pod outdated once a month.");
  if (all.some(isWorkflow) && !found.some((e) => e.ecosystem === "github-actions")) found.push({ ecosystem: "github-actions", directory: "/" });
  if (found.length === 0) return null;
  const byEco = new Map<string, string[]>();
  for (const e of found) byEco.set(e.ecosystem, [...new Set([...(byEco.get(e.ecosystem) ?? []), e.directory])]);
  const names = [...byEco.keys()];
  return {
    title: "Weekly dependency updates",
    why: "Nothing tells you when a library you use has a security fix. Dependabot opens a pull request for each one.",
    appliesTo: ctx.open(["has_dependabot", "has_renovate"]),
    parts: [{ kind: "file", file: { path: ".github/dependabot.yml", language: "yaml", mode: "create", content: [
      "version: 2", "updates:",
      ...[...byEco].flatMap(([eco, dirs]) => [
        `  - package-ecosystem: ${eco}`,
        ...(dirs.length === 1 ? [`    directory: ${dirs[0]}`] : ["    directories:", ...dirs.slice(0, 10).map((d) => `      - ${d}`)]),
        "    schedule:", "      interval: weekly", "    open-pull-requests-limit: 5",
        "    groups:", "      minor-and-patch:", "        update-types: [minor, patch]",
      ]),
      "",
    ].join("\n") } }],
    confidence: must.length > 0 ? "check first" : "ready",
    mustCheck: [...must, `It covers what Pulse found: ${names.join(", ")}. Small updates arrive together in one pull request; major ones come one at a time.`, "Also turn on Dependabot security updates in the repository's settings: those do not wait for the weekly run."],
    verify: ["On GitHub, open Insights, Dependency graph, Dependabot. Each entry should have run."],
  };
}

// ── Secrets out of git ────────────────────────────────────────────────────────

function gitignore(ctx: KitContext): FixDraft | null {
  const repo = ctx.facts?.repo;
  if (!repo || repo.otherFiles.includes(".gitignore")) return null;
  const file = repo.files.find((f) => f.path === ".gitignore");
  const envLines = [".env", ".env.*", "!.env.example"];
  const has = new Set((file?.text ?? "").split("\n").map((l) => l.trim().replace(/^\//, "")));
  const covered = has.has(".env*") || (has.has(".env") && has.has(".env.*"));
  const add = covered ? [] : envLines.filter((l) => !has.has(l));
  const committed = repo.committedEnvFiles;
  if (add.length === 0 && committed.length === 0) return null;
  const built = [...new Set(repo.ecosystems.flatMap((e) => BUILT[e.ecosystem] ?? []))];
  const parts: Part[] = add.length === 0 ? [] : file
    ? [{ kind: "edit", path: ".gitignore", language: "text", apply: (t) => `${t.replace(/\n*$/, "\n")}\n# Environment files hold secrets\n${add.join("\n")}\n` }]
    : [{ kind: "file", file: { path: ".gitignore", language: "text", mode: "create", content: `${[...envLines, "", ...built.map((b) => (b.startsWith("*") ? b : `${b}/`)), "", "*.log", ".DS_Store"].join("\n")}\n` } }];
  return {
    title: committed.length > 0 ? "Get environment files out of git" : "Keep environment files out of git",
    why: committed.length > 0
      ? `${list(committed)} ${committed.length === 1 ? "is" : "are"} in the repository, so everyone who can see the code can see ${committed.length === 1 ? "it" : "them"}.`
      : "Nothing stops someone adding a .env file, with its passwords and keys, by accident.",
    appliesTo: ctx.open(["has_gitignore", "web_gitignore_covers_env", "repo_env_committed", "vibe_env_not_committed"]),
    parts,
    steps: committed.length > 0 ? [
      `Change every password and key in ${list(committed)} first. Removing the file does not take it out of the history or out of anyone's copy.`,
      ...(add.length > 0 ? ["Add the lines to .gitignore."] : []),
      `Stop tracking ${committed.length === 1 ? "it" : "them"} but keep your own copy:\n${committed.slice(0, 10).map((f) => `git rm --cached ${/^[\w./-]+$/.test(f) ? f : `'${f.replace(/'/g, "'\\''")}'`}`).join("\n")}`,
      "Commit both changes together.",
    ] : undefined,
    confidence: committed.length > 0 ? "check first" : "ready",
    mustCheck: committed.length > 0 ? ["Anything that reads the file from the repository, such as a deploy, needs those values from somewhere else first."] : [],
    verify: ["git ls-files | grep -E '(^|/)\\.env'   # should list nothing but .env.example"],
    ...(committed.length > 0 ? { caution: "If your host builds from the repository and reads this file, set the values there before you remove it." } : {}),
  };
}

// ── Supabase tables anyone can read ───────────────────────────────────────────

/** Always quoted, so a table called "order" or "User" works too. */
const sqlName = (s: string) => `"${s.replace(/"/g, '""')}"`;

function rowSecurity(ctx: KitContext): FixDraft | null {
  const tables = ctx.facts?.repo?.openTables;
  if (!tables || tables.length === 0) return null;
  const sure = tables.every((t) => t.surely);
  const inSupabase = tables.some((t) => /(?:^|\/)supabase\//i.test(t.file));
  // Migrations run in the order of their numbers, so this one has to come after the newest.
  const now = ctx.now.toISOString().replace(/\D/g, "").slice(0, 14);
  const last = (ctx.facts?.repo?.lastMigration ?? "").padEnd(14, "0");
  const stamp = last >= now ? String(BigInt(last) + BigInt(1)) : now;
  const bare = tables.filter((t) => t.policies === 0);
  const owned = bare.filter((t) => t.ownerColumn);
  const one = tables.length === 1;
  return {
    title: `Turn on row-level security for ${one ? tables[0]!.name : `${tables.length} Supabase tables`}`,
    why: `The public key is in your website by design. Without row-level security it opens ${one ? "this table" : "these tables"} to anyone who copies it.`,
    appliesTo: ctx.open(["web_supabase_rls_migrations"]),
    parts: [{ kind: "file", file: {
      path: inSupabase ? `supabase/migrations/${stamp}_enable_row_level_security.sql` : "enable-row-level-security.sql", language: "sql", mode: "create",
      note: inSupabase ? undefined : "Your SQL is not in a supabase folder, so add this to your own migrations or run it in Supabase's SQL editor.",
      content: [
        "-- From here on, nobody using the public key can read or change a row unless a policy says so.",
        "-- Your server's service role key is not affected.",
        ...tables.map((t) => `alter table public.${sqlName(t.name)} enable row level security;`),
        ...(owned.length > 0 ? [
          "", "-- Suggested rules, switched off until you have read them. Each lets a signed-in person use their own rows only.",
          ...owned.flatMap((t) => ["", `-- create policy "Own rows only" on public.${sqlName(t.name)}`, "--   for all to authenticated", `--   using ((select auth.uid()) = ${t.ownerColumn})`, `--   with check ((select auth.uid()) = ${t.ownerColumn});`]),
        ] : []),
        "",
      ].join("\n"),
    } }],
    steps: [
      "Work out which of these tables your website or app reads directly, with the public key.",
      `Write a policy for each of those, in this same migration.${owned.length > 0 ? " The ones with a column naming their owner have a suggestion at the bottom." : ""}`,
      "Run it on a copy of the database, or a Supabase branch, and use the app signed in and signed out.",
      "Then release it. Leave a table with no policy if only your server uses it: that is the safest setting.",
    ],
    confidence: "check first",
    mustCheck: [
      ...(sure ? [] : ["Pulse could not tell whether this SQL is for your Supabase database. If it is for another one, you do not need this."]),
      ...(bare.length > 0 ? [`No policy yet: ${list(bare.slice(0, 12).map((t) => t.name))}${bare.length > 12 ? ` and ${bare.length - 12} more` : ""}.`] : []),
      ...(bare.length < tables.length ? ["Some tables already have policies. They start to apply now, so read them through."] : []),
      "Tables made by hand in the dashboard are not in your SQL, so Pulse cannot see them. Supabase's Security Advisor lists those.",
    ],
    verify: ["In Supabase, open Advisors, Security Advisor. It should list no table with row-level security disabled."],
    caution: "A table with row-level security and no policy looks empty to the public key. Any screen that reads it directly goes blank until its policy is there.",
  };
}

export const CODE_GENERATORS: Generator[] = [
  { id: "gitignore", keys: ["has_gitignore", "web_gitignore_covers_env", "repo_env_committed", "vibe_env_not_committed"], build: gitignore },
  { id: "row-security", keys: ["web_supabase_rls_migrations"], build: rowSecurity },
  { id: "docker-user", keys: ["docker_nonroot_user", "pulse_container_nonroot"], build: dockerUser },
  { id: "docker-health", keys: ["docker_healthcheck"], build: dockerHealth },
  { id: "dockerignore", keys: ["docker_dockerignore"], build: dockerignore },
  { id: "ci-permissions", keys: ["ci_token_permissions"], build: permissionsFix },
  { id: "ci-pins", keys: ["ci_actions_sha_pinned", "pulse_ci_immutable_actions", "ci_actions_branch_ref"], build: pinFix },
  { id: "ci", keys: ["ci_cd_present"], build: ciFix },
  { id: "codeql", keys: ["ci_security_scanning"], build: codeql },
  { id: "dependabot", keys: ["has_dependabot", "has_renovate"], build: dependabot },
];
