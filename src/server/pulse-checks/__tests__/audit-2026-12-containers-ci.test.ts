import { describe, expect, it } from "vitest";
import type { RepoSnapshot } from "../native-mobile";
import { evaluateCiWorkflowChecks } from "../ci-workflows";
import { evaluateContainerChecks } from "../containers";

function snap(files: Record<string, string>, extraPaths: string[] = []): RepoSnapshot {
  return {
    owner: "o",
    repo: "r",
    paths: [...Object.keys(files), ...extraPaths],
    files: new Map(Object.entries(files)),
    truncated: false,
    accessible: true,
  } as unknown as RepoSnapshot;
}
const box = (files: Record<string, string>, key: string, extra: string[] = []) => {
  const c = evaluateContainerChecks(snap(files, extra)).find((x) => x.checkKey === key);
  if (!c) throw new Error(`missing ${key}`);
  return c;
};
const compose = (env: string, key = "compose_no_plaintext_secrets") => box({ "docker-compose.yml": `services:\n  app:\n    image: a:1\n${env}\n` }, key);
const ci = (files: Record<string, string>, key: string) => {
  const c = evaluateCiWorkflowChecks(snap(files)).find((x) => x.checkKey === key);
  if (!c) throw new Error(`missing ${key}`);
  return c;
};

describe("compose_no_plaintext_secrets", () => {
  it("passes a secret's file path, a token limit, a lifetime and a switch", () => {
    for (const line of [
      "POSTGRES_PASSWORD_FILE: /run/secrets/db_password",
      "MAX_OUTPUT_TOKENS: 200000",
      "ACCESS_TOKEN_TTL_SECONDS: 604800",
      "REQUIRE_API_KEY: disabled",
    ]) expect(compose(`    environment:\n      ${line}`).status, line).toBe("PASS");
  });
  it("still fails a literal, numeric ones included, and names the key but never the value", () => {
    for (const line of ["POSTGRES_PASSWORD: Sup3rs3cret9", "MYSQL_PASSWORD: 12345678", "STRIPE_SECRET: abcdef123456"]) {
      const c = compose(`    environment:\n      ${line}`);
      expect(c.status, line).toBe("FAIL");
      expect(c.evidence).toContain(line.split(":")[0]);
      expect(`${c.detail} ${c.evidence}`).not.toContain(line.split(": ")[1]);
    }
  });
});

describe("compose mounts and commented settings", () => {
  const vol = (v: string) => compose(`    volumes:\n      ${v}`, "compose_no_host_root_mount");
  it("passes an anonymous volume, a named volume and the host's time zone", () => {
    for (const v of ["- /var/lib/mysql", "- db:/var/lib/postgresql/data", "- /etc/localtime:/etc/localtime:ro", "# - /:/host"]) {
      expect(vol(v).status, v).toBe("PASS");
    }
  });
  it("still warns on real host mounts, in both syntaxes", () => {
    for (const v of ["- /:/host", "- /etc:/host-etc:ro", "- /var/lib/docker:/data", "- type: bind\n        source: /etc\n        target: /x"]) {
      expect(vol(v).status, v).toBe("WARN");
    }
    expect(vol("- /etc:/host-etc").detail).toContain("/etc");
  });
  it("ignores a setting that is commented out, and still fails a live one", () => {
    expect(compose("    # privileged: true", "compose_no_privileged").status).toBe("PASS");
    expect(compose("    privileged: true", "compose_no_privileged").status).toBe("FAIL");
    expect(compose("    # network_mode: host", "compose_no_host_network").status).toBe("PASS");
    expect(compose("    network_mode: host", "compose_no_host_network").status).toBe("WARN");
  });
});

describe("docker_slim_base grades the image that ships", () => {
  const slim = (text: string) => box({ Dockerfile: text }, "docker_slim_base");
  it("passes slim final stages and official images built on a slim base", () => {
    for (const t of [
      "FROM node:24 AS build\nRUN npm ci\nFROM node:24-slim\nCOPY --from=build /a /a",
      "FROM golang:1.26 AS b\nFROM scratch\nCOPY --from=b /a /a",
      "FROM alpine:3.23\nRUN true",
      "FROM node:24 AS build\nFROM nginx:1.29\nCOPY --from=build /a /a",
      "ARG VARIANT=24-alpine\nFROM node:${VARIANT}\nRUN true",
    ]) expect(slim(t).status, t).toBe("PASS");
  });
  it("still warns on a full final image", () => {
    for (const t of ["FROM node:24\nRUN npm ci", "FROM node:24-slim AS b\nFROM python:3.14\nCOPY --from=b /a /a", "FROM ubuntu:26.04\nRUN true"]) {
      expect(slim(t).status, t).toBe("WARN");
    }
  });
  it("does not guess at an image it does not know", () => {
    expect(slim("FROM ghcr.io/acme/base:4\nRUN true").status).toBe("INCONCLUSIVE");
    expect(slim("ARG TAG\nFROM node:$TAG\nRUN true").status).toBe("INCONCLUSIVE");
  });
});

