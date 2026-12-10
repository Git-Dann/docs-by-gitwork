/**
 * Branding for every business (CLAUDE.md §271).
 *
 * Two directions, and each test file here covers both:
 *  · Gitwork-unchanged: for the `gitwork` workspace every resolver hands back exactly what was
 *    hard-coded before (the gitwork.ts formatters, "Foundry", "Powered by Gitwork", no accent).
 *  · Another business: its own branding is used, and nothing of Gitwork's leaks into it.
 */
import { describe, expect, it } from "vitest";
import {
  GITWORK,
  companyDisclosureLine,
  letterheadLines,
  letterheadShort,
  registeredPartyDetailLines,
} from "@/lib/gitwork";
import { EMPTY_WORKSPACE_BRANDING, parseWorkspaceBranding } from "@/lib/workspace-branding";
import {
  GITWORK_IDENTITY,
  coverFooterFor,
  disclosureLineFor,
  documentBrandingFor,
  letterheadLinesFor,
  letterheadShortFor,
  placeholderEmail,
  placeholderUrl,
  poweredByLabel,
  rebrandValue,
  registeredPartyDetailLinesFor,
  workspaceIdentity,
} from "@/lib/workspace-identity";
import { buildPageTitle } from "@/lib/page-title";
import { hasOwnBranding } from "@/lib/getting-started";

const ACME_BRANDING = parseWorkspaceBranding({
  companyName: "Acme Studio",
  productName: "Anvil",
  logoLightUrl: "https://cdn.acme.test/logo.svg",
  logoDarkUrl: "https://cdn.acme.test/logo-dark.svg",
  markUrl: "https://cdn.acme.test/mark.png",
  faviconUrl: "/favicon-acme.png",
  accentHex: "#ff5500",
  legal: {
    legalName: "Acme Studio Ltd",
    companyNumber: "01234567",
    vatNumber: "GB999",
    address: "1 Forge Lane, Leeds LS1 1AA",
    email: "hello@acme.test",
    website: "https://www.acme.test/",
  },
  emailFooter: "Acme Studio, makers of things.",
  poweredByFoundry: false,
});

const acme = workspaceIdentity({ slug: "acme", name: "Acme", branding: ACME_BRANDING });
const bare = workspaceIdentity({ slug: "bare", name: "Bare Co", branding: parseWorkspaceBranding(null) });

