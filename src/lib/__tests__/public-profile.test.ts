import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import {
  PROFILE_LIMITS,
  achievementPeriod,
  readExtras,
  profileCompleteness,
  readAchievements,
  readLinks,
  safeProfileUrl,
  slugProblem,
  suggestSlug,
} from "@/lib/public-profile";
import { PublicProfileView } from "@/components/profile/public-profile-view";
import { DEMO_PUBLIC_PROFILE } from "@/lib/demo/demo-public-profile";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("public profile rules", () => {
  it("handles: lower-case, numbers and single hyphens, 3–40, not reserved", () => {
    expect(slugProblem("priya-shah")).toBeNull();
    expect(slugProblem("ab")).toMatch(/At least/);
    expect(slugProblem("Priya")).toMatch(/Lower-case/);
    expect(slugProblem("priya--shah")).toMatch(/Lower-case/);
    expect(slugProblem("admin")).toMatch(/reserved/);
  });

  it("suggests a handle from a name, accents and all", () => {
    expect(suggestSlug("Siân Woolridge-Jones")).toBe("sian-woolridge-jones");
    expect(slugProblem(suggestSlug("Dan Lindsay"))).toBeNull();
  });

  it("links are http(s) only, because they're drawn as <a href>", () => {
    expect(safeProfileUrl("linkedin.com/in/x")).toBe("https://linkedin.com/in/x");
    expect(safeProfileUrl("javascript:alert(1)")).toBeNull();
    expect(safeProfileUrl("data:text/html,x")).toBeNull();
    expect(readLinks([{ label: "Bad", url: "javascript:alert(1)" }, { label: "Site", url: "example.com" }])).toEqual([
      { label: "Site", url: "https://example.com/" },
    ]);
  });

  it("stored lists are read defensively and capped", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ title: `A${i}`, year: 2020 }));
    expect(readAchievements(many)).toHaveLength(PROFILE_LIMITS.achievements);
    expect(readAchievements([{ title: "" }, { title: "Ok", year: 1800 }, "junk"])).toEqual([{ title: "Ok", year: null, detail: null }]);
    expect(readAchievements("nope")).toEqual([]);
  });

  it("roles carry a kind and a period; older entries read as roles", () => {
    const [role, edu] = readAchievements([
      { title: "Head of Product, Gitwork", year: 2025, current: true, kind: "role" },
      { title: "BA Advertising", year: 2009, endYear: 2012, kind: "education", current: "yes" },
    ]);
    expect(achievementPeriod(role!)).toBe("2025 – Present");
    expect(achievementPeriod(edu!)).toBe("2009 – 2012");
    expect(edu!.current).toBeUndefined();
    expect(readAchievements([{ title: "Old entry", year: 2014 }])[0]!.kind).toBeUndefined();
    expect(achievementPeriod({ title: "x", year: null, detail: null })).toBeNull();
  });

  it("extras are read defensively: bad rows dropped, links http(s) only, clients deduped", () => {
    const e = readExtras({
      highlights: [{ value: "15 yrs", label: "experience" }, { value: "", label: "no value" }],
      featured: [{ title: "Foundry", url: "javascript:alert(1)" }, { title: "Site", url: "example.com" }],
      testimonials: [{ quote: "Great", name: "Sam" }, { quote: "No name" }],
      clients: ["Apple", "Apple", " Warner ", 3],
    });
    expect(e.highlights).toEqual([{ value: "15 yrs", label: "experience" }]);
    expect(e.featured).toEqual([
      { title: "Foundry", detail: null, url: null },
      { title: "Site", detail: null, url: "https://example.com/" },
    ]);
    expect(e.testimonials).toEqual([{ quote: "Great", name: "Sam", role: null }]);
    expect(e.clients).toEqual(["Apple", "Warner"]);
    expect(readExtras(null)).toEqual({ highlights: [], featured: [], testimonials: [], clients: [] });
  });

  it("completeness names what's missing", () => {
    const none = { avatar: false, headline: false, bio: false, summary: false, location: false, achievements: false, links: false, skills: false };
    expect(profileCompleteness(none).percent).toBe(0);
    const all = Object.fromEntries(Object.keys(none).map((k) => [k, true])) as typeof none;
    expect(profileCompleteness(all)).toEqual({ percent: 100, missing: [], todo: [] });
    expect(profileCompleteness({ ...all, bio: false }).missing).toEqual(["a short bio"]);
    // Each gap is a button that opens the place to fill it in.
    expect(profileCompleteness({ ...all, skills: false, avatar: false }).todo).toEqual([{ add: "Photo", target: "photo" }, { add: "Skills", target: "skills" }]);
  });
});

