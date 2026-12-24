import { describe, expect, it } from "vitest";
import { shellCommands, isTestTask } from "../ci-commands";
import { evaluateCiWorkflowChecks } from "../ci-workflows";
import { detectCi, type RepoBasicsInput } from "../repo-basics";
import type { RepoSnapshot } from "../native-mobile";

const snap = (files: Record<string, string>, more: string[] = []): RepoSnapshot => ({
  owner: "acme", repo: "shop", paths: [...Object.keys(files), ...more], files: new Map(Object.entries(files)), truncated: false, accessible: true,
});
const check = (s: RepoSnapshot, key: string) => evaluateCiWorkflowChecks(s).find((c) => c.checkKey === key)!;
const WF = ".github/workflows/ci.yml";
const flow = (steps: string, job = "") => `name: CI\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n${job}    steps:\n${steps}\n`;
const run = (script: string) => flow(`      - uses: actions/checkout@v4\n      - run: |\n${script.split("\n").map((l) => `          ${l}`).join("\n")}`);
const status = (script: string, key: string, files: Record<string, string> = {}) => check(snap({ [WF]: run(script), ...files }), key).status;

describe("ci_runs_tests: commands that run the tests", () => {
  it.each([
    "./gradlew test", "./gradlew :app:testDebugUnitTest --stacktrace", "./gradlew connectedCheck", "gradle build", "./gradlew.bat check",
    "fastlane test", "bundle exec fastlane ios scan", "fastlane android unit_tests",
    "php artisan test --parallel", "vendor/bin/pest", "./vendor/bin/phpunit --coverage-text", "composer test", "composer run-script test:unit",
    "./mvnw verify", "mvn -B verify", "mvn -B -ntp test", "./mvnw -DskipTests=false package",
    "python -m unittest discover -s tests", "python3 -m pytest -q", "poetry run pytest", "uv run pytest", "coverage run -m pytest", "python manage.py test",
    "node --test", "node --import tsx --test 'src/**/*.test.ts'", "turbo run lint test", "npx turbo run test --filter=web", "npx nx test shop", "npx nx affected -t lint test build", "nx run-many --target=test",
    "nx run shop:test", "tox", "tox -e py313", "nox -s tests", "bundle exec rake test", "rails test", "bin/rails test:system", "bundle exec rspec",
    "npm test", "npm run test:unit", "pnpm --filter web test", "yarn workspace web test", "npm --prefix web run test", "yarn jest --ci", "npx playwright test", "npx vitest run",
    "cd web && npm test", "CI=true npm test", "if ! npm test; then exit 1; fi", 'bash -c "npm ci && npm test"', "xvfb-run -a npm test", "docker compose run --rm app php artisan test",
    "go test ./... -race", "gotestsum -- ./...", "cargo +nightly test", "cargo nextest run", "dotnet test Shop.sln", "swift test", "flutter test --coverage", "melos run test", "mix test", "make test", "just test", "ctest --output-on-failure", "supabase test db", "npm run build-and-test", "npx start-server-and-test start http://localhost:3000 test:e2e", "sbt clean test", "bazel test //...",
  ])("%s", (c) => expect(status(c, "ci_runs_tests")).toBe("PASS"));

  it.each([
    'echo "no tests"', "echo running npm test", "# npm test", "npm run test:lint-only", "npm run test:types", "npm run build:test", "pnpm --filter web start:test &", "supabase start",
    "npm install -g jest", "pip install pytest", "cargo install cargo-nextest", "go install gotest.tools/gotestsum@latest", "composer require --dev pestphp/pest",
    "./gradlew assembleDebug", "./gradlew build -x test", "./gradlew assembleAndroidTest", "./gradlew testClasses", "./gradlew lintDebug", "mvn -B package -DskipTests", "mvn package -Dmaven.test.skip=true",
    "test -f dist/index.js", "npx playwright install --with-deps", "npx jest --version", "cargo test --no-run", "tox -e lint", "git commit -m 'npm test'",
    "cat > notes.txt <<EOF\nnpm test\nEOF", "go build ./...", "docker build -t shop .",
  ])("not %s", (c) => expect(status(c, "ci_runs_tests")).toBe("WARN"));

  it("reads through a script that only loads settings, and quotes the line that runs the tests", () => {
    const files = { "package.json": JSON.stringify({ scripts: { "with-env:test": "dotenv -e .env.test --", "build:test": "pnpm with-env:test next build", check: "pnpm with-env:test vitest run" } }) };
    expect(status("pnpm run build:test", "ci_runs_tests", files)).toBe("WARN");
    expect(status("pnpm run check", "ci_runs_tests", files)).toBe("PASS");
    expect(check(snap({ [WF]: run("npm start -- --silent &\n          npm run test:ci") }), "ci_runs_tests").evidence).toContain("npm run test:ci");
  });

  it("follows package.json and composer.json scripts, and is not fooled by a name", () => {
    const pkg = (scripts: Record<string, unknown>) => ({ "package.json": JSON.stringify({ scripts }) });
    expect(status("npm run ci", "ci_runs_tests", pkg({ ci: "npm run lint && npm run unit", lint: "eslint .", unit: "vitest run" }))).toBe("PASS");
    expect(status("npm test", "ci_runs_tests", pkg({ test: "node test.js" }))).toBe("PASS");
    expect(status("npm test", "ci_runs_tests", pkg({ test: "ts-mocha 'test/*.ts'" }))).toBe("PASS");
    expect(status("npm test", "ci_runs_tests", pkg({ test: 'echo "Error: no test specified" && exit 1' }))).toBe("WARN");
    expect(status("npm test", "ci_runs_tests", pkg({ test: "eslint . && tsc --noEmit" }))).toBe("WARN");
    expect(status("npm run verify", "ci_runs_tests", pkg({ verify: "run-s lint 'test:*'", lint: "eslint .", "test:unit": "jest" }))).toBe("PASS");
    expect(status("npm run loop", "ci_runs_tests", pkg({ loop: "npm run loop" }))).toBe("WARN");
    expect(status("composer qa", "ci_runs_tests", { "composer.json": JSON.stringify({ scripts: { qa: ["@lint", "@php artisan test"], lint: "pint --test" } }) })).toBe("PASS");
  });

  it("reads the actions people use, and their inputs", () => {
    const s = (steps: string) => check(snap({ [WF]: flow(steps) }), "ci_runs_tests").status;
    expect(s("      - uses: cypress-io/github-action@v6")).toBe("PASS");
    expect(s("      - uses: cypress-io/github-action@v6\n        with:\n          runTests: false")).toBe("WARN");
    expect(s("      - uses: reactivecircus/android-emulator-runner@v2\n        with:\n          api-level: 35\n          script: ./gradlew connectedDebugAndroidTest")).toBe("PASS");
    expect(s("      - uses: gradle/gradle-build-action@v2\n        with:\n          arguments: test")).toBe("PASS");
    expect(s("      - uses: maierj/fastlane-action@v3\n        with:\n          lane: 'test'")).toBe("PASS");
    expect(s("      - uses: nick-fields/retry@v3\n        with: { max_attempts: 3, command: npm test }")).toBe("PASS");
    expect(s("      - uses: dorny/test-reporter@v2")).toBe("WARN");
    expect(s("      - uses: acme-labs/run-tests-action@v1")).toBe("INCONCLUSIVE");
  });

  it("leaves out a step or a job that is commented out or switched off", () => {
    const s = (text: string) => check(snap({ [WF]: text }), "ci_runs_tests").status;
    expect(s(flow("      - run: npm run build\n      # - run: npm test"))).toBe("WARN");
    expect(s(flow("      - run: npm test\n        if: false"))).toBe("WARN");
    expect(s(flow("      - if: ${{ false }}\n        run: npm test"))).toBe("WARN");
    expect(s(flow("      - run: npm test", "    if: false\n"))).toBe("WARN");
    expect(s(flow("      - run: npm test\n        if: github.ref == 'refs/heads/main'"))).toBe("PASS");
  });

  it("writes out a matrix", () => {
    const wf = (list: string) => flow("      - run: npm run ${{ matrix.task }}", `    strategy:\n      matrix:\n        task: [${list}]\n`);
    expect(check(snap({ [WF]: wf("lint, test") }), "ci_runs_tests").status).toBe("PASS");
    expect(check(snap({ [WF]: wf("lint, build") }), "ci_runs_tests").status).toBe("WARN");
  });

  it("does not know what it has not read", () => {
    for (const c of ["./scripts/verify.sh", "npm run check-everything", "make verify", "bundle exec rake", "fastlane beta_checks", "node scripts/pipeline.js"]) expect(status(c, "ci_runs_tests"), c).toBe("INCONCLUSIVE");
    const reusable = "name: CI\non: push\njobs:\n  shared:\n    uses: acme/workflows/.github/workflows/node.yml@v1\n";
    const c = check(snap({ [WF]: reusable }), "ci_runs_tests");
    expect(c.status).toBe("INCONCLUSIVE");
    expect(c.detail).toContain("acme/workflows/.github/workflows/node.yml@v1");
    expect(check(snap({ [WF]: reusable }), "ci_dependency_cache").status).toBe("INCONCLUSIVE");
    // Its own reusable workflow is read like any other.
    const own = reusable.replace("acme/workflows/.github/workflows/node.yml@v1", "./.github/workflows/node.yml");
    expect(check(snap({ [WF]: own, ".github/workflows/node.yml": run("npm test") }), "ci_runs_tests").status).toBe("PASS");
    expect(check(snap({ [WF]: own, ".github/workflows/node.yml": run("npm run build") }), "ci_runs_tests").status).toBe("WARN");
  });

  it("reads a script, a lane or a local action when it has the file", () => {
    expect(status("./scripts/verify.sh", "ci_runs_tests", { "scripts/verify.sh": "#!/bin/bash\nset -e\nnpm test\n" })).toBe("PASS");
    expect(status("./scripts/verify.sh", "ci_runs_tests", { "scripts/verify.sh": "#!/bin/bash\nnpm run build\n" })).toBe("WARN");
    const fast = { "fastlane/Fastfile": "platform :ios do\n  lane :pr do\n    run_tests(scheme: \"App\")\n  end\n  lane :beta do\n    build_app\n  end\nend\n" };
    expect(status("bundle exec fastlane pr", "ci_runs_tests", fast)).toBe("PASS");
    expect(status("bundle exec fastlane beta", "ci_runs_tests", fast)).toBe("WARN");
    const uses = flow("      - uses: ./.github/actions/verify");
    expect(check(snap({ [WF]: uses }), "ci_runs_tests").status).toBe("INCONCLUSIVE");
    expect(check(snap({ [WF]: uses, ".github/actions/verify/action.yml": "runs:\n  using: composite\n  steps:\n    - run: npm test\n      shell: bash\n" }), "ci_runs_tests").status).toBe("PASS");
  });
});

