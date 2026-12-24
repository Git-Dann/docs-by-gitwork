import { CATEGORIES } from "../pulse-checks/categories";
import type { PulseScanCheckInput, DeployAgentInsights } from "@/types/pulse";
import { fetchScannableUrl } from "@/server/pulse-lite/url-guard";

const VERCEL_API = "https://api.vercel.com";
const FETCH_TIMEOUT_MS = 8_000;

/**
 * The data, or the reason there is none. It used to return null for both a failed call and
 * "no data", so a Vercel outage or a revoked token read as a project with no deployments and
 * the collector was recorded as having run cleanly (§430).
 */
async function vercelFetch<T>(path: string, token: string): Promise<{ data: T } | { error: string }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`${VERCEL_API}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (!res.ok) return { error: `Vercel API returned HTTP ${res.status}` };
    return { data: (await res.json()) as T };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Vercel API request failed" };
  }
}

interface VercelDeployment {
  uid: string;
  url: string;
  state: "BUILDING" | "ERROR" | "INITIALIZING" | "QUEUED" | "READY" | "CANCELED";
  buildingAt?: number;
  ready?: number;
  createdAt: number;
  target?: "production" | "staging" | null;
}

/**
 * Production deployments that finished, and how many failed. A cancelled or running build is
 * neither, and a failed preview on somebody's branch never reached customers.
 */
export function productionOutcomes(deployments: Pick<VercelDeployment, "state" | "target">[]): { finished: number; failed: number } {
  const finished = deployments.filter((d) => d.target === "production" && (d.state === "READY" || d.state === "ERROR"));
  return { finished: finished.length, failed: finished.filter((d) => d.state === "ERROR").length };
}

interface VercelDeploymentsResponse {
  deployments: VercelDeployment[];
}

interface VercelBuildLog {
  text: string;
  type: "output" | "error" | "warning";
}

interface VercelBuildLogsResponse {
  logs?: VercelBuildLog[];
}

function extractWarnings(logs: VercelBuildLog[]): string[] {
  const warnings: string[] = [];
  for (const log of logs) {
    const text = log.text ?? "";
    if (
      log.type === "warning" ||
      /warning|deprecated|ts-ignore|@ts-expect/i.test(text)
    ) {
      const clean = text.replace(/\x1b\[[0-9;]*m/g, "").trim();
      if (clean.length > 10 && clean.length < 200) {
        warnings.push(clean);
      }
    }
  }
  return [...new Set(warnings)].slice(0, 10);
}

/**
 * Returns the response headers, or the reason there are none. A bare `{}` could
 * not tell "this host sent no platform headers" (so it is not Vercel) from "the
 * HEAD request failed" (so we have no idea) — and the caller read both as
 * "not Vercel", quietly downgrading an unreachable host to a clean skip.
 */
async function fetchHeaders(url: string): Promise<{ headers: Record<string, string>; error?: string }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetchScannableUrl(url, {
      method: "HEAD",
      headers: { "User-Agent": "Gitwork-Pulse/1.0" },
      signal: controller.signal,
      redirect: "follow",
    });
    clearTimeout(timer);
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    return { headers };
  } catch (error) {
    return { headers: {}, error: error instanceof Error ? error.message : "HEAD request failed" };
  }
}

/** Detect hosting platform from HTTP response headers. */
function detectPlatformFromHeaders(
  headers: Record<string, string>,
): DeployAgentInsights["platform"] {
  const server = headers["server"]?.toLowerCase() ?? "";
  if (headers["x-vercel-id"] || headers["x-vercel-cache"] || server.includes("vercel")) return "vercel";
  if (headers["x-nf-request-id"] || server.includes("netlify")) return "netlify";
  if (headers["railway-request-id"] || headers["x-railway-request-id"]) return "railway";
  // Catch-all for other detected hosting (Cloudflare, Render, Fly, GitHub Pages, Heroku, AWS…)
  if (
    headers["cf-ray"] ||
    server.includes("github") ||
    headers["x-render-origin-server"] ||
    headers["fly-request-id"] ||
    (headers["via"] && headers["via"].includes("vegur")) || // Heroku
    headers["x-amz-cf-id"] ||
    headers["x-amz-request-id"]
  ) return "other";
  return null;
}

export interface DeployAgentOptions {
  /**
   * Use the server's VERCEL_TOKEN. That token is Gitwork's own Vercel account, so it is only
   * for a scan in Gitwork's workspace: any other business (or the anonymous public scan)
   * scanning a Gitwork `*.vercel.app` host would otherwise be handed Gitwork's deployment
   * history and build logs (§430). Default false.
   */
  useEnvVercelToken?: boolean;
}

export async function runDeployAgent(
  urlOrAppName: string,
  options: DeployAgentOptions = {},
): Promise<{ checks: PulseScanCheckInput[]; insights: DeployAgentInsights; collectorError?: string }> {
  const token = options.useEnvVercelToken ? process.env.VERCEL_TOKEN?.trim() : undefined;
  const checks: PulseScanCheckInput[] = [];

  const rawUrl = urlOrAppName.startsWith("http") ? urlOrAppName : `https://${urlOrAppName}`;
  const hostname = new URL(rawUrl).hostname;

  const isVercelHostname = /\.vercel\.app$/i.test(hostname);
  let isVercel = isVercelHostname;
  let detectedPlatform: DeployAgentInsights["platform"] = isVercelHostname ? "vercel" : null;

  let headerProbeError: string | undefined;
  if (!isVercelHostname) {
    const probe = await fetchHeaders(rawUrl);
    headerProbeError = probe.error;
    detectedPlatform = detectPlatformFromHeaders(probe.headers);
    isVercel = detectedPlatform === "vercel";
  }

  if (!isVercel || !token) {
    return {
      checks: [],
      insights: {
        platform: detectedPlatform,
        recentDeployments: null,
        failedDeployments: null,
        avgBuildMs: null,
        buildWarnings: [],
        recentErrorPatterns: [],
      },
      // Only a failed probe is a collector failure. A successful probe that found
      // no Vercel signals is a real, correct answer, and a missing VERCEL_TOKEN is
      // a configuration choice — neither is an error.
      ...(headerProbeError ? { collectorError: `platform detection failed: ${headerProbeError}` } : {}),
    };
  }

  const appName = hostname.replace(/\.vercel\.app$/, "");

  const deploymentsResult = await vercelFetch<VercelDeploymentsResponse>(
    `/v6/deployments?app=${encodeURIComponent(appName)}&limit=15`,
    token,
  );
  if ("error" in deploymentsResult) {
    return {
      checks: [],
      insights: {
        platform: "vercel",
        recentDeployments: null,
        failedDeployments: null,
        avgBuildMs: null,
        buildWarnings: [],
        recentErrorPatterns: [],
      },
      collectorError: `Vercel deployments could not be read: ${deploymentsResult.error}`,
    };
  }

  const deployments = deploymentsResult.data.deployments ?? [];
  const recentDeployments = deployments.length;
  const production = productionOutcomes(deployments);
  const failedDeployments = production.failed;
  const readyDeployments = deployments.filter((d) => d.state === "READY" && d.ready && d.buildingAt);
  const avgBuildMs =
    readyDeployments.length > 0
      ? Math.round(
          readyDeployments.reduce((sum, d) => sum + (d.ready! - d.buildingAt!), 0) /
            readyDeployments.length,
        )
      : null;

  // Deployment frequency / success rate check
  if (production.finished > 0) {
    const successRate = (production.finished - failedDeployments) / production.finished;
    checks.push({
      category: CATEGORIES.INFRASTRUCTURE,
      checkKey: "deployment_success_rate",
      label: "Deployment success rate",
      status: successRate >= 0.9 ? "PASS" : successRate >= 0.7 ? "WARN" : "FAIL",
      detail: `${production.finished - failedDeployments} of the last ${production.finished} finished production deployments succeeded (${Math.round(successRate * 100)}%).`,
    });
  }

  // Build time check
  if (avgBuildMs !== null) {
    const avgBuildSec = avgBuildMs / 1000;
    checks.push({
      category: CATEGORIES.INFRASTRUCTURE,
      checkKey: "build_time",
      label: "Average build time",
      // A few minutes is ordinary for a real app, and a slow build is a cost, not a fault.
      status: avgBuildSec < 300 ? "PASS" : "WARN",
      detail: `Average build time: ${Math.round(avgBuildSec)}s. ${avgBuildSec >= 300 ? "Slow builds delay deployments and increase costs." : ""}`.trim(),
    });
  }

  // Fetch build logs from the most recent successful deployment
  let buildWarnings: string[] = [];
  let logsError: string | undefined;
  const latestReady = deployments.find((d) => d.state === "READY");
  if (latestReady) {
    const logsResult = await vercelFetch<VercelBuildLogsResponse>(
      `/v2/deployments/${encodeURIComponent(latestReady.uid)}/events`,
      token,
    );
    if ("error" in logsResult) {
      logsError = `Vercel build logs could not be read: ${logsResult.error}`;
    } else if (logsResult.data.logs) {
      buildWarnings = extractWarnings(logsResult.data.logs);
    }

    if (buildWarnings.length > 0) {
      checks.push({
        category: CATEGORIES.CODE_QUALITY,
        checkKey: "build_warnings",
        label: "Build warnings in latest deployment",
        status: buildWarnings.length > 10 ? "FAIL" : "WARN",
        detail: `${buildWarnings.length} build warning${buildWarnings.length !== 1 ? "s" : ""} detected in the latest deployment.`,
        evidence: buildWarnings.slice(0, 3).join(" | "),
      });
    }
  }

  return {
    checks,
    insights: {
      platform: "vercel",
      recentDeployments,
      failedDeployments,
      avgBuildMs,
      buildWarnings,
      recentErrorPatterns: [],
    },
    ...(logsError ? { collectorError: logsError } : {}),
  };
}