/** Every string reachable from a value. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

const GITWORK_MARKERS = [GITWORK.name, GITWORK.companyNumber, GITWORK.vatNumber, GITWORK.email, GITWORK.website];

describe("parseWorkspaceBranding", () => {
  it("returns the six document defaults exactly as before for a pre-§271 value", () => {
    const old = {
      brandLogoUrl: "/gitwork-mark.png",
      coverTopAccentUrl: "",
      coverBottomAccentUrl: "",
      defaultConfidentialityInternal: "Internal",
      defaultConfidentialityExternal: "External",
      defaultBrandLockup: "CLIENT_X_GITWORK",
    };
    expect(parseWorkspaceBranding(old)).toEqual(old);
    expect(parseWorkspaceBranding(null)).toEqual(EMPTY_WORKSPACE_BRANDING);
    expect(parseWorkspaceBranding({ junk: 1 })).toEqual(EMPTY_WORKSPACE_BRANDING);
  });

  it("keeps the new fields when they are stored and valid", () => {
    expect(ACME_BRANDING).toMatchObject({
      companyName: "Acme Studio",
      productName: "Anvil",
      logoLightUrl: "https://cdn.acme.test/logo.svg",
      logoDarkUrl: "https://cdn.acme.test/logo-dark.svg",
      markUrl: "https://cdn.acme.test/mark.png",
      faviconUrl: "/favicon-acme.png",
      accentHex: "#ff5500",
      emailFooter: "Acme Studio, makers of things.",
      poweredByFoundry: false,
      legal: { legalName: "Acme Studio Ltd", companyNumber: "01234567", email: "hello@acme.test" },
    });
  });

  it("drops a malformed accent and wrongly typed fields", () => {
    const b = parseWorkspaceBranding({ accentHex: "red", productName: 4, poweredByFoundry: "no", legal: "x" });
    expect(b.accentHex).toBeUndefined();
    expect(b.productName).toBeUndefined();
    expect(b.poweredByFoundry).toBeUndefined();
    expect(b.legal).toBeUndefined();
  });
});

describe("Gitwork-unchanged: the identity resolver", () => {
  const gitwork = workspaceIdentity({ slug: "gitwork", name: "Anything", branding: ACME_BRANDING });

  it("is Gitwork's fixed identity whatever is stored", () => {
    expect(gitwork).toBe(GITWORK_IDENTITY);
    expect(gitwork.productName).toBe("Foundry");
    expect(gitwork.companyName).toBe(GITWORK.name);
    expect(gitwork.accentHex).toBeNull();
    expect(gitwork.logoLightUrl).toBeNull();
  });

  it("every formatter returns gitwork.ts's own string", () => {
    expect(disclosureLineFor(gitwork)).toBe(companyDisclosureLine());
    expect(letterheadLinesFor(gitwork)).toEqual(letterheadLines());
    expect(letterheadLinesFor(gitwork, "·")).toEqual(letterheadLines("·"));
    expect(letterheadShortFor(gitwork)).toBe(letterheadShort());
    expect(registeredPartyDetailLinesFor(gitwork)).toEqual(registeredPartyDetailLines());
    expect(coverFooterFor(gitwork)).toEqual({
      left: letterheadLines("/"),
      right: [GITWORK.strapline.toUpperCase(), GITWORK.website.toUpperCase()],
    });
    expect(placeholderEmail(gitwork)).toBe(GITWORK.email);
    expect(placeholderUrl(gitwork)).toBe(GITWORK.url);
    expect(poweredByLabel(gitwork)).toBe("Powered by Gitwork");
  });

  it("documents render with exactly the stored branding", () => {
    const stored = parseWorkspaceBranding({ brandLogoUrl: "/x.png" });
    expect(documentBrandingFor(gitwork, stored)).toBe(stored);
  });

  it("blueprints are not rewritten", () => {
    const blueprint = { title: `${GITWORK.legalName} and the Client`, brandLockup: "GITWORK" };
    expect(rebrandValue(blueprint, gitwork)).toBe(blueprint);
  });

  it("page titles are what they were", () => {
    expect(buildPageTitle("Tasks", "YourGroop", gitwork)).toBe("YourGroop · Tasks · Foundry");
    expect(buildPageTitle("Pulse", null, gitwork)).toBe("Pulse · Foundry");
    expect(buildPageTitle("", null, gitwork)).toBe("Foundry by Gitwork");
    expect(buildPageTitle("", null)).toBe("Foundry by Gitwork");
  });
});

describe("another business", () => {
  it("uses its own name, product name, logos and accent", () => {
    expect(acme.isGitwork).toBe(false);
    expect(acme.companyName).toBe("Acme Studio");
    expect(acme.productName).toBe("Anvil");
    expect(acme.logoLightUrl).toBe("https://cdn.acme.test/logo.svg");
    expect(acme.logoDarkUrl).toBe("https://cdn.acme.test/logo-dark.svg");
    expect(acme.accentHex).toBe("#FF5500");
    expect(acme.legal.website).toBe("www.acme.test");
    expect(acme.legal.url).toBe("https://www.acme.test");
    expect(poweredByLabel(acme)).toBeNull();
    expect(buildPageTitle("Tasks", null, acme)).toBe("Tasks · Anvil");
    expect(buildPageTitle("", null, acme)).toBe("Anvil");
  });

  it("formats its own legal lines", () => {
    expect(disclosureLineFor(acme)).toBe("Acme Studio Ltd · Company No. 01234567 · VAT GB999");
    expect(letterheadShortFor(acme)).toBe("ACME STUDIO LTD  ·  COMPANY NO. 01234567");
    expect(coverFooterFor(acme).right).toEqual(["WWW.ACME.TEST"]);
  });

  it("never shows Gitwork's details, even with nothing filled in", () => {
    for (const id of [acme, bare]) {
      const shown = [
        id.companyName,
        id.productName,
        ...strings(id.legal),
        disclosureLineFor(id),
        ...letterheadLinesFor(id),
        letterheadShortFor(id),
        ...registeredPartyDetailLinesFor(id),
        ...strings(coverFooterFor(id)),
        placeholderEmail(id),
        placeholderUrl(id),
        poweredByLabel(id) ?? "",
        ...strings(documentBrandingFor(id, parseWorkspaceBranding(null))),
      ];
      for (const marker of GITWORK_MARKERS) {
        expect(shown.filter((s) => s.includes(marker))).toEqual([]);
      }
    }
    expect(bare.companyName).toBe("Bare Co");
    expect(placeholderEmail(bare)).toBe("hello@example.com");
    expect(poweredByLabel(bare)).toBe("Powered by Foundry");
  });

  it("fills its own name and logo into the document render", () => {
    const doc = documentBrandingFor(acme, ACME_BRANDING);
    expect(doc.companyName).toBe("ACME STUDIO");
    expect(doc.brandLogoUrl).toBe("https://cdn.acme.test/logo.svg");
    expect(doc.companyFooter?.left?.[0]).toContain("ACME STUDIO LTD");
    // An explicit empty name still de-brands the render.
    expect(documentBrandingFor(acme, { ...ACME_BRANDING, companyName: "" }).companyName).toBe("");
  });

  it("rewrites a Gitwork blueprint into its own name, leaving enum values alone", () => {
    const blueprint = {
      parties: `${GITWORK.legalName}, ${registeredPartyDetailLines().join(" ")}`,
      contact: GITWORK.email,
      header: "GITWORK",
      brandLockup: "CLIENT_X_GITWORK",
      key: "gitwork-intro",
    };
    const out = rebrandValue(blueprint, acme);
    expect(out.parties).toBe("Acme Studio Ltd, a company registered under number 01234567 whose registered office is at 1 Forge Lane, Leeds LS1 1AA");
    expect(out.contact).toBe("hello@acme.test");
    expect(out.header).toBe("ACME STUDIO");
    expect(out.brandLockup).toBe("CLIENT_X_GITWORK");
    expect(out.key).toBe("gitwork-intro");
  });
});

describe("the getting-started branding step", () => {
  it("is done by a logo or a business name", () => {
    expect(hasOwnBranding(null)).toBe(false);
    expect(hasOwnBranding({ brandLogoUrl: "" })).toBe(false);
    expect(hasOwnBranding({ brandLogoUrl: "/x.png" })).toBe(true);
    expect(hasOwnBranding({ logoLightUrl: "https://x.test/l.svg" })).toBe(true);
    expect(hasOwnBranding({ companyName: "Acme" })).toBe(true);
    expect(hasOwnBranding({ companyName: "  " })).toBe(false);
  });
});