describe("ci_runs_lint", () => {
  it.each([
    "flutter analyze", "dart analyze --fatal-infos", "./gradlew lint", "./gradlew :app:lintDebug", "./gradlew detekt", "./gradlew ktlintCheck", "swiftlint --strict", "vendor/bin/pint --test", "vendor/bin/phpstan analyse",
    "ruff check .", "uvx ruff check", "golangci-lint run ./...", "cargo clippy -- -D warnings", "go vet ./...", "bundle exec rubocop", "npx biome ci .", "pre-commit run --all-files", "next lint", "npm run lint:js", "npx nx run-many -t lint", "mix credo", "php-cs-fixer fix --dry-run", "tox -e lint",
  ])("%s", (c) => expect(status(c, "ci_runs_lint")).toBe("PASS"));
  it.each(["echo eslint", "npm i eslint", "brew install swiftlint", "ruff format .", "rustup component add clippy", "npx commitlint --from HEAD~1", "npm run build"])("not %s", (c) => expect(status(c, "ci_runs_lint")).toBe("WARN"));
  it("reads lint actions, and not the ones that only set a tool up", () => {
    const s = (uses: string) => check(snap({ [WF]: flow(`      - uses: ${uses}`) }), "ci_runs_lint").status;
    for (const a of ["golangci/golangci-lint-action@v6", "norio-nomura/action-swiftlint@3.2.1", "super-linter/super-linter@v7", "astral-sh/ruff-action@v3", "reviewdog/action-eslint@v1", "pre-commit/action@v3.0.1", "aglipanci/laravel-pint-action@v2"]) expect(s(a), a).toBe("PASS");
    for (const a of ["biomejs/setup-biome@v2", "wagoid/commitlint-github-action@v6", "reviewdog/action-actionlint@v1"]) expect(s(a), a).toBe("WARN");
  });
});

