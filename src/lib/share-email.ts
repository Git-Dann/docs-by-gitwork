/**
 * "Email it to the client" (§342): a `mailto:` that opens the person's own mail app with the share
 * link written into a short, plain note. Their mail client sends it, from their own address, so it
 * reads as from them and lands in their Sent folder; Foundry sends nothing.
 */

export interface ShareEmail {
  /** The client's address; empty opens a draft with no recipient. */
  to: string | null;
  /** The person it's addressed to, for the greeting. */
  toName: string | null;
  /** Shown in the subject and the note, e.g. "Invoice INV-2026-004". */
  documentLabel: string;
  url: string;
  /** Who is sending it, for the sign-off. */
  fromName: string | null;
  /** The business, for the subject. */
  businessName: string;
}

const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] || null;

export function shareEmailHref(e: ShareEmail): string {
  const subject = `${e.documentLabel} from ${e.businessName}`;
  const greeting = firstName(e.toName) ? `Hi ${firstName(e.toName)},` : "Hello,";
  const body = [
    greeting,
    "",
    `Here is ${e.documentLabel}:`,
    e.url,
    "",
    "You can read it in your browser, or download it as a Word document from the same page.",
    "",
    "Thanks,",
    e.fromName?.trim() || e.businessName,
  ].join("\n");
  // A mailto address must not carry anything that could add recipients or headers.
  const to = e.to && /^[^\s@,;?&]+@[^\s@,;?&]+\.[^\s@,;?&]+$/.test(e.to.trim()) ? e.to.trim() : "";
  return `mailto:${encodeURIComponent(to).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
