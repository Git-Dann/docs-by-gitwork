/**
 * A software bill of materials for a repository, in CycloneDX 1.6 JSON: every library its
 * lockfiles pin, with the licences of the ones it chose itself and the known vulnerabilities.
 *
 * Built from the current default branch when asked for, not stored: it can run to thousands of
 * rows, and a customer asking for one wants today's. The commit it describes is in the file.
 */
import { randomUUID } from "node:crypto";
import { withCheckout } from "./clone";
import { auditDependencies, type LockedPackage } from "./dependencies";
import { lookupLicences, MAX_LICENCE_LOOKUPS } from "./licences";
import type { DependencyAudit } from "@/types/code-health";

const path = (name: string) => name.split("/").map(encodeURIComponent).join("/");

/** The package's universal address (github.com/package-url/purl-spec). */
export function purl(p: Pick<LockedPackage, "ecosystem" | "name" | "version">): string {
  const v = encodeURIComponent(p.version);
  switch (p.ecosystem) {
    case "npm": return `pkg:npm/${path(p.name)}@${v}`;
    case "PyPI": return `pkg:pypi/${path(p.name.toLowerCase().replace(/_/g, "-"))}@${v}`;
    case "Packagist": return `pkg:composer/${path(p.name.toLowerCase())}@${v}`;
    case "RubyGems": return `pkg:gem/${path(p.name)}@${v}`;
    // The audit drops Go's leading "v", because OSV does; an address keeps it.
    case "Go": return `pkg:golang/${path(p.name.toLowerCase())}@v${v.replace(/^v/, "")}`;
    case "crates.io": return `pkg:cargo/${path(p.name)}@${v}`;
    case "Pub": return `pkg:pub/${path(p.name)}@${v}`;
    case "Maven": return `pkg:maven/${path(p.name.replace(":", "/"))}@${v}`;
    case "NuGet": return `pkg:nuget/${path(p.name)}@${v}`;
    case "SwiftURL": return `pkg:swift/${path(p.name)}@${v}`;
  }
}

const SEVERITY = { critical: "critical", high: "high", moderate: "medium", low: "low", unknown: "unknown" } as const;
/** One SPDX expression is recorded as one; anything else by name, because the schema checks ids. */
const licenceEntry = (l: string[]) => (l.length === 1 && /^[A-Za-z0-9.+()\- ]+$/.test(l[0]!) ? [{ expression: l[0]! }] : l.map((name) => ({ license: { name } })));

export function buildSbom(args: {
  repo: string; commit: string | null; packages: LockedPackage[]; licences: Map<string, string[]>; audit: Pick<DependencyAudit, "status" | "vulnerable" | "lockfiles" | "reason">; at?: Date; serial?: string;
}): object {
  const seen = new Set<string>();
  const components = args.packages.flatMap((p) => {
    const ref = purl(p);
    if (seen.has(ref)) return [];
    seen.add(ref);
    const licences = args.licences.get(ref);
    return [{
      type: "library", "bom-ref": ref, name: p.name, version: p.version, purl: ref,
      ...(licences?.length ? { licenses: licenceEntry(licences) } : {}),
      ...(p.direct === null ? {} : { properties: [{ name: "pulse:direct", value: String(p.direct) }] }),
    }];
  }).sort((a, b) => a.purl.localeCompare(b.purl));

  const byId = new Map<string, { id: string; source: object; ratings: object[]; description: string; recommendation?: string; advisories: object[]; affects: { ref: string }[] }>();
  for (const v of args.audit.vulnerable) {
    const ref = purl(v as LockedPackage);
    for (const a of v.advisories) {
      const row = byId.get(a.id) ?? {
        id: a.id, source: { name: "OSV", url: a.url }, ratings: [{ severity: SEVERITY[a.severity] }], description: a.summary,
        ...(a.fixedIn ? { recommendation: `Upgrade ${v.name} to ${a.fixedIn} or later.` } : {}),
        advisories: [{ url: a.url }], affects: [],
      };
      if (!row.affects.some((x) => x.ref === ref)) row.affects.push({ ref });
      byId.set(a.id, row);
    }
  }
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    serialNumber: `urn:uuid:${args.serial ?? randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: (args.at ?? new Date()).toISOString(),
      tools: { components: [{ type: "application", name: "Foundry Pulse" }] },
      component: { type: "application", "bom-ref": `github:${args.repo}`, name: args.repo, ...(args.commit ? { version: args.commit } : {}) },
      properties: [
        { name: "pulse:lockfiles", value: args.audit.lockfiles.map((l) => l.path).join(", ") },
        // An empty list of vulnerabilities must not read as "none" when nobody could look.
        { name: "pulse:vulnerabilities", value: args.audit.status === "checked" ? "checked against osv.dev" : `not checked: ${args.audit.reason ?? "osv.dev could not be reached"}` },
      ],
    },
    components,
    vulnerabilities: [...byId.values()],
  };
}

export class SbomError extends Error {
  readonly status = 422;
}

/** Call inside `withWorkspaceGithub`: the clone uses that business's own GitHub access. */
export async function createSbom(repo: string): Promise<{ sbom: object; commit: string | null }> {
  return withCheckout(repo, {}, async ({ dir, files, commit }) => {
    let packages: LockedPackage[] = [];
    const audit = await auditDependencies({ dir, files, onPackages: (p) => { packages = p; } });
    if (packages.length === 0) throw new SbomError(audit.reason ?? "No lockfile was found, so there are no exact versions to list.");
    const direct = packages.filter((p) => p.direct).slice(0, MAX_LICENCE_LOOKUPS);
    const found = await lookupLicences(direct);
    const licences = new Map(direct.flatMap((p, i) => (found[i] ? [[purl(p), found[i]] as const] : [])));
    return { commit, sbom: buildSbom({ repo, commit, packages, licences, audit }) };
  });
}