describe("ci_dependency_cache", () => {
  const s = (step: string, pkg?: string) => check(snap({ [WF]: flow(step), ...(pkg ? { "package.json": pkg } : {}) }), "ci_dependency_cache").status;
  const withInput = (uses: string, input: string) => `      - uses: ${uses}\n        with:\n          ${input}`;
  it("reads each setup action's own switch", () => {
    for (const step of [
      withInput("subosito/flutter-action@v2", "cache: true"), withInput("actions/setup-python@v5", "cache: poetry"), withInput("actions/setup-java@v4", "cache: 'sbt'"),
      withInput("actions/setup-node@v4", "cache: npm"), withInput("astral-sh/setup-uv@v3", "enable-cache: true"), withInput("ruby/setup-ruby@v1", "bundler-cache: true"),
      "      - uses: actions/setup-go@v5", "      - uses: julia-actions/cache@v2", "      - uses: Swatinem/rust-cache@v2", "      - uses: gradle/actions/setup-gradle@v4",
      withInput("pnpm/action-setup@v4", "cache: true"), withInput("actions/setup-node@v4", "cache: ${{ inputs.manager }}"),
    ]) expect(s(step), step).toBe("PASS");
    expect(s("      - uses: actions/setup-node@v5", '{"packageManager":"pnpm@10.0.0"}')).toBe("PASS");
    expect(s(`      - uses: actions/setup-node@${"a".repeat(40)} # v5.0.0`, '{"packageManager":"pnpm@10.0.0"}')).toBe("PASS");
  });
  it("still warns when nothing is kept", () => {
    for (const step of [
      "      - uses: subosito/flutter-action@v2", withInput("subosito/flutter-action@v2", "cache: false"), "      - uses: actions/setup-java@v4", "      - uses: actions/setup-python@v5",
      "      - uses: actions/setup-node@v4", withInput("actions/setup-go@v5", "cache: false"), "      - uses: actions/setup-go@v3", withInput("gradle/actions/setup-gradle@v4", "cache-disabled: true"),
    ]) expect(s(step), step).toBe("WARN");
    expect(s("      - uses: actions/setup-node@v5", "{}")).toBe("WARN");
    expect(s("      - uses: actions/setup-node@v6", '{"packageManager":"pnpm@10.0.0"}')).toBe("WARN");
  });
});

