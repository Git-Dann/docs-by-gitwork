import { githubRequest, parseGithubRepo } from "@/lib/github";
import type { PulseScanCheckInput } from "@/types/pulse";
import { analyseCheckout, buildReport } from "./analyse";
import { analyseHistory, HISTORY_MONTHS, logArgs, parseLog } from "./history";
import { codeHealthChecks, codeHealthUnavailable, dependencyChecks, structureChecks } from "./checks";
import { CloneError, withCheckout } from "./clone";
import { auditDependencies } from "./dependencies";
import { historySecretsCheck, scanDeletedSecrets, type HistorySecretsResult } from "./history-secrets";
import { auditLicences, licenceCheck, type LicenceAudit } from "./licences";
import type { LockedPackage } from "./dependencies";
import { everyFileChecks, readEveryFile, type EveryFile } from "./every-file";
import { deprecatedCheck } from "./library-upkeep";
import { packageUsage } from "./package-imports";
import { manifestsIn, projectLibraryChecks, setupFiles } from "./project-libraries";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CodeHealthReport } from "@/types/code-health";
import type { ProductMap } from "@/types/pulse-map";
import { productMapFromFiles, readCheckout } from "@/server/pulse-map/from-checkout";
import { routeProtectionUnavailable } from "@/server/pulse-checks/route-protection";
import type { RouteGuards } from "@/server/pulse-map/route-guards";
import { sourceChecks } from "./source-checks";

export type { CodeHealthReport } from "@/types/code-health";
export { SUPERSEDED_BY_CODE_HEALTH, answeredByCodeHealth } from "./checks";

export interface CodeHealthResult {
  report: CodeHealthReport | null;
  checks: PulseScanCheckInput[];
  /** Sampled checks a read of every file answered, beyond those the report settles. */
  answered?: string[];
  /** Every credential that read found, by file and kind, never the value. Null when it did not finish. */
  exposedSecrets?: { file: string; type: string }[] | null;
  /** What the product is made of, read from the same checkout. Null when there was none. */
  productMap: ProductMap | null;
  /** Why the full measure did not run, when it did not. */
  unavailable: string | null;
}

/**
 * Clone the repository, measure every supported source file, and return the report
 * plus its checks. Never throws: a measure that could not run returns one INCONCLUSIVE
 * check saying why, so "we could not look" is never read as "nothing is wrong" (§35).
 */