describe("docker_dockerignore", () => {
  const key = "docker_dockerignore";
  const D = "FROM node:24-slim\nCOPY . .\n";
  it("passes an allow-list, glob forms and a per-Dockerfile ignore file", () => {
    for (const text of ["*\n!src\n!package.json\n", "**/.git\n**/.env*\n", "/.git\n.env\n.env.*\n!.env.example\n", ".*\n"]) {
      expect(box({ Dockerfile: D, ".dockerignore": text }, key).status, text).toBe("PASS");
    }
    expect(box({ Dockerfile: D, "Dockerfile.dockerignore": ".git\n.env*\n" }, key).status).toBe("PASS");
  });
  it("still warns when something is let through", () => {
    for (const text of ["node_modules\n", ".git\n", "*\n!.git\n!src\n", ".gitignore\n.env\n"]) {
      expect(box({ Dockerfile: D, ".dockerignore": text }, key).status, text).toBe("WARN");
    }
    expect(box({ Dockerfile: "FROM node:24-slim\nCOPY --chown=node:node . .\n" }, key).status).toBe("WARN");
  });
  it("cannot say when the file exists but was not read, and is honest about a build stage", () => {
    expect(box({ Dockerfile: D }, key, [".dockerignore"]).status).toBe("INCONCLUSIVE");
    const builder = box({ Dockerfile: "FROM node:24 AS b\nCOPY . .\nFROM node:24-slim\nCOPY --from=b /app/dist /app\n" }, key);
    expect(builder.status).toBe("WARN");
    expect(builder.detail).toMatch(/build stage/);
    expect(box({ Dockerfile: "FROM node:24-slim\nCOPY --from=b . .\n" }, key).status).toBe("SKIPPED");
  });
});

describe("docker_apt_cleanup", () => {
  const key = "docker_apt_cleanup";
  const run = (r: string) => box({ Dockerfile: `FROM debian:13-slim\nRUN ${r}\n` }, key).status;
  it("passes real clean-up, and a build stage that never ships", () => {
    expect(run("apt-get update && apt-get install -y curl && rm -rf /var/lib/apt/lists/*")).toBe("PASS");
    expect(run("apt-get update && apt-get -y install curl && apt-get distclean")).toBe("PASS");
    expect(run("--mount=type=cache,target=/var/lib/apt apt-get install -y curl")).toBe("PASS");
    expect(box({ Dockerfile: "FROM debian:13 AS b\nRUN apt-get install -y gcc\nFROM debian:13-slim\nCOPY --from=b /a /a\n" }, key).status).toBe("SKIPPED");
  });
  it("warns when the lists stay, even with --no-install-recommends", () => {
    expect(run("apt-get update && apt-get install -y --no-install-recommends curl")).toBe("WARN");
    expect(run("apt-get update && apt-get -y install curl")).toBe("WARN");
  });
});

describe("dev containers", () => {
  const dev = { ".devcontainer/Dockerfile": "FROM node:24\nCOPY . .\nRUN apt-get install -y sudo openssh-server\nENV API_TOKEN=abcd1234efgh\n" };
  it("are not graded as a deployed image", () => {
    for (const k of ["docker_no_ssh_daemon", "docker_slim_base", "docker_healthcheck", "docker_no_sudo", "docker_nonroot_user"]) {
      expect(box(dev, k).status, k).toBe("SKIPPED");
    }
  });
  it("still fail on a committed credential, and do not hide a real Dockerfile", () => {
    expect(box(dev, "docker_no_secrets_in_env").status).toBe("FAIL");
    expect(box({ ...dev, Dockerfile: "FROM node:24-slim\nRUN apt-get install -y openssh-server\n" }, "docker_no_ssh_daemon").status).toBe("FAIL");
  });
});

describe("ci_hardcoded_credentials", () => {
  const wf = (lines: string) => ci({ ".github/workflows/ci.yml": `on: push\njobs:\n  a:\n    steps:\n      - uses: docker/login-action@v4\n        with:\n${lines}` }, "ci_hardcoded_credentials").status;
  it("passes a literal username beside a secret password, and a test database's throwaway word", () => {
    expect(wf("          username: octocat\n          password: ${{ secrets.TOKEN }}")).toBe("PASS");
    expect(wf("          username: AWS\n          password: $ECR_PASSWORD")).toBe("PASS");
    expect(wf("          password: postgres")).toBe("PASS");
    expect(wf("          password:\n          registry: ghcr.io")).toBe("PASS");
  });
  it("still fails a literal password, punctuation included", () => {
    expect(wf("          password: Sup3r!Secret")).toBe("FAIL");
    expect(wf(`          password: "hunter2-prod"`)).toBe("FAIL");
  });
});

describe("ci_build_matrix", () => {
  const wf = { ".github/workflows/ci.yml": "on: push\njobs:\n  a:\n    steps:\n      - run: npm test" };
  it("does not ask an application its owner deploys for a matrix", () => {
    expect(ci({ ...wf, "package.json": `{"name":"shop","private": true}`, Dockerfile: "FROM node:24" }, "ci_build_matrix").status).toBe("SKIPPED");
  });
  it("still asks a published package", () => {
    expect(ci({ ...wf, "package.json": `{"name":"lib","version":"1.0.0"}` }, "ci_build_matrix").status).toBe("WARN");
    expect(ci({ ...wf, "package.json": `{"name":"lib"}`, Dockerfile: "FROM node:24" }, "ci_build_matrix").status).toBe("WARN");
  });
});
