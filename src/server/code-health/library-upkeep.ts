import { CATEGORIES } from "@/server/pulse-checks/categories";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { LicenceAudit } from "./licences";
import { lockfileFamily } from "./lock-family";

/**
 * Two questions about the libraries themselves: have their own makers given up on them, and did
 * they come from the registry at all? The first is read from the deps.dev answer the licence
 * review already fetched, so it costs no extra call.
 */

export function deprecatedCheck(audit: LicenceAudit | null): PulseScanCheckInput {
  const base = { category: CATEGORIES.SECURITY, checkKey: "dependency_deprecated_packages", label: "The library versions the project chose are still looked after" } as const;
  const asked = audit?.answered ?? 0;
  if (!audit || audit.status !== "checked" || asked === 0) {
    return { ...base, status: "INCONCLUSIVE", confidence: "LOW", detail: `Whether any library has been retired by its makers was not checked: ${audit?.reason ?? "deps.dev, which records it, gave no answer."}` };
  }
  const gone = audit.deprecated ?? [];
  if (gone.length > 0) {
    const first = gone.slice(0, 5).map((d) => `${d.name} ${d.version}${d.reason ? ` ("${d.reason}")` : ""}`);
    return {
      ...base,
      status: "WARN",
      severity: "LOW",
      confidence: "HIGH",
      confidenceReason: "Marked as deprecated by the library's own publisher, at the version in the lockfile.",
      detail: `${gone.length} of the ${asked} libraries the project chose ${gone.length === 1 ? "is at a version its" : "are at versions their"} makers have retired: ${first.join("; ")}${gone.length > 5 ? `; and ${gone.length - 5} more` : ""}. Retired versions get no more fixes, security ones included. Upgrade each one, or replace it where its makers have stopped work on it.`,
      evidence: gone.slice(0, 15).map((d) => `${d.ecosystem}: ${d.name} ${d.version}`).join("; "),
    };
  }
  if (asked < audit.direct * 0.8) {
    return { ...base, status: "INCONCLUSIVE", confidence: "LOW", detail: `deps.dev knew ${asked} of the ${audit.direct} libraries the project chose. None of those versions is retired; the rest are not known.` };
  }
  return { ...base, status: "PASS", confidence: "HIGH", detail: `${asked} of the ${audit.direct} libraries the project chose were looked up, and none is at a version its makers have retired.` };
}

export interface OutsideSource {
  name: string;
  lockfile: string;
  /** "git": a repository. "file": a download from a web address. "insecure": over plain http. */
  kind: "git" | "file" | "insecure";
  /** Fixed to one exact commit, so it cannot change underneath the project. */
  fixed: boolean;
  host: string;
}

