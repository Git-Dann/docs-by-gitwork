/**
 * Addresses a business types in that the server then connects to (§353): the local AI server's
 * URL and a custom SMTP host. Until Dec 2026 both took any string, so an Admin of any business
 * could point the server at an address inside the box (the database, the app's own port, a cloud
 * metadata endpoint) and, for the AI URL, read back what answered: prompts were posted there and
 * the reply handed back.
 *
 * Only Gitwork's own workspace may use a private address, because a model running on the same
 * box is a real setup for Gitwork and nobody else. Everyone else gets the same public-host rule
 * the uptime monitors use (`assertPublicHost`).
 */

import { assertPublicHost, UrlNotScannableError } from "@/server/pulse-lite/url-guard";
import { isIP } from "node:net";
import { isGitworkWorkspace } from "@/server/workspaces/home";

export class UnsafeOutboundAddressError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "UnsafeOutboundAddressError";
  }
}

type Lookup = Parameters<typeof assertPublicHost>[1];

/** Refuse a host the server must not connect to on a business's behalf. */
export async function assertOutboundHost(
  host: string,
  workspaceId: string,
  what: string,
  lookup?: Lookup,
): Promise<void> {
  if (await isGitworkWorkspace(workspaceId)) return;
  try {
    await assertPublicHost(host, lookup);
  } catch (err) {
    if (err instanceof UrlNotScannableError) {
      throw new UnsafeOutboundAddressError(`${what} must be a public address on the internet, not one inside a private network.`);
    }
    throw err;
  }
}

/**
 * Check a host and say what to connect to: the address that was checked, with the hostname kept
 * for TLS. Connecting by the hostname again would resolve it a second time, and a DNS answer that
 * changed in between (a rebinding) would reach the private address the check refused. Gitwork's
 * own workspace connects to the host as typed, as `assertOutboundHost` allows.
 */
export async function pinOutboundHost(
  host: string,
  workspaceId: string,
  what: string,
  lookup?: Lookup,
): Promise<{ host: string; servername?: string }> {
  if (await isGitworkWorkspace(workspaceId)) return { host };
  let checked: { hostname: string; addresses: string[] };
  try {
    checked = await assertPublicHost(host, lookup);
  } catch (err) {
    if (err instanceof UrlNotScannableError) {
      throw new UnsafeOutboundAddressError(`${what} must be a public address on the internet, not one inside a private network.`);
    }
    throw err;
  }
  if (isIP(checked.hostname)) return { host: checked.hostname };
  return { host: checked.addresses[0], servername: checked.hostname };
}

/** The same for a URL: http(s) only, then the host rule above. */
export async function assertOutboundUrl(raw: string, workspaceId: string, what: string, lookup?: Lookup): Promise<void> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeOutboundAddressError(`${what} isn't a valid URL.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UnsafeOutboundAddressError(`${what} must start with http:// or https://.`);
  }
  await assertOutboundHost(url.hostname.replace(/^\[|\]$/g, ""), workspaceId, what, lookup);
}

/**
 * The URL to call for a LOCAL provider, or null when this workspace may not call it. Checked at
 * call time as well as on save, because a hostname can be pointed somewhere else after it passed.
 * The unset default (localhost) is Gitwork's alone for the same reason.
 */
export async function safeLocalLlmUrl(stored: string | null | undefined, workspaceId: string, lookup?: Lookup): Promise<string | null> {
  const url = stored?.trim() || "http://localhost:11434/v1";
  try {
    await assertOutboundUrl(url, workspaceId, "The local AI server", lookup);
    return url;
  } catch (err) {
    if (err instanceof UnsafeOutboundAddressError) return null;
    throw err;
  }
}

/**
 * For AI calls that don't go through `completeText` (Pulse, Study and the fix agent build their
 * own client from the config): a LOCAL provider's URL is the business's own setting, so it is
 * re-checked here, where the workspace is known, before anything is sent to it (§353).
 */
export async function assertSafeAiBaseUrl(
  config: { provider: string; baseUrl?: string | null },
  workspaceId: string,
): Promise<void> {
  if (config.provider !== "LOCAL") return;
  if (!(await safeLocalLlmUrl(config.baseUrl, workspaceId))) {
    throw Object.assign(
      new Error("The local AI server must be a public address on the internet. Change it in Settings → Integrations."),
      { status: 400 },
    );
  }
}
