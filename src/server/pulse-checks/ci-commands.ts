// What a CI pipeline actually runs: does it test, does it lint, does it cache?
//
// The old answer was one regex over every `run:` body. It missed `./gradlew test`,
// `php artisan test`, `mvn -B verify` and every test action, and it passed `echo "no tests"`,
// `npm i -g jest` and a script named `test:lint-only`. Here each command is split into words
// and judged on what it runs, and package.json / composer.json / Fastfile / shell scripts are
// followed when Pulse has read them.
//
// ⚠️ Three answers, not two. A pipeline can hand the work to something Pulse has not read: a
// reusable workflow in another repository, a script, a make target, Xcode Cloud. Those are
// listed in `unread`, and with nothing found the caller says INCONCLUSIVE, never "it does not".
//
// Everything here runs on a stranger's text: plain string walks and anchored, bounded regexes.

import type { RepoSnapshot } from "./native-mobile";

export interface CiStep {
  /** `owner/action@ref`, or null for a `run:` step. */
  uses: string | null;
  run: string;
  /** The `with:` block, keys lower-cased. */
  inputs: Map<string, string>;
}

export interface CiUse {
  tests: string | null;
  lint: string | null;
  /** What the pipeline hands work to that Pulse has not read. */
  unread: string[];
}

/** Longest script or workflow looked at. Real ones are a few KB. */
const MAX_TEXT = 200_000;
const MAX_DEPTH = 4;
const MAX_TOKENS = 200;

// ── Reading steps out of YAML ────────────────────────────────────────────────

const width = (l: string) => l.length - l.trimStart().length;
const unquote = (v: string) => (v.length > 1 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0] ? v.slice(1, -1) : v);

/** `key: value` pairs at one indent, block scalars included. `{ a: 1 }` is left to flowMap. */
function mapAt(lines: string[], indent: number): Map<string, { value: string; below: string[] }> {
  const out = new Map<string, { value: string; below: string[] }>();
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === "" || width(lines[i]) !== indent) continue;
    const m = /^\s*["']?([\w.-]+)["']?\s*:(?:\s+(.*))?$/.exec(lines[i]);
    if (!m) continue;
    const below: string[] = [];
    for (let j = i + 1; j < lines.length && (lines[j].trim() === "" || width(lines[j]) > indent); j++) below.push(lines[j]);
    const inline = (m[2] ?? "").trim();
    const block = /^([|>])[-+\d]{0,3}$/.exec(inline);
    // A folded block (`>`) is one line to the shell.
    const value = block ? below.map((l) => l.trim()).join(block[1] === ">" ? " " : "\n") : unquote(inline);
    out.set(m[1].toLowerCase(), { value, below });
  }
  return out;
}

/** Every step under a `steps:` key, without the ones switched off by `if: false`. */
export function ciSteps(commentFreeText: string): CiStep[] {
  const lines = commentFreeText.slice(0, MAX_TEXT).split("\n");
  const steps: CiStep[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*steps\s*:\s*$/.test(lines[i])) continue;
    const at = width(lines[i]);
    let item: string[] = [];
    let itemIndent = -1;
    const flush = () => {
      if (item.length > 0) {
        // `- uses: x` is `uses: x` written two (or more) columns in.
        const first = item[0].replace(/^(\s*)-/, "$1 ");
        const step = readStep([first, ...item.slice(1)], width(first));
        if (step) steps.push(step);
      }
      item = [];
    };
    let j = i + 1;
    for (; j < lines.length; j++) {
      const l = lines[j];
      if (l.trim() === "") { if (item.length > 0) item.push(l); continue; }
      const dash = /^\s*-(\s|$)/.test(l);
      if (width(l) < at || (width(l) === at && !dash)) break;
      if (dash && itemIndent < 0) itemIndent = width(l);
      if (dash && width(l) === itemIndent) { flush(); item = [l]; }
      else if (item.length > 0) item.push(l);
    }
    flush();
    i = j - 1;
  }
  return steps;
}

/** A condition that is never true: how a job or step is switched off without deleting it. */
export const NEVER = /^(?:\$\{\{\s*)?false(?:\s*\}\})?$/;

function readStep(lines: string[], indent: number): CiStep | null {
  const keys = mapAt(lines, indent);
  if (NEVER.test(keys.get("if")?.value ?? "")) return null;
  const inputs = new Map<string, string>();
  const withKey = keys.get("with");
  if (withKey) {
    const first = withKey.below.find((l) => l.trim() !== "");
    if (first) for (const [k, v] of mapAt(withKey.below, width(first))) inputs.set(k, v.value);
    else if (withKey.value.startsWith("{")) {
      for (const pair of withKey.value.replace(/[{}]/g, "").split(",")) {
        const [k, ...v] = pair.split(":");
        if (v.length > 0) inputs.set(unquote(k.trim()).toLowerCase(), unquote(v.join(":").trim()));
      }
    }
  }
  return { uses: keys.get("uses")?.value.split(/\s/)[0] || null, run: keys.get("run")?.value ?? "", inputs };
}

// ── Shell text into commands ─────────────────────────────────────────────────

/** Split a script into commands, each a list of words with the quotes taken off. */
export function shellCommands(script: string): string[][] {
  const text = withoutHeredocs(script.slice(0, MAX_TEXT).replace(/\\\r?\n/g, " "));
  const commands: string[][] = [];
  let words: string[] = [];
  let word = "";
  let open = false;
  const endWord = () => { if (open && words.length < MAX_TOKENS) words.push(word); word = ""; open = false; };
  const endCommand = () => { endWord(); if (words.length > 0) commands.push(words); words = []; };
  // A quote with no partner is an apostrophe, not the start of a string.
  const lastQuote = { '"': text.lastIndexOf('"'), "'": text.lastIndexOf("'") };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ((ch === '"' || ch === "'") && lastQuote[ch] > i) {
      const end = text.indexOf(ch, i + 1);
      word += text.slice(i + 1, end);
      open = true;
      i = end;
    } else if (ch === "#" && !open) {
      const nl = text.indexOf("\n", i);
      i = (nl === -1 ? text.length : nl) - 1;
    } else if (ch === " " || ch === "\t" || ch === "\r") endWord();
    else if ("\n;|&()`".includes(ch)) {
      // `2>&1` and `&>` are redirections, not the end of the command.
      if (ch === "&" && (text[i - 1] === ">" || text[i + 1] === ">")) { word += ch; continue; }
      endCommand();
    } else { word += ch; open = true; }
  }
  endCommand();
  return commands;
}

