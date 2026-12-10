/**
 * The e-sign emails carry the business that sent them (CLAUDE.md §271).
 *
 * `fixtures/esign-emails.gitwork.json` was rendered by the templates as they were BEFORE §271,
 * with the inputs below. A Gitwork email must still match it byte for byte, both when no brand
 * is passed (every existing caller) and when Gitwork's own brand is resolved and passed.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GITWORK } from "@/lib/gitwork";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import { GITWORK_IDENTITY, workspaceIdentity } from "@/lib/workspace-identity";
import {
  emailBrandFor,
  renderLinkExpiredEmailHtml,
  renderSignatureRequestEmailHtml,
  renderSignedCompletionEmailHtml,
  type EmailBrand,
} from "@/server/email-templates";

const golden = JSON.parse(readFileSync(join(__dirname, "fixtures", "esign-emails.gitwork.json"), "utf8")) as {
  request: string;
  expired: string;
  completion: string;
};

function render(brand?: EmailBrand) {
  const b = brand ? { brand } : {};
  return {
    request: renderSignatureRequestEmailHtml({
      documentTitle: "Statement of Work <v2>",
      clientFirstName: "Ana",
      signingUrl: "https://foundry.example/sign/abc",
      senderName: "Harry Brown",
      expiresAtFormatted: "1 January 2027",
      ...b,
    }),
    expired: renderLinkExpiredEmailHtml({
      documentTitle: "Statement of Work <v2>",
      clientFirstName: "Ana",
      reissueUrl: "https://foundry.example/reissue",
      ...b,
    }),
    completion: renderSignedCompletionEmailHtml({
      documentTitle: "Statement of Work <v2>",
      clientFirstName: "Ana",
      ...b,
    }),
  };
}

const acme = workspaceIdentity({
  slug: "acme",
  name: "Acme",
  branding: parseWorkspaceBranding({
    companyName: "Acme & Sons",
    markUrl: "/uploads/acme-mark.png",
    legal: { legalName: "Acme & Sons Ltd", companyNumber: "01234567", address: "1 Forge Lane, Leeds", website: "acme.test" },
    emailFooter: "Line one\nLine <two>",
  }),
});

describe("Gitwork-unchanged: e-sign emails", () => {
  it("render byte for byte as before when no brand is passed", () => {
    expect(render()).toEqual(golden);
  });

  it("render byte for byte as before with Gitwork's resolved brand", () => {
    const gitwork = workspaceIdentity({ slug: "gitwork", name: "Gitwork", branding: parseWorkspaceBranding(null) });
    expect(render(emailBrandFor(gitwork, "https://foundry.gitwork.co.uk"))).toEqual(golden);
    expect(render(emailBrandFor(GITWORK_IDENTITY))).toEqual(golden);
  });
});

describe("another business's e-sign emails", () => {
  const html = render(emailBrandFor(acme, "https://app.acme.test"));

  it("carry its own name, mark and small print", () => {
    for (const email of Object.values(html)) {
      expect(email).toContain('alt="Acme &amp; Sons"');
      expect(email).toContain(">Acme &amp; Sons</p>");
      expect(email).toContain('src="https://app.acme.test/uploads/acme-mark.png"');
      expect(email).toContain("Acme &amp; Sons Ltd · Company no. 01234567");
      expect(email).toContain("1 Forge Lane, Leeds");
      expect(email).toContain("Line one<br>Line &lt;two&gt;");
      expect(email).toContain('<a href="https://acme.test"');
    }
    expect(html.request).toContain("<title>Statement of Work &lt;v2&gt; for signature, from Acme &amp; Sons</title>");
  });

  it("never carry Gitwork's identity or its inline logo", () => {
    for (const email of Object.values(html)) {
      for (const marker of [GITWORK.name, GITWORK.companyNumber, GITWORK.vatNumber, GITWORK.website, "cid:gitwork-logo"]) {
        expect(email).not.toContain(marker);
      }
    }
  });

  it("leave the mark out rather than load an image a mail client cannot", () => {
    const noMark = workspaceIdentity({
      slug: "plain",
      name: "Plain",
      branding: parseWorkspaceBranding({ markUrl: "data:image/png;base64,AAAA" }),
    });
    const email = renderSignedCompletionEmailHtml({ documentTitle: "D", clientFirstName: "A", brand: emailBrandFor(noMark) });
    expect(email).not.toContain("<img");
  });
});
