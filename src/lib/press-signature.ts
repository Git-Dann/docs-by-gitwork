/**
 * Signatures in Press (§344): the DocuSeal fields Insert → Signature puts in a document, and the
 * reading of them back out when the document is sent.
 *
 * DocuSeal reads "text tags" out of an uploaded .docx: `{{Name;role=Client;type=signature}}`
 * becomes a field for the submitter whose role is `Client`, placed where the text sits and sized
 * by it. So a Press document carries its own signature fields as ordinary text, which survives
 * every edit and every save, and the send step only has to find which roles the document asks
 * for. Pure: the editor builds the HTML it inserts from here, the route reads the roles from here.
 */

/** The two parties every agreement has. Any other role a user types into a tag is honoured too. */
export const PRESS_SIGN_ROLES = { client: "Client", company: "Company" } as const;

export type PressSignField = "signature" | "text" | "date";

/** One DocuSeal text tag. A role or name can't carry the tag's own `;`, `=`, `{` or `}`. */
export function signTag(name: string, role: string, type: PressSignField): string {
  const clean = (s: string) => s.replace(/[;={}]/g, " ").replace(/\s+/g, " ").trim();
  return `{{${clean(name)};role=${clean(role)};type=${type}}}`;
}

/** Every role a document's text asks to sign, in order of first appearance. */
export function rolesInText(text: string): string[] {
  const roles: string[] = [];
  for (const match of text.matchAll(/\{\{[^{}]*?;\s*role\s*=\s*([^;{}]+?)\s*(?:;[^{}]*)?\}\}/g)) {
    const role = match[1]!.trim();
    if (role && !roles.some((r) => r.toLowerCase() === role.toLowerCase())) roles.push(role);
  }
  return roles;
}

/** The visible text of a .docx body: every `<w:t>` run in order, so a tag split across runs reads whole. */
export function docxText(documentXml: string): string {
  const unescape = (s: string) =>
    s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  return documentXml
    .split(/<\/w:p>/)
    .map((p) => [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => unescape(m[1]!)).join(""))
    .join("\n");
}

// ── What Insert puts in the document ─────────────────────────────────────────────────────────
// House style (the Gitwork design system artifact): a mono, tracked, signal-purple eyebrow over
// the field; the tag itself in quiet grey so the page reads as a signing block, not as code.

const SIGNAL = "#6B52FF";
const QUIET = "#8A8578";
const INK = "#0C0C18";

const eyebrow = (text: string) =>
  `<p style="font-family:'JetBrains Mono';font-size:8pt;color:${SIGNAL};letter-spacing:0.2em"><strong>${text.toUpperCase()}</strong></p>`;

function partyBlock(label: string, role: string): string {
  const field = (name: string, type: PressSignField, size = 9) =>
    `<span style="font-family:Inter;font-size:${size}pt;color:${QUIET}">${signTag(`${role} ${name}`, role, type)}</span>`;
  const row = (label: string, body: string) =>
    `<p style="font-family:Inter;font-size:9pt;color:${INK}">${label}&nbsp;&nbsp;${body}</p>`;
  return [
    eyebrow(label),
    `<p>${field("signature", "signature", 10)}</p>`,
    row("Name", field("name", "text")),
    row("Date", field("date", "date")),
  ].join("");
}

export type PressSignatureChoice = "both" | "client" | "company";

export const PRESS_SIGNATURE_CHOICES: { value: PressSignatureChoice; label: string }[] = [
  { value: "both", label: "Signature: both parties" },
  { value: "client", label: "Signature: client" },
  { value: "company", label: "Signature: us" },
];

/** The HTML Insert → Signature pastes at the cursor. Two parties sit side by side, as on paper. */
export function signatureBlockHtml(choice: PressSignatureChoice): string {
  const client = partyBlock("Signed for the client", PRESS_SIGN_ROLES.client);
  const company = partyBlock("Signed for us", PRESS_SIGN_ROLES.company);
  if (choice === "client") return client;
  if (choice === "company") return company;
  return `<table style="width:100%;border-collapse:collapse"><tr><td style="width:50%;vertical-align:top;border:none">${company}</td><td style="width:50%;vertical-align:top;border:none">${client}</td></tr></table><p></p>`;
}

/**
 * The same block as markdown, for writing into a saved .docx (the MCP's add_press_signature, §345):
 * a heading per party, then the signature, name and date fields.
 */
export function signatureMarkdown(choice: PressSignatureChoice): string {
  const party = (label: string, role: string) =>
    [
      `**${label.toUpperCase()}**`,
      signTag(`${role} signature`, role, "signature"),
      `Name ${signTag(`${role} name`, role, "text")}`,
      `Date ${signTag(`${role} date`, role, "date")}`,
    ].join("\n\n");
  const blocks: string[] = [];
  if (choice !== "company") blocks.push(party("Signed for the client", PRESS_SIGN_ROLES.client));
  if (choice !== "client") blocks.push(party("Signed for us", PRESS_SIGN_ROLES.company));
  return blocks.join("\n\n");
}
