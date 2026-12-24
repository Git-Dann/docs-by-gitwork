/**
 * Documents carry the business's brand all the way through (CLAUDE.md §423).
 *
 * Every builder that writes something a client reads is run here twice: as a made-up business,
 * "Acme Studio Ltd", where the output must not say Gitwork anywhere; and as Gitwork, where the
 * output must be exactly what it was. The only "gitwork" allowed in Acme's output is the short
 * list of technical strings below, which a reader never sees.
 */
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { TEMPLATES_BY_TYPE } from "@/lib/templates";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import {
  GITWORK_IDENTITY,
  careIntakeAddress,
  reportBrand,
  rebrandValue,
  supplierSignatureVariable,
  supportAuthorLabel,
  workspaceIdentity,
} from "@/lib/workspace-identity";
import { resolveDocTheme } from "@/lib/doc-theme";
import { signoffBrandLabel, signoffBrandToggleLabel } from "@/lib/sections/signoff-footer";
import { getDefaultCtaPayload, getDefaultLinkPayload } from "@/server/proposals";
import {
  emailBrandFor,
  renderLinkExpiredEmailHtml,
  renderSignatureRequestEmailHtml,
  renderSignedCompletionEmailHtml,
  type EmailBrand,
} from "@/server/email-templates";
import { backupFootnote, renderDocumentToHtml } from "@/server/document-to-html";
import { backupFolderNameFor, clientArchiveFolderNameFor } from "@/server/google-drive-backup";
import { buildGitworkPressTemplate, PRESS_COVERS } from "@/server/documents/press-template";
import { supportDraftSystemPrompt } from "@/server/support-draft-prompt";
import type { ProposalDocument } from "@/types/proposal";

/**
 * Technical strings that contain the word and are never shown: stored enum values a renderer
 * maps to a label, and the comment Press uses to find its own cover in the XML.
 */
const TECHNICAL = [/"?GITWORK"?$/, /^CLIENT_X_GITWORK$/, /^gitwork$/];
const PRESS_TECHNICAL = /<!--\/?gitwork-cover-->/g;

const acme = workspaceIdentity({
  slug: "acme",
  name: "Acme Studio Ltd",
  branding: parseWorkspaceBranding({
    companyName: "Acme Studio Ltd",
    accentHex: "#0E7C66",
    docPrimaryHex: "#7A1F5C",
    docHeadingFont: "dm-serif-display",
    legal: { legalName: "Acme Studio Ltd", email: "hello@acme.test", website: "acme.test", companyNumber: "07654321" },
  }),
});
const acmeTheme = resolveDocTheme(acme, parseWorkspaceBranding({ docPrimaryHex: "#7A1F5C", docHeadingFont: "dm-serif-display" }));

/** Every string in a value, with its path, that mentions Gitwork and is not a technical string. */
function leftovers(value: unknown, path = "$"): string[] {
  if (typeof value === "string") {
    return /gitwork/i.test(value) && !TECHNICAL.some((re) => re.test(value)) ? [`${path}: ${value.slice(0, 120)}`] : [];
  }
  if (Array.isArray(value)) return value.flatMap((v, i) => leftovers(v, `${path}[${i}]`));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => leftovers(v, `${path}.${k}`));
  return [];
}

function emails(brand?: EmailBrand) {
  const b = brand ? { brand } : {};
  return [
    renderSignatureRequestEmailHtml({
      documentTitle: "SOW",
      clientFirstName: "Ana",
      signingUrl: "https://docs.acme.test/sign/abc",
      senderName: "Harry",
      expiresAtFormatted: "1 January 2027",
      ...b,
    }),
    renderLinkExpiredEmailHtml({ documentTitle: "SOW", clientFirstName: "Ana", reissueUrl: "https://docs.acme.test/r", ...b }),
    renderSignedCompletionEmailHtml({ documentTitle: "SOW", clientFirstName: "Ana", ...b }),
  ];
}

function sampleDoc(): ProposalDocument {
  const sections = TEMPLATES_BY_TYPE.SOW.map((bp, i) => ({
    id: `s${i}`,
    key: bp.key,
    title: bp.title,
    description: bp.description,
    sortOrder: i,
    isVisible: true,
    data: bp.data,
  }));
  return {
    id: "d1",
    title: "Website rebuild",
    documentType: "SOW",
    version: "v1.0",
    status: "DRAFT",
    updatedAt: "2026-12-01T00:00:00.000Z",
    sections,
    metadata: {},
    summary: "",
    assets: [],
    costLineItems: [],
    ctas: [],
    links: [],
    timelinePhases: [],
  } as unknown as ProposalDocument;
}

