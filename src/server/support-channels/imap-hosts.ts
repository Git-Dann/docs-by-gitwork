/**
 * The IMAP and SMTP servers a Care email connector talks to must be public addresses (§429).
 *
 * The host is typed in by whoever sets the connector up, and the server then connects to it on a
 * schedule, so a private address (the VPS's own Postgres, a metadata endpoint, anything on the
 * Docker network) would turn the sync into a way to reach inside. The same rule as every other
 * outbound address a business supplies: `assertOutboundHost`, which lets Gitwork's own workspace
 * through.
 *
 * Kept apart from `imap.ts` so `support.ts` can check on save without loading imapflow.
 */
import { assertOutboundHost } from "@/server/outbound-url";

export interface ImapHosts {
  imapHost?: unknown;
  smtpHost?: unknown;
}

/** Check whichever of the two hosts the config names. Throws a 400 for a private address. */
export async function assertImapHostsPublic(
  cfg: ImapHosts | null | undefined,
  workspaceId: string,
  only?: "imap" | "smtp",
): Promise<void> {
  if (!cfg) return;
  if (only !== "smtp" && typeof cfg.imapHost === "string" && cfg.imapHost.trim()) {
    await assertOutboundHost(cfg.imapHost.trim(), workspaceId, "The IMAP server");
  }
  if (only !== "imap" && typeof cfg.smtpHost === "string" && cfg.smtpHost.trim()) {
    await assertOutboundHost(cfg.smtpHost.trim(), workspaceId, "The SMTP server");
  }
}