describe("public profile privacy (§139)", () => {
  const server = read("src/server/public-profile.ts");
  const select = server.slice(server.indexOf("const SELECT = {"), server.indexOf("} as const satisfies Prisma.CandidateSelect"));

  it("the public read never selects rates, contact, HR or client fields", () => {
    for (const field of ["hourlyRate", "email", "placements", "notes", "endDate", "probationEndsOn", "noticePeriodWeeks", "employmentType", "supplierId", "cvUrl", "rateCardPerson"]) {
      expect(select, field).not.toMatch(new RegExp(`\\b${field}:`));
    }
  });

  it("a page shows only while public, not archived, and the login isn't archived", () => {
    expect(server).toMatch(/r\.profilePublic && !r\.archivedAt && \(!r\.member \|\| !r\.member\.archivedAt\)/);
    expect(server).toContain("where: { profileSlug: slug, profilePublic: true }");
  });

  it("switching a page on is only ever the person's own edit", () => {
    expect(read("src/app/api/staff/me/public-profile/route.ts")).toContain("user.membershipId");
    // An Admin can edit someone's page from Staff, but only the person may switch it on.
    expect(server).toMatch(/applySave\(row, input, \{ mayPublish: self \}\)/);
    expect(server).toMatch(/input\.enabled === true && !opts\.mayPublish && !r\.profilePublic/);
    // Who may edit at all is the one rule, checked before anything is read or written.
    expect(server.slice(server.indexOf("async function editableRecord"))).toMatch(/canEditPublicPage\(/);
    expect(server.slice(server.indexOf("export async function unpublishProfile"))).toContain("profilePublic: false");
  });

  it("the photo address changes when the photo or its crop does, so browsers don't show an old one", () => {
    const fn = server.slice(server.indexOf("function avatarOf"));
    expect(fn).toMatch(/avatar\?v=\$\{v\}/);
    expect(fn.slice(0, 600)).toMatch(/avatarUrl\}\|\$\{r\.member\.user\.avatarPosition/);
  });

  it("the photo route is public only under /api/u, segment-anchored", () => {
    expect(read("src/middleware.ts")).toMatch(/"\/api\/u",/);
    expect(read("src/app/api/u/[slug]/avatar/route.ts")).toContain("publicAvatarUserId(slug)");
  });

  it("profiles stay out of search engines", () => {
    // The disallow list moved to src/lib/crawl-rules.ts so every robots group shares it (§253).
    expect(read("src/lib/crawl-rules.ts")).toContain('"/u/"');
    expect(read("src/app/robots.ts")).toContain("PRIVATE_PATHS");
    expect(read("src/app/u/[slug]/page.tsx")).toContain("robots: { index: false, follow: false }");
  });
});

describe("the page", () => {
  const html = renderToStaticMarkup(React.createElement(PublicProfileView, { profile: DEMO_PUBLIC_PROFILE }));

  it("draws the person, their links, achievements and skills", () => {
    for (const s of ["Priya Shah", "Senior Product Engineer", "Manchester, UK", "LinkedIn", "Experience", "Education", "Achievements", "Featured", "Recommendations", "Worked with", "2024 – Present", "TypeScript", "Profile on Foundry"]) {
      expect(html).toContain(s);
    }
  });

  it("opens links safely in a new tab", () => {
    expect(html).toMatch(/target="_blank" rel="noopener noreferrer me"/);
  });

  it("leaves out empty sections", () => {
    const bare = renderToStaticMarkup(
      React.createElement(PublicProfileView, { profile: { ...DEMO_PUBLIC_PROFILE, summary: null, achievements: [], skills: [] } }),
    );
    expect(bare).not.toContain(">About<");
    expect(bare).not.toContain(">Achievements<");
  });
});

describe("the profile you see is the page visitors see (§472)", () => {
  it("both are drawn from one set of parts, from one read", () => {
    expect(read("src/components/profile/public-profile-view.tsx")).toContain("<ProfileSections");
    expect(read("src/components/staff/profile-page-content.tsx")).toContain("<ProfileSections");
    const server = read("src/server/public-profile.ts");
    expect(server.match(/pageOf\(r, /g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("the owner gets an Add for skills whatever their job, and an Edit on each part; a visitor gets neither", () => {
    const bare = { ...DEMO_PUBLIC_PROFILE, skills: [] };
    const owner = renderToStaticMarkup(React.createElement(PublicProfileView, { profile: bare, isOwner: true }));
    expect(owner).toContain("/app/backstage?area=me&amp;edit=skills");
    expect(owner).toContain("/app/backstage?area=me&amp;edit=experience");
    const visitor = renderToStaticMarkup(React.createElement(PublicProfileView, { profile: bare }));
    expect(visitor).not.toContain("edit=");
    expect(visitor).not.toContain("Add to this profile");
  });

  it("choosing initials is not a photo address", () => {
    expect(read("src/server/public-profile.ts")).toMatch(/url !== AVATAR_INITIALS \? url : null/);
  });
});

describe("share and save contact", () => {
  it("the vCard escapes values and never carries email or phone", async () => {
    const { profileVCard } = await import("@/components/profile/profile-share-actions");
    const card = profileVCard({ name: "Priya Shah", headline: "Engineer, Platform; Tools", company: "Gitwork", links: [{ label: "LinkedIn", url: "https://linkedin.com/in/x" }] }, "https://foundry.gitwork.co.uk/u/priya");
    expect(card).toContain("N:Shah;Priya;;;");
    expect(card).toContain("TITLE:Engineer\\, Platform\\; Tools");
    expect(card).toContain("URL:https://foundry.gitwork.co.uk/u/priya");
    expect(card).not.toMatch(/EMAIL|TEL/);
    expect(card.split("\r\n")[0]).toBe("BEGIN:VCARD");
  });

  it("the page offers Share and Save contact", () => {
    const html = renderToStaticMarkup(React.createElement(PublicProfileView, { profile: DEMO_PUBLIC_PROFILE }));
    expect(html).toContain("Share profile");
    expect(html).toContain("Save contact");
  });
});