describe("another business's documents never say Gitwork", () => {
  it.each(Object.keys(TEMPLATES_BY_TYPE))("%s blueprint, as written for the business", (type) => {
    const blueprints = TEMPLATES_BY_TYPE[type as keyof typeof TEMPLATES_BY_TYPE];
    expect(leftovers(rebrandValue(blueprints, acme))).toEqual([]);
  });

  it("proposal links and calls to action", () => {
    expect(leftovers(rebrandValue(getDefaultLinkPayload(), acme))).toEqual([]);
    expect(leftovers(rebrandValue(getDefaultCtaPayload(), acme))).toEqual([]);
  });

  it("a new signature block's DocuSeal field", () => {
    expect(supplierSignatureVariable(acme)).toBe("Supplier Signature");
    expect(JSON.stringify(rebrandValue(TEMPLATES_BY_TYPE.NDA, acme))).toContain('"variableName":"Supplier Signature"');
  });

  it("the sign-off strip", () => {
    expect(signoffBrandLabel(acme)).toBe("Acme Studio Ltd");
    expect(signoffBrandToggleLabel(acme)).not.toMatch(/gitwork/i);
  });

  it("the e-sign emails, in the document colour", () => {
    const brand = emailBrandFor(acme, "https://app.acme.test", acmeTheme);
    expect(brand.accentHex).toMatch(/^#[0-9A-F]{6}$/i);
    for (const html of emails(brand)) {
      expect(html).not.toMatch(/gitwork/i);
      expect(html).not.toContain("#6B52FF");
      expect(html).toContain(brand.accentHex!);
    }
  });

  it.each(PRESS_COVERS)("the Press template, %s cover", async (cover) => {
    const bytes = await buildGitworkPressTemplate({
      title: "Proposal",
      clientName: "Client Co",
      cover,
      preparedBy: "Harry",
      date: new Date("2026-12-01T00:00:00Z"),
      identity: acme,
      theme: acmeTheme,
    });
    const files = unzipSync(new Uint8Array(bytes));
    for (const [name, data] of Object.entries(files)) {
      expect(name).not.toMatch(/gitwork/i);
      if (!/\.(xml|rels)$/.test(name)) continue;
      expect(strFromU8(data).replace(PRESS_TECHNICAL, ""), name).not.toMatch(/gitwork/i);
    }
  });

  it("the Drive backup copy and its folders", () => {
    const { html } = renderDocumentToHtml(rebrandValue(sampleDoc(), acme), { identity: acme, theme: acmeTheme });
    expect(html.match(/.{60}gitwork.{60}/gi) ?? []).toEqual([]);
    expect(html).toContain("for Acme Studio Ltd");
    expect(html).toContain("font-family:'DM Serif Display'");
    expect(backupFolderNameFor(acme)).toBe("Acme Studio Ltd Docs Backup");
    expect(clientArchiveFolderNameFor(acme)).toBe("Acme Studio Ltd Client Archives");
  });

  it("who a Pulse report is from", () => {
    expect(reportBrand(acme)).toMatchObject({ companyName: "Acme Studio Ltd", href: expect.stringContaining("acme.test") });
    expect(JSON.stringify(reportBrand(acme))).not.toMatch(/gitwork/i);
  });

  it("Care: who a reply is from, the intake address, the draft prompt", () => {
    expect(supportAuthorLabel(acme)).toBe("Acme Studio Ltd Support");
    expect(careIntakeAddress(acme, "big-client")).toBe("hello+big-client@acme.test");
    const prompt = supportDraftSystemPrompt(acme);
    expect(prompt).not.toMatch(/gitwork/i);
    expect(prompt).toContain("Sign off as: Acme Studio Ltd Support");
  });

  it("Care shows no intake address rather than one at Gitwork, when the business gave no email", () => {
    const bare = workspaceIdentity({ slug: "bare", name: "Bare", branding: parseWorkspaceBranding(null) });
    expect(careIntakeAddress(bare, "x")).toBeNull();
  });

  it("a Gitwork contact the pairs cannot map becomes the business's own", () => {
    const out = rebrandValue({ body: "Write to privacy@gitwork.co.uk or see https://gitwork.io/terms." }, acme);
    expect(out.body).toBe("Write to hello@acme.test or see https://acme.test.");
  });
});

describe("Gitwork-unchanged: the same builders, as Gitwork", () => {
  it("blueprints are untouched", () => {
    for (const blueprints of Object.values(TEMPLATES_BY_TYPE)) {
      expect(rebrandValue(blueprints, GITWORK_IDENTITY)).toBe(blueprints);
    }
  });

  it("signature field, sign-off strip, report footer, Care", () => {
    expect(supplierSignatureVariable(GITWORK_IDENTITY)).toBe("Gitwork Signature");
    expect(signoffBrandLabel(GITWORK_IDENTITY)).toBe("Docs by Gitwork");
    expect(signoffBrandToggleLabel(GITWORK_IDENTITY)).toBe("Show Gitwork branding block");
    expect(reportBrand(GITWORK_IDENTITY)).toBeUndefined();
    expect(supportAuthorLabel(GITWORK_IDENTITY)).toBe("Gitwork Support");
    expect(careIntakeAddress(GITWORK_IDENTITY, "big-client")).toBe("support+big-client@gitwork.co.uk");
    expect(supportDraftSystemPrompt(GITWORK_IDENTITY)).toContain(
      "You are a professional support agent at Gitwork, a UK-based design-and-build digital agency.",
    );
  });

  it("emails carry no accent swap, even if a theme were passed", () => {
    expect(emailBrandFor(GITWORK_IDENTITY, "https://foundry.gitwork.co.uk", acmeTheme).accentHex).toBeUndefined();
    expect(emails(emailBrandFor(GITWORK_IDENTITY, undefined, acmeTheme))).toEqual(emails());
  });

  it("the Drive backup copy and folders", () => {
    const doc = sampleDoc();
    expect(renderDocumentToHtml(doc, { identity: GITWORK_IDENTITY, theme: acmeTheme })).toEqual(renderDocumentToHtml(doc));
    expect(renderDocumentToHtml(doc).html).toContain(
      "Backed up automatically from Foundry by Gitwork. Edits made here are not synced back.",
    );
    expect(backupFootnote(null)).toBe(backupFootnote(GITWORK_IDENTITY));
    expect(backupFolderNameFor(GITWORK_IDENTITY)).toBe("Foundry Docs Backup");
    expect(clientArchiveFolderNameFor(GITWORK_IDENTITY)).toBe("Foundry Client Archives");
  });
});