/** What a heredoc writes to a file is text, not something the step runs. */
function withoutHeredocs(text: string): string {
  if (!text.includes("<<")) return text;
  const out: string[] = [];
  let until: string | null = null;
  for (const line of text.split("\n")) {
    if (until !== null) { if (line.trim() === until) until = null; continue; }
    const m = /<<-?\s{0,3}["']?([A-Za-z_]\w{0,40})["']?/.exec(line);
    if (m && !line.includes("<<<")) until = m[1];
    out.push(line);
  }
  return out.join("\n");
}

// ── Naming ───────────────────────────────────────────────────────────────────

const parts = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const TEST_WORDS = new Set(["test", "tests", "testing", "unittest", "unittests", "unit", "e2e", "integration"]);
const NOT_TESTING = new Set(["lint", "eslint", "types", "type", "typecheck", "format", "fmt", "style", "build", "seed", "data", "setup", "install", "clean", "deploy", "results", "report", "prepare", "env", "start", "serve", "dev"]);
const LINT_WORDS = new Set(["lint", "linter", "linters", "linting", "eslint", "oxlint", "stylelint", "rubocop", "phpstan", "pint", "phpcs", "detekt", "ktlint", "swiftlint", "clippy", "ruff", "flake8", "pylint"]);
const NOT_CODE_LINT = new Set(["actions", "actionlint", "commit", "commitlint", "commits", "pr", "title", "md", "markdown", "docs", "yaml", "yml", "workflows"]);

/** A script, target or lane whose name says it runs tests: `test`, `test:unit`, `ci-test`. Never `test:lint-only`. */
export function isTestTask(name: string): boolean {
  const p = parts(name);
  // `build-and-test` does both.
  if (p.includes("and")) return p.some((w) => TEST_WORDS.has(w));
  return p.some((w) => TEST_WORDS.has(w)) && !p.some((w) => NOT_TESTING.has(w));
}
function isLintTask(name: string): boolean {
  const p = parts(name);
  return p.some((w) => LINT_WORDS.has(w)) && !p.some((w) => NOT_CODE_LINT.has(w));
}
/** Named for something that is neither: not reading it leaves no question open. */
const PLAIN_NAME = /^(?:pre|post)?(?:build|bundle|compile|install|clean|deploy|release|publish|docs?|fmt|format|prettier|setup|deps|dependencies|bootstrap|generate|gen|codegen|migrate|package|dist|assets|start|stop|serve|dev|up|down|help|version|bump|changelog|type|types|typecheck|tsc|prepare|upload|download|notify|sync|sign|notarize|login|push|tag|preview|storybook|size|coverage|lint)/i;
/** `build`, `deploy:web`, and names such as `test:types` that say what they are. */
const isPlainTask = (name: string) => PLAIN_NAME.test(name) || parts(name).some((w) => NOT_TESTING.has(w));

const TEST_PROGRAMS = new Set([
  "jest", "vitest", "mocha", "ava", "tap", "tape", "jasmine", "qunit", "uvu", "wtr", "web-test-runner", "testcafe", "nightwatch",
  "pytest", "py.test", "nose2", "nosetests", "stestr", "rspec", "parallel_rspec", "cucumber", "phpunit", "simple-phpunit", "pest",
  "paratest", "codecept", "phpspec", "behat", "gotestsum", "ginkgo", "ctest", "busted", "prove", "bats", "vstest.console",
]);
const LINT_PROGRAMS = new Set([
  "eslint", "eslint_d", "oxlint", "xo", "standard", "ts-standard", "stylelint", "tslint", "flake8", "pylint", "prospector", "rubocop",
  "standardrb", "erb_lint", "erblint", "golangci-lint", "staticcheck", "revive", "swiftlint", "ktlint", "detekt", "detekt-cli", "phpcs", "phpstan",
  "psalm", "pint", "shellcheck", "hadolint", "tflint", "ansible-lint", "clang-tidy", "cppcheck", "cpplint", "luacheck", "solhint", "lint-staged",
]);
/** Ordinary words too, so these only count where a program name goes. */
const COMMON_WORDS = new Set(["standard", "tap", "tape", "prove", "ava", "xo", "revive", "pest", "pint"]);

/** Tools whose first word is the verb: `go test`, `dotnet test`. */
const FIRST_VERB = new Set(["go", "cargo", "dotnet", "swift", "flutter", "dart", "very_good", "mix", "cabal", "stack", "zig", "deno", "detox", "maestro", "playwright", "react-scripts", "craco", "react-app-rewired", "wp-scripts", "vue-cli-service", "ng", "ember", "forge", "hardhat", "anchor", "supabase", "tuist", "next", "artisan", "sail", "manage.py", "setup.py", "hatch"]);
/** Tools that take a list of task names: `make lint test`, `nx affected -t test`. */
const TASK_TOOLS = new Set(["nx", "turbo", "lerna", "rush", "moon", "melos", "gulp", "grunt", "make", "gmake", "just", "task", "mage", "rake", "rails", "sbt", "lein", "mill", "bazel", "bazelisk", "buck", "buck2", "meson", "ninja", "poe", "invoke", "inv", "doit", "wireit"]);
const PACKAGE_MANAGERS = new Set(["npm", "yarn", "pnpm", "bun"]);
const PM_BUILTINS = new Set([
  "install", "i", "ci", "add", "remove", "rm", "publish", "audit", "pack", "link", "unlink", "create", "init", "why", "info", "view", "upgrade", "up",
  "update", "version", "config", "cache", "rebuild", "outdated", "list", "ls", "login", "logout", "global", "import", "prune", "dedupe", "patch", "set",
  "plugin", "bin", "node", "store", "fetch", "deploy", "env", "whoami", "pkg", "build",
]);
/** Commands that never run a test suite, whatever words they are given. */
const PASSIVE = new Set([
  "echo", "printf", "cat", "grep", "egrep", "rg", "sed", "awk", "jq", "yq", "rm", "cp", "mv", "ln", "mkdir", "touch", "ls", "find", "tee", "head", "tail", "sort", "xargs",
  "curl", "wget", "git", "gh", "export", "set", "cd", "pushd", "popd", "chmod", "chown", "test", "[", "[[", "for", "case", "function", "return", "exit", "source", ".",
  "true", "false", "sleep", "kill", "which", "command", "type", "unzip", "zip", "tar", "brew", "apt", "apt-get", "apk", "yum", "dnf", "choco", "winget", "snap", "pip", "pip3",
  "gem", "rustup", "corepack", "nvm", "asdf", "codecov", "aws", "gcloud", "az", "kubectl", "helm", "terraform", "ssh", "scp", "rsync", "write-host", "write-output", "done", "fi", "esac",
]);
/** Install verbs: `cargo install cargo-nextest` fetches a tool, it does not run one. */
const INSTALLERS = new Set(["npm", "yarn", "pnpm", "bun", "python", "python3", "py", "pipx", "uv", "poetry", "pipenv", "pdm", "go", "cargo", "dotnet", "composer", "flutter", "dart", "docker", "conda", "mamba", "bundle", "mise", "hatch", "npx", "yarnpkg"]);
const INSTALL_VERB = new Set(["install", "i", "add", "require", "activate", "remove", "uninstall", "pull", "update", "upgrade", "sync", "global"]);
/** Neither tests nor lint, and nothing hidden: a script made only of these is understood. */
const UNDERSTOOD = /^(?:tsc|vue-tsc|svelte-check|mypy|pyright|prettier|black|isort|gofmt|webpack|vite|rollup|esbuild|tsup|swc|next|nuxt|astro|parcel|prisma|drizzle-kit|graphql-codegen|vercel|netlify|wrangler|firebase|flyctl|fly|heroku|serverless|sls|cdk|pod|xcrun|xcbeautify|xcpretty|codesign|cross-env|rimraf|typedoc|changeset|semantic-release|size-limit|goreleaser|syft|cosign|adb|sdkmanager|avdmanager|docker|docker-compose|bundle|python|python3|pip|node|java|ruby|php|cmake)$/;

/** Program name: no path, no version, no Windows suffix, `$CARGO` read as `cargo`. */
function program(token: string): string {
  let t = token.replace(/[${}]/g, "");
  if (!t.startsWith("@") || t.includes("/")) t = t.replace(/(.)@[\w.^~*-]*$/, "$1");
  return t.slice(t.lastIndexOf("/") + 1).toLowerCase().replace(/\.(?:bat|cmd|exe|phar)$/, "");
}
const isOption = (t: string) => t.startsWith("-") || t.startsWith("+");
const isAssignment = (t: string) => /^[A-Za-z_]\w*=/.test(t);
const SCRIPT_FILE = /^(?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:sh|bash|zsh|py|rb|js|mjs|cjs|ts|mts|ps1)$|^(?:\.\/|bin\/|scripts?\/|ci\/|tools\/)[\w@./-]+$/;
const SHELLS = new Set(["bash", "sh", "zsh", "pwsh", "powershell", "busybox"]);
const LISTS_ONLY = new Set(["--version", "--help", "--listtests", "--collect-only", "--no-run", "--init", "--clearcache", "--showconfig"]);

// ── Judging one command ──────────────────────────────────────────────────────

interface Found { tests: boolean; lint: boolean; unread: string[]; other: number }
const nothing = (): Found => ({ tests: false, lint: false, unread: [], other: 0 });
const merge = (a: Found, b: Found) => { a.tests ||= b.tests; a.lint ||= b.lint; a.unread.push(...b.unread); a.other += b.other; };

class Reader {
  private readonly npmScripts = new Map<string, string>();
  private readonly composerScripts = new Map<string, string>();
  private readonly fastfiles: string[] = [];
  /** Shared by every step, so a script that calls itself or is called often is read once per depth. */
  private budget = 4_000;

  constructor(private readonly files: Map<string, string>) {
    const paths = [...files.keys()].sort((a, b) => a.split("/").length - b.split("/").length);
    for (const p of paths) {
      const base = p.slice(p.lastIndexOf("/") + 1);
      if (base === "package.json") this.addScripts(files.get(p)!, this.npmScripts);
      else if (base === "composer.json") this.addScripts(files.get(p)!, this.composerScripts);
      else if (base === "Fastfile") this.fastfiles.push(files.get(p)!);
    }
  }

  /** The nearest to the root wins: that is where CI runs unless it says otherwise. */
  private addScripts(json: string, into: Map<string, string>): void {
    try {
      const scripts = (JSON.parse(json) as { scripts?: Record<string, unknown> } | null)?.scripts ?? {};
      for (const [k, v] of Object.entries(scripts)) {
        const body = typeof v === "string" ? v : Array.isArray(v) ? v.filter((x) => typeof x === "string").join("\n") : null;
        if (body !== null && !into.has(k)) into.set(k, body);
      }
    } catch { /* unreadable JSON names no scripts */ }
  }

  script(text: string, depth = 0): Found {
    const out = nothing();
    if (depth > MAX_DEPTH) return out;
    for (const words of shellCommands(text)) {
      if (this.budget-- <= 0) break;
      merge(out, this.command(words, depth));
    }
    return out;
  }

  command(all: string[], depth: number): Found {
    const out = nothing();
    let t = all;
    while (t.length > 0 && (isAssignment(t[0]) || /^(?:if|then|else|elif|do|while|until|!|time|sudo|exec|eval|nohup|env|cross-env|dotenv|xvfb-run|nice|retry|\{)$/.test(t[0]))) t = t.slice(1);
    if (t.length === 0) return out;
    const head = program(t[0]);
    if (PASSIVE.has(head)) return out;
    if (/^\$/.test(t[0]) && t.length === 1) { out.unread.push(t[0]); return out; }
    const rest = t.slice(1);
    if (INSTALLERS.has(head) && t.slice(1, 4).some((w) => INSTALL_VERB.has(w)) && !(rest[0] === "run" || rest[0] === "exec" || rest[0] === "compose")) return out;
    if (t.some((w) => LISTS_ONLY.has(w.toLowerCase()))) return out;

    // `bash -c "npm test"`: the last word is a script of its own.
    if (SHELLS.has(head) && rest.some((w) => /^-\w*c(?:ommand)?$/i.test(w))) return this.script(rest.at(-1)!, depth + 1);

    let known = false;
    for (let i = 0; i < t.length; i++) {
      const name = program(t[i]);
      const after = t.slice(i + 1);
      if (/^--(?:reporter|exclude|ignore|skip|filter|project|config|package|plugin|group|name|only|with|profile)$/.test(t[i - 1] ?? "")) continue;
      const verdict = this.tool(name, t[i], after, i === 0 || positioned(t, i), depth);
      if (verdict) { merge(out, verdict); known = true; if (PACKAGE_MANAGERS.has(name)) break; }
    }
    // `docker compose run --rm tests`, `docker build --target test .`
    if ((head === "docker" || head === "docker-compose" || head === "podman") && !out.tests) {
      const at = t.findIndex((w) => w === "run" || w === "exec" || w === "--target");
      const service = at < 0 ? undefined : t.slice(at + 1).find((w) => !isOption(w));
      if (service && /^[\w-]+$/.test(service) && isTestTask(service)) out.tests = true;
    }
    if (!known && !UNDERSTOOD.test(head)) out.other++;
    if (!known) this.scriptFile(t, head, out, depth);
    return out;
  }

  /** A script in the repository: read it if Pulse has it, otherwise say it was not read. */
  private scriptFile(t: string[], head: string, out: Found, depth: number): void {
    const runner = SHELLS.has(head) || /^(?:node|tsx|ts-node|python3?|ruby|bun|deno|pwsh|php)$/.test(head);
    const file = runner ? t.slice(1).find((w) => !isOption(w)) : t[0];
    if (!file || !SCRIPT_FILE.test(file)) return;
    const base = file.slice(file.lastIndexOf("/") + 1).replace(/\.\w+$/, "");
    if (isTestTask(base)) { out.tests = true; return; }
    if (isLintTask(base)) { out.lint = true; return; }
    const path = file.replace(/^\.\//, "");
    const text = this.files.get(path);
    if (text !== undefined && /\.(?:sh|bash|zsh)$|^[^.]+$/.test(path)) merge(out, this.script(text, depth + 1));
    else if (!isPlainTask(base)) out.unread.push(file);
    out.other++;
  }

  /** Does this word start a tool Pulse knows, and what does it do? Null when it is just a word. */
  private tool(name: string, token: string, after: string[], placed: boolean, depth: number): Found | null {
    const out = nothing();
    if (COMMON_WORDS.has(name) && !placed) return null;
    const words = after.filter((w) => !isOption(w) && !isAssignment(w));
    if (name === "tox" || name === "nox") {
      // `tox -e lint` runs the lint environment only.
      const at = after.findIndex((w) => /^-(?:e|s|-session|-sessions)$/.test(w));
      const chosen = at >= 0 ? (after[at + 1] ?? "") : "";
      if (chosen && isLintTask(chosen)) out.lint = true;
      else if (!chosen || !isPlainTask(chosen)) out.tests = true;
      return out;
    }
    if (TEST_PROGRAMS.has(name)) { out.tests = true; return out; }
    if (LINT_PROGRAMS.has(name)) { out.lint = true; return out; }
    if (name === "unittest") { out.tests = true; return out; }
    if (name === "biome") { out.lint = /^(?:check|lint|ci)$/.test(words[0] ?? ""); return out; }
    if (name === "ruff") { out.lint = words[0] !== "format"; return out; }
    if (name === "pre-commit") { out.lint = words[0] === "run"; return out; }
    if (name === "swiftformat" || name === "swift-format") { out.lint = after.includes("--lint") || words[0] === "lint"; return out; }
    if (name === "php-cs-fixer") { out.lint = after.includes("--dry-run") || words[0] === "check"; return out; }
    if (name === "karma") { out.tests = words[0] === "start" || words[0] === "run"; return out; }
    if (name === "cypress" || name === "wdio" || name === "newman") { out.tests = words[0] === "run" || (name === "wdio" && words.length > 0); return out; }
    if ((name === "node" || name === "tsx" || name === "ts-node") && after.includes("--test")) { out.tests = true; return out; }
    if (name === "gradle" || name === "gradlew") return gradle(after);
    if (name === "mvn" || name === "mvnw") return maven(after);
    if (name === "xcodebuild" || name === "xctool") {
      out.tests = after.some((w, i) => /^(?:test|test-without-building)$/.test(w) && !/^-(?:scheme|project|workspace|testPlan|destination|configuration|resultBundlePath|derivedDataPath|sdk|target|only-testing\S*)$/.test(after[i - 1] ?? ""));
      return out;
    }
    if (name === "fastlane") return this.fastlane(words);
    if (name === "composer") return this.runScript(words[0] === "run" || words[0] === "run-script" ? words[1] : words[0], this.composerScripts, depth, /^(?:install|update|dump-autoload|dumpautoload|validate|audit|global|config|exec|why|show|diagnose|clear-cache|self-update|archive|create-project|outdated)$/);
    if (PACKAGE_MANAGERS.has(name)) return this.packageManager(name, after, depth);
    if (/^(?:run-s|run-p|npm-run-all|npm-run-all2|concurrently)$/.test(name)) {
      for (const w of words) {
        const s = w.replace(/^(?:npm|yarn|pnpm|bun):/, "");
        if (/\s/.test(s)) merge(out, this.script(s, depth + 1));
        else for (const k of s.endsWith("*") ? [...this.npmScripts.keys()].filter((n) => n.startsWith(s.replace(/\*+$/, ""))).slice(0, 20) : [s]) merge(out, this.runScript(k, this.npmScripts, depth, /^$/));
      }
      return out;
    }
    if (/^(?:start-server-and-test|start-test|server-test)$/.test(name)) {
      const last = words.at(-1) ?? "";
      return /\s/.test(last) ? this.script(last, depth + 1) : this.runScript(last, this.npmScripts, depth, /^$/);
    }
    if (FIRST_VERB.has(name)) return firstVerb(name, words);
    if (TASK_TOOLS.has(name) && placed) return taskTool(name, token, after, words);
    return null;
  }

  private packageManager(pm: string, after: string[], depth: number): Found {
    const out = nothing();
    const words: string[] = [];
    for (let i = 0; i < after.length; i++) {
      // Options that take a value: a package or a folder, never the script.
      if (/^(?:--filter|-F|-C|--dir|--cwd|--prefix|--workspace|--scope|--loglevel|--reporter|-j|--jobs)$/.test(after[i]) || (after[i] === "-w" && pm === "npm")) i++;
      else if (!isOption(after[i])) words.push(after[i]);
      else if (after[i] === "--") break;
    }
    if (words[0] === "workspace") words.splice(0, 2);
    if (words[0] === "workspaces" || words[0] === "foreach" || words[0] === "recursive") { const r = words.indexOf("run"); if (r >= 0) words.splice(0, r); else words.shift(); }
    const ran = words[0] === "run" || words[0] === "run-script";
    const name = ran ? words[1] : words[0];
    if (!name) return out;
    if (!ran && /^(?:exec|dlx|x)$/.test(name)) return this.command(after.slice(after.indexOf(name) + 1).filter((w) => w !== "--"), depth + 1);
    // `"with-env": "dotenv -e .env --"` runs whatever follows it.
    if (/^(?:dotenv|env-cmd|infisical|doppler)\b|--$/.test(this.npmScripts.get(name)?.trim() ?? "")) {
      const inner = this.command(after.slice(after.indexOf(name) + 1).filter((w, i) => i > 0 || w !== "--"), depth + 1);
      if (inner.tests || inner.lint) return inner;
    }
    if (ran) return this.runScript(name, this.npmScripts, depth, /^$/);
    if (pm === "npm") {
      const script = name === "t" || name === "tst" ? "test" : name;
      return /^(?:test|start|stop|restart)$/.test(script) ? this.runScript(script, this.npmScripts, depth, /^$/) : out;
    }
    if (pm === "bun" && name === "test") { out.tests = true; return out; }
    if (PM_BUILTINS.has(name)) return out;
    // `yarn jest`: a package's own command, when no script has that name.
    if (!this.npmScripts.has(name) && !isTestTask(name) && !isLintTask(name)) return this.command(after.slice(after.indexOf(name)), depth + 1);
    return this.runScript(name, this.npmScripts, depth, /^$/);
  }

  private runScript(name: string | undefined, scripts: Map<string, string>, depth: number, builtin: RegExp): Found {
    const out = nothing();
    if (!name || builtin.test(name)) return out;
    if (name.startsWith("$")) { out.unread.push(name); return out; }
    const body = scripts.get(name);
    if (body === undefined) {
      if (isTestTask(name)) out.tests = true;
      else if (isLintTask(name)) out.lint = true;
      else if (!isPlainTask(name)) out.unread.push(`the "${name}" script`);
      return out;
    }
    if (depth >= MAX_DEPTH) return out;
    // Composer calls PHP as `@php` and its own scripts as `@name`.
    const text = scripts === this.composerScripts ? body.replace(/^@php /gm, "php ").replace(/^@(?=[\w:-]+)/gm, "composer run ") : body;
    merge(out, this.script(text, depth + 1));
    // `"test": "node test.js"`: a script called test that runs something of the project's own.
    if (!out.tests && out.other > 0 && isTestTask(name)) out.tests = true;
    return out;
  }

  private fastlane(words: string[]): Found {
    const out = nothing();
    const lanes = words.filter((w) => !/^(?:ios|android|mac|run|lanes?)$/.test(w) && !/^\w+:/.test(w));
    for (const lane of lanes.slice(0, 5)) {
      if (lane === "scan" || lane === "run_tests" || isTestTask(lane)) { out.tests = true; continue; }
      if (isLintTask(lane)) { out.lint = true; continue; }
      const body = this.fastfiles.map((f) => laneBody(f, lane)).find((b) => b !== null);
      if (body === undefined || body === null) { if (lane !== "install") out.unread.push(`the fastlane "${lane}" lane`); continue; }
      if (/^\s*(?:scan|run_tests|run_unit_tests|test)\b|task:\s{0,3}["'][^"'\n]{0,80}(?:[tT]est|check)/m.test(body)) out.tests = true;
      if (/^\s*(?:swiftlint|detekt|ktlint|lint)\b|task:\s{0,3}["'][^"'\n]{0,80}(?:lint|detekt)/m.test(body)) out.lint = true;
    }
    return out;
  }
}

/** One lane's text, from `lane :name do` to the next lane. */
function laneBody(fastfile: string, lane: string): string | null {
  const lines = fastfile.slice(0, MAX_TEXT).split("\n").map((l) => l.replace(/(^|\s)#.*$/, "$1"));
  const start = lines.findIndex((l) => new RegExp(`^\\s*(?:private_)?lane\\s+:${lane.replace(/[^\w]/g, "\\$&")}\\b`).test(l));
  if (start < 0) return null;
  const next = lines.findIndex((l, i) => i > start && /^\s*(?:private_lane|lane|platform)\s+:/.test(l));
  return lines.slice(start + 1, next < 0 ? undefined : next).join("\n");
}

const WRAPPER = new Set(["npx", "bunx", "pnpx", "exec", "dlx", "x", "run", "yarn", "bundle", "uv", "poetry", "pipenv", "--", "time", "env", "sudo", "doppler", "op", "dotenv", "cross-env"]);
/** Is this word where a program name goes: after `npx`, `bundle exec`, `sail`, or their options? */
function positioned(t: string[], i: number): boolean {
  for (let j = i - 1; j >= 0; j--) {
    if (isOption(t[j]) || isAssignment(t[j])) continue;
    return WRAPPER.has(program(t[j])) || program(t[j]) === "sail";
  }
  return true;
}

function gradle(after: string[]): Found {
  const out = nothing();
  const skipped = new Set<string>();
  const tasks: string[] = [];
  for (let i = 0; i < after.length; i++) {
    if (after[i] === "-x" || after[i] === "--exclude-task") skipped.add((after[++i] ?? "").split(":").at(-1)!);
    else if (/^(?:-p|-b|-c|-I|--tests|--project-dir|--init-script|--max-workers|--console)$/.test(after[i])) i++;
    else if (!isOption(after[i])) tasks.push(after[i].split(":").at(-1)!);
  }
  for (const task of tasks) {
    if (skipped.has(task) || /^(?:assemble|compile|bundle|package|process|generate|clean)|(?:Classes|Resources|Fixtures)$/.test(task)) continue;
    // `check` and `build` both run the test task, unless it was left out by name.
    if (/^(?:check|build)$/.test(task) ? !skipped.has("test") : /^test(?:[A-Z]\w*)?$|(?:Test|Tests|Check)(?:Debug|Release)?$|^all(?:Tests|DevicesCheck)$/.test(task) && !/(?:lint|detekt|ktlint|spotless|checkstyle|format|api|dependency)\w*$/i.test(task)) out.tests = true;
    if (/^(?:lint(?:[A-Z]\w*)?|detekt\w*|ktlint\w*|lintKotlin\w*|checkstyle\w*|pmd\w*|spotbugs\w*)$/.test(task)) out.lint = true;
  }
  return out;
}

function maven(after: string[]): Found {
  const out = nothing();
  const skips = after.some((w) => /^-D(?:skipTests|maven\.test\.skip|skipUTs)(?:=true)?$/.test(w));
  // Every phase from `test` onwards runs the tests on the way.
  out.tests = !skips && after.some((w) => /^(?:test|verify|package|install|integration-test|deploy|surefire:test|failsafe:integration-test)$/.test(w));
  out.lint = after.some((w) => /^(?:checkstyle|pmd|spotbugs):(?:check|cpd-check)$/.test(w));
  return out;
}

function firstVerb(name: string, words: string[]): Found {
  const out = nothing();
  const verb = words[0] ?? "";
  out.tests = verb === "test" || (name === "cargo" && /^(?:nextest|llvm-cov|tarpaulin)$/.test(verb)) || (name === "stack" && verb === "build" && words.includes("test"))
    || (name === "zig" && verb === "build" && words[1] === "test") || (name === "hatch" && verb === "run" && isTestTask(words[1] ?? "")) || (name === "sail" && /^(?:pest|phpunit|dusk)$/.test(verb))
    || (name === "artisan" && verb === "dusk") || (name === "cargo" && /^(?:make|xtask)$/.test(verb) && isTestTask(words[1] ?? ""));
  out.lint = verb === "lint" || (name === "cargo" && verb === "clippy") || (name === "go" && verb === "vet") || ((name === "dart" || name === "flutter") && verb === "analyze")
    || (name === "mix" && verb === "credo") || (name === "swift" && verb === "format" && words[1] === "lint") || (name === "swift" && verb === "package" && words.includes("swiftlint"))
    || (name === "dart" && verb === "run" && words[1] === "custom_lint");
  // `go run ./cmd/x`, `dart run build.dart`: a program of the project's own, which says nothing here.
  return out;
}

function taskTool(name: string, token: string, after: string[], words: string[]): Found {
  const out = nothing();
  const named = after.flatMap((w) => /^--(?:target|targets|task)=(.+)$/.exec(w)?.[1].split(",") ?? []);
  const tasks = [...words, ...named].flatMap((w) => (name === "nx" ? [w.split(":")[1] ?? w] : [w])).filter((w) => !w.includes("/") || name.startsWith("baz"));
  const isMake = name === "make" || name === "gmake";
  for (const w of tasks) {
    if (isTestTask(w) || (isMake && /^(?:check|ci)$/.test(w)) || ((name === "rake" || name === "rails") && /^(?:spec|test)(?::|$)/.test(w))) out.tests = true;
    if (isLintTask(w)) out.lint = true;
  }
  if (out.tests || out.lint) return out;
  // `rake` and `make` alone run a default nobody here has read.
  if (tasks.length === 0 && /^(?:rake|make|gmake|just|task|gulp|grunt)$/.test(name)) out.unread.push(token);
  for (const w of tasks) if (/^(?:make|gmake|just|task|rake|gulp|grunt|poe|invoke|inv)$/.test(name) && /^[\w:.-]+$/.test(w) && !isPlainTask(w) && !/^db:/.test(w)) out.unread.push(`${name} ${w}`);
  return out;
}

// ── Actions ──────────────────────────────────────────────────────────────────

const TEST_ACTION = /^(?:cypress-io\/github-action|pavelzw\/pytest-action|php-actions\/(?:phpunit|pest|codeception|behat)|mattallty\/jest-github-action|helaili\/jekyll-action-test|matlab-actions\/run-tests|joshuaKGoldberg\/.*test)/i;
const LINT_ACTION = /super-linter|megalinter|lint-action|golangci|swiftlint|ktlint|detekt|eslint|stylelint|rubocop|flake8|pylint|ruff|phpstan|psalm|phpcs|pint-action|shellcheck|clippy|trunk-action/i;
const NOT_LINT_ACTION = /\/setup-|actionlint|commitlint|markdownlint|yamllint/i;
/** An action's inputs that hold a command. `actions/github-script` holds JavaScript, not shell. */
const COMMAND_INPUTS = ["run", "script", "command", "commands", "cmd", "arguments", "args", "lane", "action", "test-command"];
const ACTION_PROGRAM: ReadonlyArray<readonly [RegExp, string]> = [
  [/gradle/i, "gradle"], [/fastlane/i, "fastlane"], [/xcodebuild/i, "xcodebuild"], [/composer/i, "composer"], [/\/cargo@/i, "cargo"], [/actions-yarn/i, "yarn"], [/maven/i, "mvn"],
];

function judgeStep(step: CiStep, reader: Reader, snapshot: RepoSnapshot, out: Found, seen: Set<string>): void {
  if (step.run) merge(out, reader.script(step.run));
  if (!step.uses) return;
  if (step.uses.startsWith("./")) {
    // A composite action in this repository.
    const dir = step.uses.replace(/^\.\//, "").replace(/\/+$/, "");
    const path = [`${dir}/action.yml`, `${dir}/action.yaml`].find((p) => snapshot.files.has(p));
    if (!path) out.unread.push(step.uses);
    else if (!seen.has(path)) { seen.add(path); for (const s of ciSteps(snapshot.files.get(path)!)) judgeStep(s, reader, snapshot, out, seen); }
    return;
  }
  const uses = step.uses;
  if (/^actions\/|ssh-action|^docker\//i.test(uses)) return;
  if (TEST_ACTION.test(uses) && step.inputs.get("runtests") !== "false") out.tests = true;
  if (/^pre-commit\/action@/i.test(uses)) out.lint = true;
  else if (LINT_ACTION.test(uses) && !NOT_LINT_ACTION.test(uses) && !/^format/.test(step.inputs.get("args") ?? "")) out.lint = true;
  const prefix = ACTION_PROGRAM.find(([re]) => re.test(uses))?.[1];
  for (const key of COMMAND_INPUTS) {
    const value = step.inputs.get(key);
    if (value) merge(out, reader.script(prefix ? `${prefix} ${value}` : value));
  }
  // An action named for testing that Pulse does not know: it may well run them.
  const action = uses.slice(uses.indexOf("/") + 1).split("@")[0];
  if (isTestTask(action) && !/report|result|summary|publish|annotat|comment|upload|setup|split|coverage/i.test(action)) out.unread.push(uses);
}

/** `${{ matrix.task }}` written out for each value the workflow lists. */
function expandMatrix(run: string, workflow: string): string {
  let text = run;
  for (const m of [...run.matchAll(/\$\{\{\s*matrix\.([\w-]{1,60})\s*\}\}/g)].slice(0, 3)) {
    const key = m[1]; // letters, digits, _ and - only, so safe in a pattern as it is
    const inline = [...workflow.matchAll(new RegExp(`^[ \\t-]*${key}\\s*:[ \\t]*(\\S[^\\n]{0,400})$`, "gm"))].map((x) => x[1].trim()).filter((v) => !v.startsWith("$"));
    const values = inline.flatMap((v) => (v.startsWith("[") ? v.replace(/[[\]]/g, "").split(",") : [v])).map((v) => unquote(v.trim())).filter(Boolean).slice(0, 20);
    if (values.length > 0 && text.length < 20_000) text = values.map((v) => text.split(m[0]).join(v)).join("\n");
  }
  // Any other expression becomes one word: `${{ env.CARGO }} test` reads as `$CARGO test`.
  return text.replace(/\$\{\{([^{}\n]{0,200})\}\}/g, (_, e: string) => `$${/([\w-]+)\W*$/.exec(e.trim())?.[1] ?? "x"}`);
}

/** The reusable workflows a workflow calls: `uses: owner/repo/.github/workflows/x.yml@ref`. */
function reusableCalls(text: string): string[] {
  return [...text.matchAll(/^\s+uses:\s*["']?([^\s"'#]{1,300}\.ya?ml(?:@[^\s"'#]{1,200})?)/gm)].map((m) => m[1]);
}

/**
 * What these workflows run. `text` is comment-free and has its switched-off jobs taken out
 * (ci-workflows.ts does both).
 */
export function readWorkflows(workflows: { path: string; text: string }[], snapshot: RepoSnapshot): CiUse {
  const reader = new Reader(snapshot.files);
  const result: CiUse = { tests: null, lint: null, unread: [] };
  for (const { path, text } of workflows) {
    const file = path.slice(path.lastIndexOf("/") + 1);
    const own = `${snapshot.owner}/${snapshot.repo}/`.toLowerCase();
    for (const call of reusableCalls(text)) {
      const local = call.startsWith("./") ? call.slice(2) : call.toLowerCase().startsWith(own) ? call.slice(own.length).split("@")[0] : null;
      if (!local || !snapshot.files.has(local)) result.unread.push(call);
    }
    for (const step of ciSteps(text)) {
      const found = nothing();
      judgeStep({ ...step, run: expandMatrix(step.run, text), inputs: new Map([...step.inputs].map(([k, v]) => [k, expandMatrix(v, text)])) }, reader, snapshot, found, new Set());
      // The line that does it, not the first line of the step.
      const lines = (step.run || step.uses || "").trim().split("\n");
      const shown = (what: "tests" | "lint") =>
        `${file}: ${((lines.length > 1 ? lines.slice(0, 60).find((l) => reader.script(expandMatrix(l, text))[what]) : undefined) ?? lines[0]).trim().slice(0, 80)}`;
      if (found.tests) result.tests ??= shown("tests");
      if (found.lint) result.lint ??= shown("lint");
      result.unread.push(...found.unread);
    }
  }
  result.unread = [...new Set(result.unread)];
  return result;
}

/** Keys whose value is a command, in GitLab, CircleCI, Bitbucket, Azure, Travis, Bitrise and Codemagic files. */
const COMMAND_KEYS = /^(?:run|script|scripts|command|commands|before_script|after_script|install|bash|powershell|pwsh|inline|cmd|lane|content)$/;
const HOSTED_TEST_STEP = /^(?:xcode-test[\w-]*|android-unit-test|android-instrumented-test[\w-]*|gradle-unit-test|flutter-test|virtual-device-testing-[\w-]+)$/;
const HOSTED_LINT_STEP = /^(?:android-lint|swiftlint|flutter-analyze|detekt[\w-]*|ktlint[\w-]*)$/;

/** The same question for a CI definition that is not GitHub Actions: only ever a "yes", never a "no". */
export function readOtherCi(files: { path: string; text: string }[], snapshot: RepoSnapshot): Pick<CiUse, "tests" | "lint"> {
  const reader = new Reader(snapshot.files);
  const result: Pick<CiUse, "tests" | "lint"> = { tests: null, lint: null };
  for (const { path, text } of files) {
    for (const raw of text.slice(0, MAX_TEXT).split("\n").slice(0, 5_000)) {
      let line = raw.trim();
      if (line === "" || line.startsWith("#") || line.startsWith("//")) continue;
      line = line.replace(/^-\s+/, "");
      const step = /^(?:[\w./:-]*::)?([\w-]+)@[\d.]*:?/.exec(line)?.[1];
      if (step && HOSTED_TEST_STEP.test(step)) result.tests ??= `${path}: ${step}`;
      if (step && HOSTED_LINT_STEP.test(step)) result.lint ??= `${path}: ${step}`;
      const key = /^([\w.-]+)\s*:(?:\s+|$)/.exec(line);
      if (key) { if (!COMMAND_KEYS.test(key[1])) continue; line = line.slice(key[0].length); }
      const jenkins = /^(?:sh|bat|powershell|pwsh)\s*\(?\s*(?:script:\s*)?(['"]{1,3})(.*?)\1/.exec(line);
      const command = unquote((jenkins ? jenkins[2] : line).trim());
      if (command === "") continue;
      const found = reader.script(command);
      if (found.tests) result.tests ??= `${path}: ${command.slice(0, 80)}`;
      if (found.lint) result.lint ??= `${path}: ${command.slice(0, 80)}`;
    }
  }
  return result;
}

// ── Dependency caching ───────────────────────────────────────────────────────

/** Does this step keep dependencies between runs? `major` is the action's version, or null when it can't be told. */
export function stepCaches(step: CiStep, major: number | null, packageJson: string | null): boolean {
  if (!step.uses) return false;
  const uses = step.uses.toLowerCase();
  const input = (k: string) => (step.inputs.get(k) ?? "").trim().toLowerCase();
  const on = (v: string) => v !== "" && v !== "false" && v !== "none";
  if (/^[\w.-]+\/[\w./-]*cache[\w./-]*@/.test(uses) && !uses.startsWith("gradle/")) return true;
  if (on(input("cache")) || on(input("bundler-cache")) || on(input("enable-cache")) || on(input("pub-cache")) || on(input("cache-from"))) return true;
  // The rest cache unless told not to.
  if (input("cache") === "false" || input("enable-cache") === "false") return false;
  if (/^gradle\/(?:actions\/setup-gradle|gradle-build-action)@/.test(uses)) return input("cache-disabled") !== "true";
  if (/^actions\/setup-go@/.test(uses)) return major !== null && major >= 4;
  if (/^astral-sh\/setup-uv@/.test(uses)) return major !== null && major >= 6;
  if (/^(?:actions-rust-lang\/setup-rust-toolchain|moonrepo\/setup-rust|prefix-dev\/setup-pixi|cypress-io\/github-action)@/.test(uses)) return true;
  if (/^actions\/setup-node@/.test(uses) && major !== null && major >= 5 && input("package-manager-cache") !== "false") {
    // From v5 it caches by itself when package.json names a package manager; from v6 only npm.
    const manager = /"packageManager"\s*:\s*"(\w+)@/.exec(packageJson ?? "")?.[1];
    return manager !== undefined && (major === 5 || manager === "npm");
  }
  return false;
}

/** The action's major version, read from its tag, or from the comment beside a pinned commit. */
export function actionMajor(uses: string, rawText: string): number | null {
  const ref = uses.slice(uses.lastIndexOf("@") + 1);
  const tag = /^v?(\d{1,3})(?:\.|$)/.exec(ref)?.[1];
  if (tag) return Number(tag);
  const at = rawText.indexOf(uses);
  const comment = at < 0 ? null : /^[^\n#]{0,20}#[^\n]{0,20}?v?(\d{1,3})\b/.exec(rawText.slice(at + uses.length, at + uses.length + 80));
  return comment ? Number(comment[1]) : null;
}
