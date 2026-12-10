import { llmsTxt } from "../production-ready/formats";

/**
 * /llms.txt (llmstxt.org) — what this host is, for LLMs and answer engines (§251).
 *
 * Was a static file in public/ that described Foundry as a private platform and sent readers
 * to gitwork.co.uk, so an assistant asked "who can audit my AI-built app?" learned nothing
 * useful here. It now leads with the production-readiness audit and is generated from the
 * same content module as /production-ready, so the check count and the facts cannot drift
 * from the page. It still says, as before, that the rest of the host is private.
 *
 * `text/plain` because it is a .txt file and that is what every consumer expects; the body
 * is Markdown, as the convention specifies. Static: prerendered at build.
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(llmsTxt(), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
