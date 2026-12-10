import { llmsFullTxt } from "../production-ready/formats";

/**
 * /llms-full.txt — llms.txt with the /production-ready page inlined as Markdown (§251).
 *
 * Not part of the llmstxt.org proposal itself; a convention Mintlify started with Anthropic
 * for docs sites, which some agents fetch in preference to llms.txt because it needs no
 * second request. It costs nothing here, since both files come from the same content module.
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(llmsFullTxt(), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