const GIT = /^(?:git(?:\+\w+)?:|github:|gitlab:|bitbucket:)|^https?:\/\/codeload\.github\.com\/|^https?:\/\/(?:www\.)?(?:github|gitlab|bitbucket)\.(?:com|org)\/|\.git(?:#|$)/i;
const COMMIT = /\b[0-9a-f]{40}\b/i;

/** What a lockfile's address says about where a library comes from. Null for a registry. */
function outside(url: string): Omit<OutsideSource, "name" | "lockfile"> | null {
  const host = /^[\w+]+:\/\/(?:[^@/\s]+@)?([^/:\s]+)/.exec(url)?.[1] ?? "";
  if (GIT.test(url)) return { kind: "git", fixed: COMMIT.test(url), host };
  if (/^http:\/\/(?!localhost|127\.|\[::1\])/i.test(url)) return { kind: "insecure", fixed: false, host };
  // A registry's address has "/-/" before the file, whoever runs the registry.
  if (/^https:\/\//i.test(url) && /\.(?:tgz|tar\.gz)(?:[?#]|$)/i.test(url) && !url.includes("/-/") && !/^(?:registry\.|npm\.|[\w-]+\.pkg\.)/i.test(host) && !/artifactory|nexus|verdaccio|codeartifact|\/npm\//i.test(url)) {
    return { kind: "file", fixed: false, host };
  }
  return null;
}

/** Libraries in one npm, yarn or pnpm lockfile that did not come from a registry. Pure. */
export function outsideSources(path: string, text: string): OutsideSource[] {
  const found = new Map<string, OutsideSource>();
  const add = (name: string, url: string) => {
    const o = outside(url);
    if (o && !found.has(name)) found.set(name, { name, lockfile: path, ...o });
  };
  const family = lockfileFamily(path);
  if (family === "npm") {
    let lock: { packages?: Record<string, { resolved?: string; name?: string }>; dependencies?: Record<string, { resolved?: string; version?: string }> };
    try { lock = JSON.parse(text) as typeof lock; } catch { return []; }
    for (const [key, e] of Object.entries(lock.packages ?? {})) {
      if (typeof e?.resolved === "string" && key.includes("node_modules/")) add(e.name ?? key.slice(key.lastIndexOf("node_modules/") + 13), e.resolved);
    }
    if (!lock.packages) for (const [n, e] of Object.entries(lock.dependencies ?? {})) add(n, e?.resolved ?? e?.version ?? "");
  } else if (family === "yarn") {
    let name = "";
    for (const line of text.split("\n")) {
      if (/^\S/.test(line)) name = /^"?(@?[^@"\s]+)@/.exec(line)?.[1] ?? "";
      const url = /^ {2}(?:resolved "([^"]+)"|resolution: "@?[^@"]+@([^"]+)")/.exec(line);
      if (name && url) add(name, url[1] ?? url[2]);
    }
  } else if (family === "pnpm") {
    let name = "";
    for (const line of text.split("\n")) {
      const key = /^ {2}['"]?\/?((?:@[^@/\s'"]+\/)?[^@/\s'"()]+)(?:@|\/)([^\s'"]*)['"]?:/.exec(line);
      if (key) {
        name = key[1];
        if (/^(?:https?|git)[:+]/.test(key[2])) add(name, key[2]);
        continue;
      }
      const at = /(?:tarball|repo): ([^,}\s]+)/.exec(line);
      if (at && name) add(name, at[1]);
    }
  }
  return [...found.values()];
}

/** Null when the project has no npm, yarn or pnpm lockfile to read. */
export function registrySourceCheck(sources: readonly OutsideSource[], lockfiles: { read: string[]; unread: string[] }): PulseScanCheckInput | null {
  const base = { category: CATEGORIES.SECURITY, checkKey: "dependency_registry_sources", label: "Libraries come from the package registry" } as const;
  if (lockfiles.read.length === 0 && lockfiles.unread.length === 0) return null;
  const say = (s: OutsideSource) => `${s.name} (${s.kind === "git" ? "a code repository" : "a direct download"}${s.host ? ` at ${s.host}` : ""}${s.kind === "insecure" ? " over an unencrypted connection" : ""}, in ${s.lockfile})`;
  if (sources.length > 0) {
    const worst = sources.some((s) => s.kind === "insecure") ? "HIGH" : sources.some((s) => !s.fixed) ? "MEDIUM" : "LOW";
    return {
      ...base,
      status: "WARN",
      severity: worst,
      confidence: "HIGH",
      confidenceReason: "Read from the address the lockfile installs each library from.",
      detail: `${sources.length} ${sources.length === 1 ? "library is" : "libraries are"} installed from outside the package registry: ${sources.slice(0, 5).map(say).join("; ")}${sources.length > 5 ? `; and ${sources.length - 5} more` : ""}. Security warnings don't cover ${sources.length === 1 ? "it" : "them"}, and the owner can take ${sources.length === 1 ? "it" : "them"} down.${worst === "LOW" ? " Each is fixed to one exact version, so it can't change by itself." : ""}`,
      evidence: sources.slice(0, 15).map(say).join("; "),
    };
  }
  if (lockfiles.unread.length > 0) return { ...base, status: "INCONCLUSIVE", confidence: "LOW", detail: `${lockfiles.unread.join(", ")} could not be read, so where every library comes from isn't known.` };
  return { ...base, status: "PASS", confidence: "HIGH", detail: `Every library in ${lockfiles.read.join(", ")} comes from a package registry.` };
}
