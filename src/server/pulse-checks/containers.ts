// ─────────────────────────────────────────────────────────────────────────────
// CONTAINER FAMILY — Dockerfile and Compose, read as configuration.
//
// WHY THIS EXISTS. A Dockerfile is the densest security configuration most
// projects own, and Pulse had no checks for it at all. It decides:
//
//   • what user the process runs as (the default is root, and root in a container
//     is root on the host the moment anything escapes or a volume is mounted);
//   • what ends up in the image — a `COPY . .` with no .dockerignore ships the
//     .git directory and any .env sitting in the working tree, and every layer is
//     independently extractable regardless of what a later `RUN rm` deletes;
//   • where the base image comes from, and whether it can change under you.
//
// Rules follow Docker's own Dockerfile best-practices guide and the container
// sections of the CIS Docker Benchmark. Citations per check live in
// docs/platform-check-sources.md.
//
// SHAPE-AGNOSTIC on purpose: a containerised Django service, Node API and Go
// binary have the same failure modes, and the file is read the same way for all
// of them. Every check SKIPs when there is no Dockerfile — a project that does not
// ship a container is not failing at containerisation.
// ─────────────────────────────────────────────────────────────────────────────

import { CATEGORIES } from "./categories";
import type { PulseScanCheckInput } from "@/types/pulse";
import { stripYamlComments } from "./ci-workflows";
import { isVendoredPath, type RepoSnapshot } from "./native-mobile";

const MAX_QUOTED = 4;

export interface Dockerfile {
  path: string;
  text: string;
  /** Instruction lines with continuations joined, comments stripped. */
  lines: string[];
}

/** Join `\`-continued lines and drop comments, so one instruction is one entry. */
export function dockerInstructions(text: string): string[] {
  const out: string[] = [];
  let buffer = "";
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^\s+/, "");
    if (line.startsWith("#")) continue;
    if (line.trim() === "" && buffer === "") continue;
    if (line.endsWith("\\")) {
      buffer += line.slice(0, -1).trimEnd() + " ";
      continue;
    }
    out.push((buffer + line).trim());
    buffer = "";
  }
  if (buffer.trim()) out.push(buffer.trim());
  return out.filter(Boolean);
}