describe("CI outside GitHub Actions", () => {
  const input = (paths: string[] | null, rootNames?: string[]): RepoBasicsInput => ({ rootNames: rootNames ?? [...new Set((paths ?? []).map((p) => p.split("/")[0].toLowerCase()))], paths, truncated: false });
  it("is recognised by its file", () => {
    for (const p of [
      "ci_scripts/ci_post_clone.sh", "ios/ci_scripts/ci_pre_xcodebuild.sh", "bitrise.yml", "codemagic.yaml", ".circleci/config.yml", ".gitlab-ci.yml", "bitbucket-pipelines.yml",
      "azure-pipelines.yml", "azure-pipelines-pr.yml", ".azure-pipelines/ci.yml", ".azuredevops/build.yml", "Jenkinsfile", "ci/Jenkinsfile", "Jenkinsfile.release", ".buildkite/pipeline.yml", ".drone.yml", ".teamcity/settings.kts",
    ]) expect(detectCi(input([p])).state, p).toBe("present");
  });
  it("is not claimed from a look-alike", () => {
    for (const p of ["ci_scripts/readme.md", "docs/ci_scripts.md", "src/jenkinsfile-parser.ts", "vendor/x/.gitlab-ci.yml", "node_modules/x/azure-pipelines.yml"]) expect(detectCi(input([p])).state, p).toBe("absent");
    // The tree was not read and the project could hold ci_scripts one folder down.
    expect(detectCi(input(null, ["shop.xcodeproj", "shop"])).state).toBe("unknown");
  });
  it("answers yes from a file it has read, and never no", () => {
    const yes = (path: string, text: string) => check(snap({ [path]: text }), "ci_runs_tests").status;
    expect(yes(".gitlab-ci.yml", "test:\n  stage: test\n  script:\n    - npm ci\n    - npm test\n")).toBe("PASS");
    expect(yes("codemagic.yaml", "workflows:\n  ios:\n    scripts:\n      - name: Test\n        script: flutter test\n")).toBe("PASS");
    expect(yes("bitrise.yml", "workflows:\n  primary:\n    steps:\n    - xcode-test@5: {}\n")).toBe("PASS");
    expect(yes("Jenkinsfile", "pipeline {\n  stages { stage('Test') {\n    steps {\n      sh './gradlew test'\n    } } }\n}")).toBe("PASS");
    expect(yes(".gitlab-ci.yml", "test:\n  stage: test\n  script:\n    - npm run build\n")).toBe("INCONCLUSIVE");
  });
  it("says Xcode Cloud's workflow is somewhere else, with or without Actions beside it", () => {
    const cloud = check(snap({}, ["ci_scripts/ci_post_clone.sh"]), "ci_runs_tests");
    expect(cloud.status).toBe("INCONCLUSIVE");
    expect(cloud.detail).toContain("App Store Connect");
    expect(check(snap({ [WF]: run("npm run build") }, ["ci_scripts/ci_post_clone.sh"]), "ci_runs_lint").status).toBe("INCONCLUSIVE");
    // The rest of the family still has nothing to say.
    expect(check(snap({}, ["ci_scripts/ci_post_clone.sh"]), "ci_token_permissions").status).toBe("SKIPPED");
  });
});

describe("the readers themselves", () => {
  it("split shell into commands", () => {
    expect(shellCommands(`A=1 npm test 2>&1 | tee log && echo "a; b" # npm test\ndon't`)).toEqual([["A=1", "npm", "test", "2>&1"], ["tee", "log"], ["echo", "a; b"], ["don't"]]);
  });
  it("read names", () => {
    for (const n of ["test", "test:unit", "ci-tests", "unitTests", "e2e"]) expect(isTestTask(n), n).toBe(true);
    for (const n of ["latest", "test:lint-only", "contest", "attest", "test-types", "build"]) expect(isTestTask(n), n).toBe(false);
  });
  it("stay fast on hostile input", () => {
    const started = performance.now();
    for (const t of ["'".repeat(200_000), '"'.repeat(199_999), "npm ".repeat(50_000), "<<A\n".repeat(50_000), "steps:\n- ".repeat(30_000), " ".repeat(200_000), "a/".repeat(100_000), "a(".repeat(100_000)]) {
      status(t, "ci_runs_tests");
      check(snap({ [WF]: t }), "ci_dependency_cache");
      check(snap({ ".gitlab-ci.yml": t }), "ci_runs_tests");
    }
    expect(performance.now() - started).toBeLessThan(8_000);
  });
});
