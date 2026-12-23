/**
 * Content-Security-Policy violation reports (§438).
 *
 * The policy in next.config.ts runs in report-only mode, so it blocks nothing; browsers post what
 * WOULD have been blocked to /api/csp-report. Each report becomes one short log line
 * (`docker logs foundry | grep csp-violation`), so the policy can be narrowed to what the app
 * really loads before it is enforced. Nothing is stored in the database: browsers send one report
 * per violation, per page load.
 *
 * Only the directive, the blocked origin and the page's path are kept: never a full URL, a query
 * string or a script sample, which could carry tokens or personal data.
 */

export interface CspViolation {
  directive: string;
  blocked: string;
  page: string;
}

/** The origin of a URL, or the keyword a browser sends instead ("inline", "eval", "data"). */
function originOf(value: unknown): string {
  if (typeof value !== "string" || !value) return "unknown";
  if (!value.includes(":") || /^(inline|eval|wasm-eval|trusted-types-[a-z-]+)$/.test(value)) return value.slice(0, 40);
  try {
    const u = new URL(value);
    if (u.protocol === "http:" || u.protocol === "https:" || u.protocol === "wss:" || u.protocol === "ws:") return u.origin;
    return u.protocol.replace(/:$/, "");
  } catch {
    return value.split(":")[0].slice(0, 40);
  }
}

function pathOf(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  try {
    // Ids in a path are not secrets here (they need a session), but share tokens are: collapse
    // any long segment so a /docs/<token> page never puts the token in a log.
    return new URL(value).pathname
      .split("/")
      .map((seg) => (seg.length >= 20 ? ":id" : seg))
      .join("/")
      .slice(0, 200);
  } catch {
    return "unknown";
  }
}

function fromLegacy(r: Record<string, unknown>): CspViolation {
  return {
    directive: String(r["effective-directive"] ?? r["violated-directive"] ?? "unknown").split(" ")[0].slice(0, 40),
    blocked: originOf(r["blocked-uri"]),
    page: pathOf(r["document-uri"]),
  };
}

function fromReportingApi(b: Record<string, unknown>): CspViolation {
  return {
    directive: String(b.effectiveDirective ?? "unknown").slice(0, 40),
    blocked: originOf(b.blockedURL),
    page: pathOf(b.documentURL),
  };
}

/**
 * Both shapes browsers send: the older `application/csp-report` (`{"csp-report": {...}}`) and the
 * Reporting API's `application/reports+json` (an array of `{type: "csp-violation", body}`).
 * Anything else is ignored. At most 20 violations are read from one post.
 */
export function parseCspReports(payload: unknown): CspViolation[] {
  if (Array.isArray(payload)) {
    return payload
      .filter((r): r is { type: string; body: Record<string, unknown> } =>
        !!r && typeof r === "object" && (r as { type?: unknown }).type === "csp-violation" &&
        !!(r as { body?: unknown }).body && typeof (r as { body?: unknown }).body === "object")
      .slice(0, 20)
      .map((r) => fromReportingApi(r.body));
  }
  if (payload && typeof payload === "object") {
    const legacy = (payload as Record<string, unknown>)["csp-report"];
    if (legacy && typeof legacy === "object") return [fromLegacy(legacy as Record<string, unknown>)];
  }
  return [];
}

/** A per-address limit held in memory: reports are logged, never stored, so a DB limiter is overkill. */
const WINDOW_MS = 60_000;
const PER_WINDOW = 30;
const hits = new Map<string, { start: number; count: number }>();

export function allowCspReport(key: string, now = Date.now()): boolean {
  const h = hits.get(key);
  if (!h || now - h.start >= WINDOW_MS) {
    if (hits.size > 5_000) hits.clear(); // never grows without bound
    hits.set(key, { start: now, count: 1 });
    return true;
  }
  h.count += 1;
  return h.count <= PER_WINDOW;
}