export function dockerfiles(snapshot: RepoSnapshot): Dockerfile[] {
  const out: Dockerfile[] = [];
  for (const [path, text] of snapshot.files) {
    const base = path.split("/").pop() ?? "";
    // `Dockerfile.dockerignore` is a per-Dockerfile ignore file, not a build definition.
    if ((/^Dockerfile(\.[\w.-]+)?$/i.test(base) && !/\.dockerignore$/i.test(base)) || /\.dockerfile$/i.test(base)) {
      out.push({ path, text, lines: dockerInstructions(text) });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export function composeFiles(snapshot: RepoSnapshot): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const [path, text] of snapshot.files) {
    const base = path.split("/").pop() ?? "";
    if (/^(docker-)?compose(\.[\w.-]+)?\.ya?ml$/i.test(base)) out.push({ path, text });
  }
  return out;
}

/** Instructions of a given type, e.g. FROM / USER / RUN. */
function instr(df: Dockerfile, keyword: string): string[] {
  const re = new RegExp(`^${keyword}\\s+(.*)$`, "i");
  return df.lines.map((l) => re.exec(l)?.[1]?.trim()).filter((v): v is string => Boolean(v));
}

/**
 * The FINAL stage's instructions.
 *
 * ⚠️ Load-bearing for every runtime check here. A multi-stage build routinely runs
 * as root, installs compilers and pulls in secrets in an EARLY stage — none of
 * which ships. Grading the whole file treats a correct multi-stage build as a
 * failure, which is the fastest way to make a container family worthless.
 */
export function finalStage(df: Dockerfile): string[] {
  const fromIndexes = df.lines.map((l, i) => (/^FROM\s/i.test(l) ? i : -1)).filter((i) => i >= 0);
  if (fromIndexes.length === 0) return df.lines;
  return df.lines.slice(fromIndexes[fromIndexes.length - 1]);
}

/**
 * Lines that end up in the SHIPPED image: the final stage plus every earlier stage it
 * inherits from via `FROM <stage-alias>`. Discarded builder stages are excluded: their
 * ENV/ARG values are not in the final image's metadata. Global ARGs before the first
 * FROM are KEPT (conservatively): any stage can redeclare one with a bare `ARG NAME`,
 * which inherits the literal default into that stage's build history.
 */
export function shippedLines(df: Dockerfile): string[] {
  const preamble: string[] = [];
  const stages: { name?: string; base: string; lines: string[] }[] = [];
  for (const l of df.lines) {
    const m = /^FROM\s+(.*)$/i.exec(l);
    if (m) {
      const parts = m[1].split(/\s+/).filter((p) => !p.startsWith("--"));
      const name = /^as$/i.test(parts[1] ?? "") ? parts[2]?.toLowerCase() : undefined;
      stages.push({ name, base: (parts[0] ?? "").toLowerCase(), lines: [l] });
    } else if (stages.length > 0) {
      stages[stages.length - 1].lines.push(l);
    } else {
      preamble.push(l);
    }
  }
  if (stages.length === 0) return df.lines;
  const out: string[] = [];
  const seen = new Set<number>();
  let i = stages.length - 1;
  while (i >= 0 && !seen.has(i)) {
    seen.add(i);
    out.unshift(...stages[i].lines);
    const cur = i;
    const base = stages[cur].base;
    i = stages.findIndex((s, j) => j < cur && s.name === base);
  }
  return [...preamble, ...out];
}

/** Does the shipped image run as a non-root user? */
export function runsAsNonRoot(df: Dockerfile): boolean {
  return nonRootVerdict(df).verdict === "nonroot";
}

/**
 * Official images whose default user is root. Docker's own library images run as
 * root unless the Dockerfile says otherwise (node and python ship a spare user but
 * never switch to it), so no USER on top of one of these is root, observed.
 */
const ROOT_DEFAULT_LIBRARY = new Set([
  "alpine", "ubuntu", "debian", "busybox", "centos", "fedora", "rockylinux", "almalinux", "amazonlinux",
  "oraclelinux", "archlinux", "node", "python", "pypy", "ruby", "golang", "rust", "php", "openjdk",
  "eclipse-temurin", "amazoncorretto", "ibmjava", "ibm-semeru-runtimes", "maven", "gradle", "elixir", "erlang",
  "haskell", "perl", "julia", "swift", "dart", "gcc", "clojure", "nginx", "httpd", "caddy", "tomcat", "buildpack-deps",
]);

/** A VS Code / Codespaces dev container: an editor environment, not a deployed image. */
export function isDevContainerPath(path: string): boolean {
  return /(?:^|\/)\.devcontainer\//.test(path);
}

export type NonRootVerdict = { verdict: "nonroot" | "root" | "unknown"; reason: string };

/**
 * Who the shipped image runs as.
 *
 * A USER in the final stage, or in a stage it inherits from (`FROM builder`), decides
 * it. With no USER at all the answer is the base image's default user, which Pulse
 * only knows for some images: official library images and distroless default to root;
 * distroless `:nonroot`, Chainguard and Bitnami images default to an unprivileged
 * account. Anything else is "unknown", never assumed to be root. The withheld version
 * of this check failed `distroless/…:nonroot` images for running as root.
 */
export function nonRootVerdict(df: Dockerfile): NonRootVerdict {
  const shipped = shippedLines(df);
  const users = shipped
    .map((l) => /^USER\s+(.+)$/i.exec(l)?.[1]?.trim())
    .filter((v): v is string => Boolean(v));
  if (users.length > 0) {
    const last = users[users.length - 1].split(":")[0].trim();
    return last === "root" || last === "0"
      ? { verdict: "root", reason: `the last USER is ${last}` }
      : { verdict: "nonroot", reason: `USER ${last}` };
  }
  // The first FROM of the shipped chain is the registry image everything else builds on.
  const from = shipped.find((l) => /^FROM\s/i.test(l)) ?? "";
  const ref = (from.replace(/^FROM\s+/i, "").split(/\s+/).filter((p) => !p.startsWith("--"))[0] ?? "").toLowerCase();
  const withoutDigest = ref.split("@")[0];
  const tagAt = withoutDigest.lastIndexOf(":");
  const hasTag = tagAt > withoutDigest.lastIndexOf("/");
  const name = hasTag ? withoutDigest.slice(0, tagAt) : withoutDigest;
  const tag = hasTag ? withoutDigest.slice(tagAt + 1) : "";
  const dropsAtStart = shipped.some((l) =>
    /^(?:ENTRYPOINT|CMD|RUN)\s.*\b(?:gosu|su-exec|setpriv|runuser|chpst\s+-u)\b/i.test(l),
  );
  const nonRootBase =
    /(?:^|-)nonroot$/.test(tag) ||
    (/(?:^|\/)chainguard\//.test(name) && !/-dev$/.test(tag)) ||
    /^(?:docker\.io\/)?bitnami\//.test(name);
  if (nonRootBase) return { verdict: "nonroot", reason: `the base image ${ref} runs as an unprivileged user by default` };
  const library = name.replace(/^(?:docker\.io\/)?(?:library\/)?/, "");
  const rootBase =
    (!library.includes("/") && ROOT_DEFAULT_LIBRARY.has(library)) ||
    /^gcr\.io\/distroless\//.test(name) ||
    /^mcr\.microsoft\.com\/dotnet\//.test(name);
  if (rootBase && !dropsAtStart) return { verdict: "root", reason: `no USER is set and ${ref} runs as root by default` };
  return {
    verdict: "unknown",
    reason: dropsAtStart
      ? "no USER is set, but the start command drops privileges (gosu, su-exec or similar), which Pulse cannot follow"
      : `no USER is set, and the default user of ${ref || "the base image"} is not one Pulse knows`,
  };
}

/**
 * Does an image reference end in a tag: `:` then one or more of `[\w.-]` or a build argument
 * (`$VAR`, `${VAR}`)? The same answer as `/:(?:[\w.-]|\$\{?\w+\}?)+$/`, read in one pass: that
 * regex backtracked exponentially on a long `:$a$a$a…!` in a scanned Dockerfile (§435). Only the
 * last `:` can start a tag, because `:` is not a tag character.
 */
export function hasImageTag(ref: string): boolean {
  const colon = ref.lastIndexOf(":");
  if (colon === -1 || colon === ref.length - 1) return false;
  const word = /\w/;
  let i = colon + 1;
  while (i < ref.length) {
    const c = ref[i];
    if (word.test(c) || c === "." || c === "-") {
      i++;
      continue;
    }
    if (c !== "$") return false;
    i++;
    if (ref[i] === "{") i++;
    const start = i;
    while (i < ref.length && word.test(ref[i])) i++;
    if (i === start) return false;
    if (ref[i] === "}") i++;
  }
  return true;
}

/** The registry image the shipped stages are built on, with global `ARG X=default` values filled in. */
function shippedBase(df: Dockerfile): string {
  const shipped = shippedLines(df);
  const from = shipped.find((l) => /^FROM\s/i.test(l)) ?? "";
  const ref = from.replace(/^FROM\s+/i, "").split(/\s+/).filter((p) => !p.startsWith("--"))[0] ?? "";
  const defaults = new Map<string, string>();
  for (const l of df.lines) {
    if (/^FROM\s/i.test(l)) break;
    const m = /^ARG\s+(\w+)=["']?([^"'\s]+)/i.exec(l);
    if (m) defaults.set(m[1], m[2]);
  }
  return ref.replace(/\$\{(\w+)(?::-([^}]*))?\}|\$(\w+)/g, (whole, a: string, fallback: string, b: string) => defaults.get(a ?? b) ?? fallback ?? whole);
}

/** Docker library images whose default tag is a full Debian or Ubuntu userland with a smaller variant. */
const FULL_BY_DEFAULT = new Set([
  "node", "python", "pypy", "ruby", "golang", "rust", "php", "openjdk", "eclipse-temurin", "amazoncorretto", "maven",
  "gradle", "elixir", "erlang", "perl", "gcc", "buildpack-deps", "swift", "dart", "haskell", "julia", "clojure",
  "centos", "fedora", "amazonlinux", "oraclelinux", "rockylinux", "almalinux", "tomcat",
]);
/** Images already built on a slim base, or that are one. */
const SMALL_BY_DEFAULT = new Set([
  "scratch", "alpine", "busybox", "debian-slim", "nginx", "httpd", "haproxy", "memcached", "redis", "valkey", "postgres", "caddy", "traefik",
]);

function baseSize(ref: string): "small" | "full" | "unknown" {
  const image = ref.toLowerCase().split("@")[0];
  const tagAt = image.lastIndexOf(":");
  const hasTag = tagAt > image.lastIndexOf("/");
  const name = (hasTag ? image.slice(0, tagAt) : image).replace(/^(?:docker\.io\/)?(?:library\/)?/, "");
  const tag = hasTag ? image.slice(tagAt + 1) : "";
  if (/(?:^|[-.])(?:alpine|slim|distroless|chiseled|nanoserver|musl|micro|minimal|jre)/.test(tag)) return "small";
  if (/distroless|(?:^|\/)chainguard\/|\/ubi\d*(?:\/ubi)?-?(?:micro|minimal)|(?:^|[-/])(?:slim|alpine|micro|minimal)$/.test(name)) return "small";
  if (SMALL_BY_DEFAULT.has(name)) return "small";
  if (/^mcr\.microsoft\.com\/dotnet\/(?:aspnet|runtime|runtime-deps)$/.test(name)) return "small";
  if (name.includes("$") || tag.includes("$")) return "unknown";
  if (/^mcr\.microsoft\.com\/dotnet\/sdk$/.test(name)) return "full";
  if (FULL_BY_DEFAULT.has(name)) return "full";
  return name === "debian" || name === "ubuntu" ? "full" : "unknown";
}

/** Does this ignore file keep `target` out of the build context? Last matching line wins,
 *  as in Docker, so an allow-list (`*` then `!src`) counts. */
function ignoresPath(text: string, target: ".git" | ".env"): boolean {
  let ignored = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const negated = line.startsWith("!");
    const pattern = line.replace(/^!/, "").trim().replace(/^\/|^\.\/|\/(?:\*\*?)?$/g, "").replace(/^\*\*\//, "");
    const hit = pattern === "*" || pattern === "**" || pattern === "." || pattern === ".*" || pattern === target ||
      (target === ".env" && /^\*?\.env\*{0,2}$/.test(pattern));
    if (hit) ignored = !negated;
  }
  return ignored;
}

/** `COPY . .`, whatever flags come first. `COPY --from=` copies out of another stage, not the repository. */
function copiesWholeContext(line: string): boolean {
  const m = /^(?:COPY|ADD)\s+((?:--\S+\s+)*)(.*)$/i.exec(line);
  if (!m || /--from=/i.test(m[1])) return false;
  return /^(?:\[\s*)?["']?\.\/?["']?[\s,]/.test(m[2]);
}

function quote(items: string[]): string {
  const shown = [...new Set(items)].slice(0, MAX_QUOTED);
  const more = new Set(items).size - shown.length;
  return shown.join(", ") + (more > 0 ? `, +${more} more` : "");
}

/** A name like a secret whose value is not one: a path to it, its lifetime, a size limit or a switch. */
function isSecretMetadata(key: string, value: string): boolean {
  if (/_(?:FILE|PATH|DIR|NAME|HEADER|TYPE|URL|ALGORITHM|ALG)$/i.test(key)) return true;
  if (/^(?:true|false|enabled?|disabled?|required|optional|always|never)$/i.test(value)) return true;
  // A count or a duration, only where the name says it is one: `MYSQL_PASSWORD: 12345678` is a password.
  return (
    /TOKENS|TTL|EXPIR|LIFETIME|LIMIT|LENGTH|TIMEOUT|DURATION|MAX_AGE|INTERVAL|ROUNDS|_(?:DAYS|HOURS|MINUTES|SECONDS)$/i.test(key) &&
    /^\d+(?:ms|[smhdw])?$/i.test(value)
  );
}

/** Host paths a Compose service mounts that hold the host's own files. Only `source:target` and the
 *  long form's `source:` name a host path; `- /var/lib/mysql` alone is an anonymous volume. */
function sensitiveHostMounts(body: string): string[] {
  const SENSITIVE = /^\/(?:$|etc(?:\/|$)|root(?:\/|$)|home(?:\/|$)|var\/lib(?:\/|$))/;
  // Mounting the clock's settings is how a container is given the host's time zone.
  const HARMLESS = /^\/etc\/(?:localtime|timezone)$/;
  const sources = [
    ...[...body.matchAll(/^[ \t]*-[ \t]*["']?(\/[^:\s"']*):\/[^\s"']*/gm)].map((m) => m[1]),
    ...[...body.matchAll(/^[ \t]*(?:-[ \t]*)?source:[ \t]*["']?(\/[^\s"']*)/gm)].map((m) => m[1]),
  ];
  return [...new Set(sources)].filter((s) => SENSITIVE.test(s) && !HARMLESS.test(s));
}

const CATALOGUE: [string, string][] = [
  ["docker_nonroot_user", "The container does not run as root"],
  ["docker_base_image_pinned", "Base images are pinned to a digest or explicit version"],
  ["docker_base_image_latest", "No base image tracks :latest"],
  ["docker_multistage_build", "Build tooling is not shipped in the runtime image"],
  ["docker_dockerignore", "A .dockerignore keeps secrets and git history out of the image"],
  ["docker_no_secrets_in_env", "No credential is baked into an image layer"],
  ["docker_no_copy_env_file", "No .env file is copied into the image"],
  ["docker_healthcheck", "The image declares a HEALTHCHECK"],
  ["docker_no_apt_upgrade", "The build does not run a distribution-wide upgrade"],
  ["docker_apt_cleanup", "Package manager caches are removed in the same layer"],
  ["docker_pinned_packages", "Installed packages are version-pinned"],
  ["docker_no_curl_pipe_sh", "The build does not pipe a remote script into a shell"],
  ["docker_no_add_remote", "ADD is not used to fetch remote URLs"],
  ["docker_exec_form_entrypoint", "ENTRYPOINT/CMD use exec form so signals reach the process"],
  ["docker_no_sudo", "The image does not install sudo"],
  ["docker_workdir_set", "A WORKDIR is set rather than relying on /"],
  ["docker_expose_documented", "The image documents the port it listens on"],
  ["docker_no_ssh_daemon", "No SSH daemon is installed in the image"],
  ["docker_slim_base", "The base image is a slim or distroless variant"],
  ["compose_no_privileged", "No Compose service runs privileged"],
  ["compose_no_host_network", "No Compose service joins the host network namespace"],
  ["compose_no_docker_socket", "No Compose service mounts the Docker socket"],
  ["compose_no_plaintext_secrets", "Compose does not carry literal credentials"],
  ["compose_restart_policy", "Compose services declare a restart policy"],
  ["compose_no_host_root_mount", "No Compose service bind-mounts a sensitive host path"],
  ["compose_pinned_images", "Compose services pin their image versions"],
];

export const CONTAINER_CHECK_KEYS: string[] = CATALOGUE.map(([k]) => k);

export function evaluateContainerChecks(snapshot: RepoSnapshot): PulseScanCheckInput[] {
  const allDfs = dockerfiles(snapshot);
  // A dev container (.devcontainer/) is an editor environment, never deployed, and is meant to
  // hold build tools and run as root. Only its secrets are graded.
  const dfs = allDfs.filter((d) => !isDevContainerPath(d.path));
  const composes = composeFiles(snapshot);
  // Container files present in the tree but NOT read (the config sample is capped at
  // CONFIG_CAP in tree order). A verdict about ABSENCE drawn from the files we did read
  // cannot speak for these — supabase's docker/ compose stack sits past the cap.
  const isDockerfileName = (b: string) => /^Dockerfile(\.[\w.-]+)?$/i.test(b) || /\.dockerfile$/i.test(b);
  const isComposeName = (b: string) => /^(docker-)?compose(\.[\w.-]+)?\.ya?ml$/i.test(b);
  const unreadOf = (pred: (b: string) => boolean) =>
    snapshot.paths.filter((p) => pred(p.split("/").pop() ?? "") && !snapshot.files.has(p) && !isVendoredPath(p));
  const unreadDockerfiles = unreadOf(isDockerfileName);
  const unreadComposes = unreadOf(isComposeName);
  const checks: PulseScanCheckInput[] = [];

  const add = (
    checkKey: string,
    label: string,
    status: PulseScanCheckInput["status"],
    detail: string,
    evidence?: string,
  ) => {
    checks.push({
      category: CATEGORIES.BUILD_PIPELINE,
      checkKey,
      label,
      status,
      // An INCONCLUSIVE verdict here means unread files could not be checked: the
      // result is not established, so it is never reported as HIGH confidence.
      confidence: status === "INCONCLUSIVE" ? "LOW" : "HIGH",
      detail,
      ...(evidence ? { evidence } : {}),
    });
  };

  const skipAll = (keys: string[], reason: string) => {
    for (const [key, label] of CATALOGUE) {
      if (keys.includes(key)) add(key, label, "SKIPPED", reason);
    }
  };

  const dockerKeys = CATALOGUE.filter(([k]) => k.startsWith("docker_")).map(([k]) => k);
  const composeKeys = CATALOGUE.filter(([k]) => k.startsWith("compose_")).map(([k]) => k);

  // Graded for every Dockerfile, dev containers included: a credential written into one is
  // committed whether or not the image is ever deployed.
  const gradeImageSecrets = () => {
    const everyLine = allDfs.flatMap((d) => d.lines);
    // 6/7. Secrets in the image.
    const secretEnv = allDfs.flatMap((d) => shippedLines(d)).filter((l) =>
      /^(ENV|ARG)\s+\w*(SECRET|PASSWORD|TOKEN|API_?KEY|PRIVATE_KEY|CREDENTIAL)\w*\s*[= ]\s*\S/i.test(l),
    );
    const isLiteralSecret = (l: string) => !/\$\{?\w+\}?\s*$/.test(l) && !/(=|\s)(""|''|<|\$)/.test(l);
    const realSecretEnv = secretEnv.filter(isLiteralSecret);
    // A literal credential in a discarded build stage is not in the shipped image's
    // metadata — but it is still committed to the repository, and it is in any builder
    // image that is cached or pushed. That is a WARN, never a PASS that claims no
    // literal credential exists.
    const builderSecretEnv =
      realSecretEnv.length > 0
        ? []
        : everyLine.filter(
            (l) =>
              /^(ENV|ARG)\s+\w*(SECRET|PASSWORD|TOKEN|API_?KEY|PRIVATE_KEY|CREDENTIAL)\w*\s*[= ]\s*\S/i.test(l) &&
              isLiteralSecret(l) &&
              // A build-stage placeholder (`ARG NEXTAUTH_SECRET=secret`, so `next build` can run) is
              // not a credential.
              !/[= ]["']?(secret|password|passw0rd|changeme|change_?me|example|dummy|placeholder|test|testing|default|x{3,}|\*+)["']?$/i.test(
                l,
              ),
          );
    add(
      "docker_no_secrets_in_env",
      "No credential is baked into an image layer",
      realSecretEnv.length > 0 ? "FAIL" : builderSecretEnv.length > 0 ? "WARN" : "PASS",
      realSecretEnv.length > 0
        ? `${quote(realSecretEnv)} set a credential as a literal in the Dockerfile. Every ENV and ARG value is stored ` +
          "in the image metadata and is readable by anyone who can pull the image, with `docker history` — including " +
          "from a registry the image was later pushed to. Rotate the value; removing the line does not un-publish it."
        : builderSecretEnv.length > 0
          ? `${quote(builderSecretEnv)} set a credential as a literal in a build stage that is not part of the final ` +
            "image, so it is not in the shipped image's metadata. It is still committed to the repository and its " +
            "history, and it is in any builder image that is cached or pushed. Pass it as a build secret " +
            "(`RUN --mount=type=secret`) and rotate the value."
          : "No ENV or ARG instruction assigns a literal credential. Values supplied at runtime or left as build args " +
            "with no default are not baked into the image.",
      (realSecretEnv.length > 0 ? realSecretEnv : builderSecretEnv).slice(0, MAX_QUOTED).join(" | ") || undefined,
    );
    const copiesEnvFile = everyLine.filter((l) => /^(COPY|ADD)\s+[^\s]*\.env(\.\w+)?\s/i.test(l));
    add(
      "docker_no_copy_env_file",
      "No .env file is copied into the image",
      copiesEnvFile.length === 0 ? "PASS" : "FAIL",
      copiesEnvFile.length === 0
        ? "No instruction copies a .env file into the image."
        : `${quote(copiesEnvFile)} copy a .env file into the image, so the file — and every credential in it — is a ` +
          "permanent, extractable layer. Supply configuration at runtime with `--env-file`, a secret manager, or the " +
          "orchestrator's own secret mechanism.",
    );
  };

  if (allDfs.length === 0) {
    skipAll(
      dockerKeys,
      "No Dockerfile was found in this repository, so the container family did not run. A project that deploys " +
        "without containers (a static site, a managed platform build, a mobile app) is not failing these checks — " +
        "they did not apply.",
    );
  } else if (dfs.length === 0) {
    gradeImageSecrets();
    skipAll(
      dockerKeys.filter((k) => k !== "docker_no_secrets_in_env" && k !== "docker_no_copy_env_file"),
      "The only Dockerfiles in this repository define a development container (.devcontainer/), which is an editor " +
        "environment rather than a deployed image, so this does not apply.",
    );
  } else {
    const allLines = dfs.flatMap((d) => d.lines);
    const name = (p: string) => p;

    // 1. Root user, the single highest-value container finding. Who the process runs
    // as comes from USER, or failing that from the base image's own default user.
    const verdicts = dfs.map((d) => ({ d, v: nonRootVerdict(d) }));
    const rootImages = verdicts.filter((x) => x.v.verdict === "root");
    const unknownImages = verdicts.filter((x) => x.v.verdict === "unknown");
    add(
      "docker_nonroot_user",
      "The container does not run as root",
      rootImages.length > 0
        ? "FAIL"
        : unknownImages.length > 0 || unreadDockerfiles.length > 0
          ? "INCONCLUSIVE"
          : "PASS",
      rootImages.length > 0
        ? `${quote(rootImages.map((x) => `${name(x.d.path)} (${x.v.reason})`))}, so the process runs as root. Root ` +
          "in a container maps to root on the host for anything shared with it: a bind-mounted directory is written " +
          "as root, and any container escape starts from uid 0 rather than from an unprivileged account. Add a " +
          "`USER app` (with a matching adduser) to the final stage. Only the shipped stages are graded, so a " +
          "multi-stage build that compiles as root is unaffected."
        : unknownImages.length > 0
          ? `${quote(unknownImages.map((x) => `${name(x.d.path)}: ${x.v.reason}`))}. Whether the process runs as root ` +
            "depends on that image's default user, so this is not established. Setting `USER` explicitly in the final " +
            "stage makes it certain."
          : unreadDockerfiles.length > 0
            ? `Every Dockerfile read runs as a non-root user, but ${unreadDockerfiles.length} more in the repository ` +
              "were not read, so this is not established for all of them."
            : "Every image runs as a non-root user, set by USER or by a base image that defaults to an unprivileged " +
              "account, so the application process has no more privilege inside the container than it needs.",
    );

    // 2/3. Base image provenance.
    // `FROM [--platform=…] <image> [AS <name>]`. Skip --flags, and skip references to an
    // earlier stage or to scratch: those are not registry images and carry no tag.
    const froms = dfs.flatMap((d) => {
      const stageNames = new Set<string>();
      const refs: { file: string; ref: string }[] = [];
      for (const f of instr(d, "FROM")) {
        const parts = f.split(/\s+/).filter((p) => !p.startsWith("--"));
        const ref = parts[0] ?? "";
        const isStage = stageNames.has(ref.toLowerCase()) || /^scratch$/i.test(ref);
        if (/^as$/i.test(parts[1] ?? "") && parts[2]) stageNames.add(parts[2].toLowerCase());
        if (ref && !isStage) refs.push({ file: d.path, ref });
      }
      return refs;
    });
    // A tag may contain "-" (`node:20-slim`, `python:3.12-bookworm`); without it in the
    // class every variant tag read as "no tag". A registry port (`host:5000/img`) still
    // does not count, because "/" is outside the class.
    // A tag built from a build argument (`java:0-${VARIANT}`, `node:$NODE_VERSION`) is a
    // tag: the build pins it, Pulse just cannot see the value.
    const unpinned = froms.filter(
      (f) => !/@sha256:[0-9a-f]{64}/i.test(f.ref) && !hasImageTag(f.ref),
    );
    const latest = froms.filter((f) => /:latest$/i.test(f.ref) || !/[:@]/.test(f.ref));
    add(
      "docker_base_image_pinned",
      "Base images are pinned to a digest or explicit version",
      unpinned.length === 0 ? "PASS" : "WARN",
      unpinned.length === 0
        ? "Every FROM names an explicit tag or digest, so the base is at least nominally reproducible."
        : `${quote(unpinned.map((f) => f.ref))} are referenced with no tag or digest. The build resolves to whatever ` +
          "the registry currently serves, so two builds of the same commit can produce different images — including " +
          "different OS packages and a different set of known vulnerabilities.",
    );
    add(
      "docker_base_image_latest",
      "No base image tracks :latest",
      latest.length === 0 ? "PASS" : "WARN",
      latest.length === 0
        ? "No base image tracks the :latest tag."
        : `${quote(latest.map((f) => f.ref))} track :latest. That tag moves whenever the publisher pushes, so a ` +
          "rebuild can pick up a new major version of the runtime with no change on your side — the classic cause " +
          "of 'it built fine last week'.",
    );

    // 4. Multi-stage.
    const singleStageWithBuildTools = dfs.filter((d) => {
      const stages = d.lines.filter((l) => /^FROM\s/i.test(l)).length;
      const buildsHere = /\b(npm\s+(ci|install)|yarn\s+install|pip\s+install|go\s+build|mvn\s+package|gradle\s+build|cargo\s+build|make\b)/i.test(
        d.lines.join("\n"),
      );
      return stages <= 1 && buildsHere;
    });
    add(
      "docker_multistage_build",
      "Build tooling is not shipped in the runtime image",
      dfs.every((d) => d.lines.filter((l) => /^FROM\s/i.test(l)).length > 1)
        ? "PASS"
        : singleStageWithBuildTools.length > 0
          ? "WARN"
          : "PASS",
      singleStageWithBuildTools.length === 0
        ? "Images either use a multi-stage build or install no build toolchain, so compilers, dev dependencies and " +
          "package caches are not shipped to production."
        : `${quote(singleStageWithBuildTools.map((d) => d.path))} install dependencies or build in a single stage, ` +
          "so the image that ships is the one the build ran in. Anything the build needed and did not remove in the " +
          "same RUN — compilers, headers, dev dependencies, package caches — ships to production, which enlarges " +
          "both the image and the set of things an attacker can use once inside it. A multi-stage build copies only " +
          "the output into a clean runtime stage.",
    );

    // 5. .dockerignore.
    // Docker reads `<Dockerfile>.dockerignore` first and the one at the build context's root otherwise.
    const isIgnoreFile = (p: string) => /(?:^|\/|\.)dockerignore$/i.test(p) && !isVendoredPath(p);
    const ignoreFiles = [...snapshot.files].filter(([p]) => isIgnoreFile(p));
    const unreadIgnore = snapshot.paths.some((p) => isIgnoreFile(p) && !snapshot.files.has(p));
    const copying = dfs.filter((d) => d.lines.some(copiesWholeContext));
    const copiesAll = copying.length > 0;
    const shipsCopy = copying.some((d) => shippedLines(d).some(copiesWholeContext));
    const hasIgnore = ignoreFiles.length > 0;
    const covers = (target: ".git" | ".env") => ignoreFiles.some(([, text]) => ignoresPath(text, target));
    const ignoresGit = covers(".git");
    const ignoresEnv = covers(".env");
    const ignoreOk = hasIgnore && ignoresGit && ignoresEnv;
    add(
      "docker_dockerignore",
      "A .dockerignore keeps secrets and git history out of the image",
      !copiesAll ? "SKIPPED" : ignoreOk ? "PASS" : unreadIgnore ? "INCONCLUSIVE" : "WARN",
      !copiesAll
        ? "No Dockerfile copies the whole working directory, so there is no blanket-copy risk for a .dockerignore " +
          "to mitigate."
        : ignoreOk
          ? "A .dockerignore is present and excludes both .git and .env files, so a `COPY . .` cannot carry history " +
            "or local secrets into the image."
          : unreadIgnore
            ? "The repository has a .dockerignore that was not read in this scan, so what `COPY . .` leaves out is not " +
              "established. Check that it lists `.git` and `.env*`."
            : !hasIgnore
              ? shipsCopy
                ? "A Dockerfile copies the entire working directory (`COPY . .`) and there is no .dockerignore. That " +
                  "ships the .git directory, which holds every version of every file ever committed, including any " +
                  "secret later removed, plus any .env, local database or editor state present at build time. Image " +
                  "layers are individually extractable, so deleting the files in a later RUN does not remove them."
                : "A build stage copies the entire working directory (`COPY . .`) and there is no .dockerignore. The " +
                  "final image only takes what is copied out of that stage, but .git and any local .env still go into " +
                  "the build cache and into any builder image that is pushed, and they slow every build."
              : `A .dockerignore exists but does not exclude ${[!ignoresGit && ".git", !ignoresEnv && ".env"]
                  .filter(Boolean)
                  .join(" or ")}. With a \`COPY . .\` those are copied into the ${shipsCopy ? "image" : "build stage"}.`,
    );

    gradeImageSecrets();

    // 8-19. Runtime + build hygiene.
    const missingHealth = dfs.filter((d) => !finalStage(d).some((l) => /^HEALTHCHECK\s/i.test(l)));
    const hasHealth = missingHealth.length === 0;
    add(
      "docker_healthcheck",
      "The image declares a HEALTHCHECK",
      hasHealth ? (unreadDockerfiles.length > 0 ? "INCONCLUSIVE" : "PASS") : "WARN",
      hasHealth
        ? unreadDockerfiles.length > 0
          ? `Every Dockerfile read declares a HEALTHCHECK, but ${unreadDockerfiles.length} more in the repository ` +
            "were not read in this scan's sample, so this cannot be confirmed for every image."
          : "Images declare a HEALTHCHECK, so the orchestrator can tell a running process from a working one."
        : `${quote(missingHealth.map((d) => d.path))} declare no HEALTHCHECK. Without one, a container counts as ` +
          "healthy the moment its process starts — " +
          "so an app that boots and then fails to connect to its database is left in the load-balancer pool serving " +
          "errors, and a rolling deploy of a broken build completes successfully.",
    );

    const distUpgrade = allLines.filter((l) => /^RUN\b.*\b(apt-get\s+(dist-)?upgrade|yum\s+update\s+-y\s*$|apk\s+upgrade)/i.test(l));
    add(
      "docker_no_apt_upgrade",
      "The build does not run a distribution-wide upgrade",
      distUpgrade.length === 0 ? "PASS" : "WARN",
      distUpgrade.length === 0
        ? "The build does not run a blanket distribution upgrade, so the base image's package set is what the " +
          "publisher tested."
        : "The build runs a distribution-wide upgrade. That makes the image non-reproducible — the same commit " +
          "produces different package versions on different days — and it is the wrong lever anyway: update the base " +
          "image tag instead, which is tested as a set.",
    );

    // Only layers of the shipped image: what a discarded build stage leaves behind never ships.
    const APT_INSTALL = /\bapt(?:-get)?\s+(?:-\S+\s+|\w+::\S+\s+)*install\b/i;
    const allAptRuns = allLines.filter((l) => /^RUN\b/i.test(l) && APT_INSTALL.test(l));
    const aptRuns = dfs.flatMap((d) => shippedLines(d)).filter((l) => /^RUN\b/i.test(l) && APT_INSTALL.test(l));
    // `--no-install-recommends` installs fewer packages; it does not remove the package lists.
    const aptCleaned = aptRuns.every((l) =>
      /\brm\s+(?:-\w+\s+)+(?:\S+\s+)*["']?\/var\/lib\/apt\b|\bapt(?:-get)?\s+distclean\b|--mount=\S*target=\/var\/lib\/apt\b/i.test(l),
    );
    add(
      "docker_apt_cleanup",
      "Package manager caches are removed in the same layer",
      aptRuns.length === 0 ? "SKIPPED" : aptCleaned ? "PASS" : "WARN",
      aptRuns.length === 0
        ? allAptRuns.length > 0
          ? "apt packages are only installed in a build stage that is discarded, so no apt cache ships."
          : "The build installs no apt packages, so there is no apt cache to clean."
        : aptCleaned
          ? "apt installs clean their package lists in the same RUN, so the cache does not persist as a layer."
          : "An apt-get install does not remove /var/lib/apt/lists in the same RUN instruction. Because each " +
            "instruction is its own layer, cleaning up in a later RUN leaves the cache in the image regardless — it " +
            "has to happen in the same command to have any effect on image size.",
    );

    const unpinnedPkgs = allLines.filter((l) =>
      /^RUN\b.*(apt-get\s+install|apk\s+add|yum\s+install)/i.test(l) && !/[\w-]+[=@][\d]/.test(l),
    );
    add(
      "docker_pinned_packages",
      "Installed packages are version-pinned",
      allAptRuns.length === 0 && unpinnedPkgs.length === 0 ? "SKIPPED" : unpinnedPkgs.length === 0 ? "PASS" : "WARN",
      unpinnedPkgs.length === 0
        ? "System packages are installed with explicit versions, or none are installed."
        : "System packages are installed without version pins, so the image contents depend on when it was built " +
          "rather than on what is in the repository. This is a reproducibility problem before it is a security one.",
    );

    const curlPipe = allLines.filter((l) => /^RUN\b.*(curl|wget)[^|]*\|\s*(sudo\s+)?(ba)?sh/i.test(l));
    add(
      "docker_no_curl_pipe_sh",
      "The build does not pipe a remote script into a shell",
      curlPipe.length === 0 ? "PASS" : "WARN",
      curlPipe.length === 0
        ? "No build step downloads a script and executes it directly."
        : `${quote(curlPipe)} fetch a remote script and pipe it straight into a shell. Whatever that URL serves at ` +
          "build time runs with full privileges inside the image, and it is never reviewed, pinned or checksummed. " +
          "Download to a file, verify a checksum, then run it.",
    );

    const addRemote = allLines.filter((l) => /^ADD\s+https?:\/\//i.test(l));
    add(
      "docker_no_add_remote",
      "ADD is not used to fetch remote URLs",
      addRemote.length === 0 ? "PASS" : "WARN",
      addRemote.length === 0
        ? "Remote files are not fetched with ADD."
        : "ADD is used with a remote URL. ADD silently fetches and, for archives, extracts — with no checksum " +
          "verification and no way to see what changed. Docker's own guidance is to prefer COPY, and to use RUN with " +
          "an explicit download and checksum when a remote file is genuinely needed.",
    );

    const entrypoints = dfs.flatMap((d) => finalStage(d).filter((l) => /^(ENTRYPOINT|CMD)\s/i.test(l)));
    const shellForm = entrypoints.filter((l) => !/\[\s*"/.test(l));
    add(
      "docker_exec_form_entrypoint",
      "ENTRYPOINT/CMD use exec form so signals reach the process",
      entrypoints.length === 0 ? "SKIPPED" : shellForm.length === 0 ? "PASS" : "WARN",
      entrypoints.length === 0
        ? "No ENTRYPOINT or CMD is declared in the final stage, so there is no form to grade."
        : shellForm.length === 0
          ? "ENTRYPOINT/CMD use the JSON exec form, so the application is PID 1 and receives SIGTERM directly."
          : `${quote(shellForm)} use shell form. The application then runs as a child of /bin/sh, which does not ` +
            "forward signals — so SIGTERM on shutdown never reaches it, the orchestrator waits out its grace period " +
            "and kills it. In-flight requests are dropped on every single deploy.",
    );

    const sudo = allLines.filter((l) => /^RUN\b.*\b(install|add)\b.*\bsudo\b/i.test(l));
    add(
      "docker_no_sudo",
      "The image does not install sudo",
      sudo.length === 0 ? "PASS" : "WARN",
      sudo.length === 0
        ? "sudo is not installed in the image."
        : "sudo is installed. A container has no need for privilege escalation — it is started with the privileges " +
          "it should have — and its presence gives an attacker who lands in the container a documented route to root.",
    );

    const hasWorkdir = dfs.every((d) => finalStage(d).some((l) => /^WORKDIR\s/i.test(l)));
    add(
      "docker_workdir_set",
      "A WORKDIR is set rather than relying on /",
      hasWorkdir ? "PASS" : "WARN",
      hasWorkdir
        ? "Each image sets an explicit WORKDIR."
        : "No WORKDIR is set in the final stage, so relative paths resolve against / and application files are " +
          "written into the filesystem root alongside system directories.",
    );

    const hasExpose = dfs.some((d) => d.lines.some((l) => /^EXPOSE\s/i.test(l)));
    const looksLikeService = /\b(node|python|gunicorn|uvicorn|puma|rails|nginx|java|dotnet|go)\b/i.test(
      entrypoints.join(" "),
    );
    add(
      "docker_expose_documented",
      "The image documents the port it listens on",
      !looksLikeService ? "SKIPPED" : hasExpose ? "PASS" : "WARN",
      !looksLikeService
        ? "This image does not appear to run a long-lived network service, so there is no port to document."
        : hasExpose
          ? "The image declares EXPOSE, documenting the port it serves on."
          : "The image runs a network service but declares no EXPOSE. It is documentation rather than enforcement, " +
            "but its absence means nobody reading the image — or tooling that inspects it — can tell what port to " +
            "route to.",
    );

    const sshd = allLines.filter((l) => /\b(openssh-server|sshd)\b/i.test(l));
    add(
      "docker_no_ssh_daemon",
      "No SSH daemon is installed in the image",
      sshd.length === 0 ? "PASS" : "FAIL",
      sshd.length === 0
        ? "No SSH server is installed in the image."
        : "An SSH daemon is installed in the image. That adds a second, separately-credentialed way in that does " +
          "not go through the orchestrator, is rarely patched on the image's own schedule, and usually ships with " +
          "keys or a password baked into the layer. `docker exec` and `kubectl exec` already provide shell access.",
    );

    // Only the base of the SHIPPED image counts; a full image in a build-only stage never ships.
    const shippedBases = dfs.map((d) => ({ ref: shippedBase(d), size: baseSize(shippedBase(d)) }));
    const fullBases = shippedBases.filter((b) => b.size === "full").map((b) => b.ref);
    const unknownBases = shippedBases.filter((b) => b.size === "unknown").map((b) => b.ref);
    add(
      "docker_slim_base",
      "The base image is a slim or distroless variant",
      fullBases.length > 0 ? "WARN" : unknownBases.length > 0 ? "INCONCLUSIVE" : "PASS",
      fullBases.length === 0
        ? unknownBases.length > 0
          ? `${quote(unknownBases)} is not an image Pulse knows the size of, so whether a smaller variant would do is ` +
            "not established. Check whether its publisher offers a slim, Alpine or distroless tag."
          : "The shipped images are built on slim, Alpine, distroless or similarly small bases, so they carry few " +
            "packages beyond the application itself."
        : `${quote(fullBases)} use a full distribution base. A full image carries many packages ` +
          "the application never calls, and each one has to be patched and shows up in vulnerability scans. A -slim or distroless variant usually needs no application change.",
    );
  }

  // ── Compose ────────────────────────────────────────────────────────────────
  if (composes.length === 0) {
    skipAll(
      composeKeys,
      "No Docker Compose file was found in this repository, so the Compose checks did not run.",
    );
    return checks;
  }

  // Comments stripped first: `# privileged: true` is a setting someone turned off.
  const live = composes.map((c) => ({ path: c.path, text: stripYamlComments(c.text) }));
  const body = live.map((c) => c.text).join("\n");
  const cname = (re: RegExp) => live.filter((c) => re.test(c.text)).map((c) => c.path);

  const priv = cname(/privileged:\s*true/i);
  add(
    "compose_no_privileged",
    "No Compose service runs privileged",
    priv.length === 0 ? "PASS" : "FAIL",
    priv.length === 0
      ? "No service is declared privileged."
      : `${quote(priv)} declare privileged: true. That disables essentially every container isolation boundary — ` +
        "the process gets all capabilities and access to host devices, which makes escaping to the host " +
        "straightforward rather than difficult. If a specific capability is needed, grant that one with cap_add.",
  );

  const hostNet = cname(/network_mode:\s*["']?host/i);
  add(
    "compose_no_host_network",
    "No Compose service joins the host network namespace",
    hostNet.length === 0 ? "PASS" : "WARN",
    hostNet.length === 0
      ? "No service uses host networking."
      : `${quote(hostNet)} use network_mode: host. The container then shares the host's network stack, so every port ` +
        "it opens is bound on the host regardless of the ports mapping, and it can reach anything the host can — " +
        "including services intended to be internal.",
  );

  // Only a MOUNT counts: a volumes entry (`- /var/run/docker.sock:/var/run/docker.sock`,
  // `- ${DOCKER_SOCKET_LOCATION}:/var/run/docker.sock:ro`, or flow style
  // `volumes: ["/var/run/docker.sock:/var/run/docker.sock"]`) or a long-form source/target.
  // dockerd's own `--host=unix:///var/run/docker.sock` inside a DinD service, or a
  // DOCKER_HOST value, names a socket without exposing the host's.
  const dockerSock = cname(
    /(^|\n)[ \t]*-[ \t]*["']?(?![^\n]*unix:\/\/)[^\s"'#]*docker\.sock\b|(^|\n)[ \t]*(source|target):[ \t]*["']?[^\s"'#]*docker\.sock\b|volumes:[ \t]*\[[^\]\n]*docker\.sock/i,
  );
  add(
    "compose_no_docker_socket",
    "No Compose service mounts the Docker socket",
    dockerSock.length === 0 ? (unreadComposes.length > 0 ? "INCONCLUSIVE" : "PASS") : "FAIL",
    dockerSock.length === 0
      ? unreadComposes.length > 0
        ? `No Compose file read mounts the Docker socket, but ${unreadComposes.length} more in the repository were ` +
          "not read in this scan's sample, so this cannot be confirmed for every service."
        : "No service mounts /var/run/docker.sock."
      : `${quote(dockerSock)} mount the Docker socket into a container. Access to that socket is equivalent to root ` +
        "on the host: anything that can talk to it can start a new privileged container with the host filesystem " +
        "mounted. This is the most direct container-to-host escalation there is, and it is a configuration choice " +
        "rather than a vulnerability.",
  );

  // The value is the matched literal plus the rest of the same token, so the placeholder
  // test below sees the WHOLE value (`postgres!Prod2024` must not read as `postgres`).
  const secretAssignments = [
    ...body.matchAll(
      // Indentation and the value are matched with [ \t], never \s: \s crosses the newline after an EMPTY
      // value (`POSTGRES_PASSWORD:` then `POSTGRES_USER: app` read the next KEY as the password), and
      // `\s{2,}[-\s]*` over a run of blank lines backtracks cubically.
      /(^|\n)[ \t]{2,}(?:-[ \t]*)?["']?(\w*(?:PASSWORD|SECRET|TOKEN|API_?KEY)\w*)["']?[ \t]*[=:][ \t]*(?!\$\{|\$\w|""|'')["']?([\w./+-]{6,})([^\s"'#]*)/gi,
    ),
  ]
    .map((m) => ({ key: m[2], value: m[3] + (m[4] ?? "") }))
    .filter(({ key, value }) => !isSecretMetadata(key, value));
  const secretLiterals = secretAssignments.map((a) => a.value);
  const plaintextSecret = secretLiterals.length > 0;
  // `POSTGRES_PASSWORD=secret` in a local dev stack is a throwaway default, not a leaked
  // credential: still a WARN (the file may be reused beyond dev), not a FAIL.
  const onlyPlaceholders =
    plaintextSecret &&
    secretLiterals.every((v) =>
      /^(secret|password|passw0rd|changeme|change_?me|example|postgres|default|dummy|placeholder|testing)$/i.test(v),
    );
  add(
    "compose_no_plaintext_secrets",
    "Compose does not carry literal credentials",
    plaintextSecret ? (onlyPlaceholders ? "WARN" : "FAIL") : unreadComposes.length > 0 ? "INCONCLUSIVE" : "PASS",
    plaintextSecret
      ? onlyPlaceholders
        ? `A Compose file sets credentials to placeholder literals (${quote(secretLiterals)}), typical of a local ` +
          "development stack rather than a leaked secret. If this file or these values are ever used beyond local " +
          "development, anyone with the repository has them: use `${VAR}` interpolation with a gitignored .env, or " +
          "Compose's own `secrets:` support."
        : "A Compose file sets a password, secret, token or API key to a literal value rather than reading it from " +
          "the environment. Compose files are committed, so the credential is in the repository and in its history. " +
          "Use `${VAR}` interpolation with a local .env that is gitignored, or Compose's own `secrets:` support."
      : unreadComposes.length > 0
        ? `No Compose file read carries a literal credential, but ${unreadComposes.length} more in the repository ` +
          "were not read in this scan's sample."
        : "Credentials in Compose are supplied by interpolation rather than written in as literals.",
    // Names only: a finding must never repeat the credential itself.
    plaintextSecret ? `Set to a literal: ${quote(secretAssignments.map((a) => a.key))}` : undefined,
  );

  const restart = /restart:\s*["']?(always|unless-stopped|on-failure)/i.test(body);
  add(
    "compose_restart_policy",
    "Compose services declare a restart policy",
    restart ? "PASS" : unreadComposes.length > 0 ? "INCONCLUSIVE" : "WARN",
    restart
      ? "Services declare a restart policy, so a crashed container comes back rather than staying down."
      : unreadComposes.length > 0
        ? `None of the ${composes.length} Compose file(s) read declares a restart policy, but ${unreadComposes.length} ` +
          "more in the repository were not read in this scan's sample, so absence cannot be established."
        : "No service declares a restart policy. The default is `no`: a container that exits — because the process " +
        "crashed, or the host rebooted — stays stopped until someone notices and starts it by hand.",
  );

  const hostMounts = sensitiveHostMounts(body);
  const hostRoot = hostMounts.length > 0;
  add(
    "compose_no_host_root_mount",
    "No Compose service bind-mounts a sensitive host path",
    hostRoot ? "WARN" : "PASS",
    hostRoot
      ? `A service bind-mounts a sensitive host path (${quote(hostMounts)}). Combined with a container running as ` +
        "root, which is the default, that lets the container reach the host's own configuration or data. Mount only " +
        "the folder the service needs, and add `:ro` when it only reads."
      : "No service bind-mounts the host filesystem root or a system directory.",
  );

  const composeImages = [...body.matchAll(/^\s*image:\s*["']?([^"'\s]+)/gim)].map((m) => m[1]);
  const unpinnedCompose = composeImages.filter((i) => /:latest$/i.test(i) || !/[:@]/.test(i));
  add(
    "compose_pinned_images",
    "Compose services pin their image versions",
    composeImages.length === 0 ? "SKIPPED" : unpinnedCompose.length === 0 ? "PASS" : "WARN",
    composeImages.length === 0
      ? "No Compose service references a pre-built image, so there is nothing to pin."
      : unpinnedCompose.length === 0
        ? "Compose services reference images with explicit tags rather than :latest."
        : `${quote(unpinnedCompose)} use :latest or no tag. The stack that comes up depends on when it was last ` +
          "pulled, so two environments running the same committed file can be on different database or cache major " +
          "versions.",
  );

  return checks;
}
