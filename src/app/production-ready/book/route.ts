import { NextResponse } from "next/server";
import { DEFAULT_BOOKING_URL } from "@/server/pulse-embed-config";
import { getPulseEmbedWorkspaceConfig } from "@/server/pulse-embed-workspace";

/**
 * /production-ready/book — a stable, shareable "book an audit" link (§249).
 *
 * The booking page itself is a long Google Calendar URL that Settings can change at any
 * time. The Markdown copy of the page, llms.txt and the JSON-LD need a link that will still
 * be right after it changes, and that an assistant can quote without mangling. This is it: a
 * 307 to whatever the workspace has configured — the same value BookingLink and the scanner's
 * "Book a call" read — or the default when there is none or the database cannot be reached.
 *
 * Dynamic on purpose (the configured URL lives in the database), which is also why the page
 * does not use it for its own buttons: those must work with no JavaScript and no request to
 * us, so they render the default and upgrade client-side (booking-link.tsx).
 *
 * Temporary (307), not permanent: a browser must not cache the destination, or changing the
 * booking link in Settings would not reach anyone who had clicked before.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  let target = DEFAULT_BOOKING_URL;
  try {
    const config = await getPulseEmbedWorkspaceConfig();
    if (config.bookingUrl) target = config.bookingUrl;
  } catch {
    /* a working link beats a correct one that isn't there */
  }
  return NextResponse.redirect(target, {
    status: 307,
    headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}
