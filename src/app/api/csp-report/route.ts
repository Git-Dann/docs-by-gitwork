import { NextResponse } from "next/server";
import { allowCspReport, parseCspReports } from "@/lib/csp-report";
import { clientIpFrom } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

const MAX_BYTES = 16 * 1024;

/**
 * POST /api/csp-report: where browsers send Content-Security-Policy violation reports (§438).
 * Public by necessity (a browser sends them with no credentials). It reads no workspace data,
 * stores nothing, and answers 204 whatever it is sent; see src/lib/csp-report.ts.
 */
export async function POST(req: Request) {
  const none = new NextResponse(null, { status: 204 });
  const ip = clientIpFrom(req.headers) ?? "unknown";
  if (!allowCspReport(ip)) return none;
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_BYTES) return none;
  let payload: unknown;
  try {
    const text = await req.text();
    if (text.length > MAX_BYTES) return none;
    payload = JSON.parse(text);
  } catch {
    return none;
  }
  for (const v of parseCspReports(payload)) {
    console.warn(`csp-violation ${JSON.stringify(v)}`);
  }
  return none;
}