export async function runCodeHealth(repoInput: string, opts: { history?: boolean } = {}): Promise<CodeHealthResult> {
  const withHistory = opts.history ?? true;
  const parsed = parseGithubRepo(repoInput);
  if (!parsed) return unavailable("the repository is not a GitHub owner/repo.");
  const slug = `${parsed.owner}/${parsed.repo}`;
  try {
    // One metadata call: the size (to refuse a huge repo before downloading it) and the
    // default branch, which is what gets measured.
    const meta = await githubRequest<{ size?: number; default_branch?: string }>(`/repos/${slug}`).catch(() => null);
    const branch = meta?.default_branch ?? null;
    const since = new Date(Date.now() - HISTORY_MONTHS * 30.44 * 86_400_000).toISOString().slice(0, 10);
    let historySecrets: PulseScanCheckInput | null = null;
    let licences: LicenceAudit | null = null;
    let productMap: ProductMap | null = null;
    let every: EveryFile | null = null;
    const libraryChecks: PulseScanCheckInput[] = [];
    const fromSource: PulseScanCheckInput[] = [];
    const report = await withCheckout(slug, { sizeKb: meta?.size ?? null, historySince: withHistory ? since : null }, async (c) => {
      const read = await readCheckout(c.dir, c.files);
      let guards: RouteGuards | null = null;
      try {
        productMap = productMapFromFiles(parsed, c.files, read, (found) => { guards = found; });
      } catch (e) {
        console.warn(`[code-health] ${slug}: product map unavailable: ${(e as Error).message.slice(0, 200)}`);
      }
      fromSource.push(...(await sourceChecks(c.dir, c.files, read, guards).catch((e) => {
        console.warn(`[code-health] ${slug}: source checks unavailable: ${(e as Error).message.slice(0, 200)}`);
        return [];
      })));
      const { report: measuredReport, measured } = await analyseCheckout({ repo: slug, branch, commit: c.commit, dir: c.dir, files: c.files });
      const everyFile = await readEveryFile({ dir: c.dir, files: c.files }).catch((e) => {
        console.warn(`[code-health] ${slug}: full read unavailable: ${(e as Error).message.slice(0, 200)}`);
        return null;
      });
      every = everyFile;
      const texts = await setupFiles(c.dir, c.files);
      const manifests = manifestsIn(texts);
      const importsPackage = everyFile
        ? packageUsage(everyFile.imports, everyFile.config, manifests, everyFile.complete)
        : () => null;
      // The lockfile audit and the history are independent reads of the same checkout: they
      // run side by side, and neither failing can take the measure (or the other) with it.
      let lockedPackages: LockedPackage[] = [];
      const [dependencies, history, deletedSecrets] = await Promise.all([
        auditDependencies({ dir: c.dir, files: c.files, onPackages: (p) => { lockedPackages = p; }, importsPackage }),
        withHistory
          ? c
              .git(logArgs(since))
              .then((out) => analyseHistory(parseLog(out), measured))
              .catch((e) => {
                console.warn(`[code-health] ${slug}: history unavailable: ${(e as Error).message.slice(0, 200)}`);
                return null;
              })
          : Promise.resolve(null),
        withHistory && c.hasHistory
          ? scanDeletedSecrets(c.git, since).catch((e): HistorySecretsResult | null => {
              console.warn(`[code-health] ${slug}: history secret scan unavailable: ${(e as Error).message.slice(0, 200)}`);
              return null;
            })
          : Promise.resolve(null),
      ]);
      // Licences of the libraries the project declares, against its own licence.
      licences = await auditLicences(lockedPackages, await projectLicence(c.dir, c.files)).catch(() => null);
      libraryChecks.push(...(await projectLibraryChecks({ dir: c.dir, files: c.files, texts, manifests, every: everyFile, locked: lockedPackages }).catch((e) => {
        console.warn(`[code-health] ${slug}: library checks unavailable: ${(e as Error).message.slice(0, 200)}`);
        return [];
      })));
      if (withHistory) {
        historySecrets = historySecretsCheck(
          deletedSecrets,
          c.hasHistory ? "reading the repository's history failed." : "the repository's history could not be downloaded, only its latest version.",
        );
      }
      const report = history
        ? { ...buildReport(measuredReport, measured, measuredReport.coverage, () => Date.parse(measuredReport.measuredAt), history), structure: measuredReport.structure }
        : measuredReport;
      return { ...report, dependencies };
    });
    const checks = [...codeHealthChecks(report), ...structureChecks(report), ...dependencyChecks(report)];
    if (historySecrets) checks.push(historySecrets);
    // Only when the library audit found lockfiles: no pinned libraries, nothing to review.
    if (report.dependencies?.status === "checked") checks.push(licenceCheck(licences), deprecatedCheck(licences));
    checks.push(...libraryChecks, ...fromSource);
    // Set inside the callback, which the type checker can't follow.
    const read = every as EveryFile | null;
    const settled = read ? everyFileChecks(read) : { checks: [], answered: [] };
    checks.push(...settled.checks);
    return {
      report, checks, productMap, unavailable: null,
      answered: settled.answered,
      exposedSecrets: read && settled.answered.includes("repo_secret_keys") ? read.secrets.map((s) => ({ file: s.path, type: s.kind })) : null,
    };
  } catch (error) {
    if (error instanceof CloneError) {
      const why =
        error.code === "too_large" ? error.message + "." :
        error.code === "not_found" ? "the repository could not be downloaded (it may be private and not shared with Gitwork's GitHub access)." :
        error.code === "timeout" ? "the repository took too long to download." :
        error.code === "git_missing" ? "the scanner is missing a component it needs. This is on our side." :
        "the repository could not be downloaded.";
      console.warn(`[code-health] ${slug}: ${error.code} ${error.message}`);
      return unavailable(why);
    }
    console.error(`[code-health] ${slug}:`, error);
    return unavailable("the measure failed part-way. This is on our side.");
  }
}

/** The project's own licence: the root LICENSE/COPYING text and package.json's field. */
async function projectLicence(dir: string, files: string[]): Promise<{ licenceText: string | null; manifestLicence: string | null }> {
  const read = (path: string) => readFile(join(dir, path), "utf8").then((t) => t.slice(0, 4000)).catch(() => null);
  const licenceFile = files.find((f) => /^(LICEN[CS]E|COPYING)(\.(md|txt))?$/i.test(f));
  const licenceText = licenceFile ? await read(licenceFile) : null;
  let manifestLicence: string | null = null;
  if (files.includes("package.json")) {
    try {
      // The whole manifest: a truncated one would not parse.
      const text = await readFile(join(dir, "package.json"), "utf8").catch(() => "{}");
      const pkg = JSON.parse(text) as { license?: unknown };
      if (typeof pkg.license === "string") manifestLicence = pkg.license;
    } catch {
      /* not JSON: leave it unknown */
    }
  }
  return { licenceText, manifestLicence };
}

function unavailable(reason: string): CodeHealthResult {
  return { report: null, checks: [codeHealthUnavailable(reason), routeProtectionUnavailable(reason)], productMap: null, unavailable: reason };
}
