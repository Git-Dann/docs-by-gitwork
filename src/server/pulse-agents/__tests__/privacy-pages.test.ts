import { describe, expect, it } from "vitest";
import type { CrawlObservation, FetchedPage } from "@/server/pulse-checks/site-crawl";
import { formPages, policyPage, runPrivacyPagesAgent } from "../privacy-pages-agent";

const H = "https://www.shop.test";
const words = "Plenty of ordinary words about the shop and what it sells to people. ".repeat(6);
const doc = (path: string, body = ""): FetchedPage => ({ url: H + path, finalUrl: H + path, status: 200, contentType: "text/html", headers: {}, body: `<!doctype html><html><head><title>${path}</title></head><body><main><h1>${path}</h1><p>${words}</p>${body}</main></body></html>` });
const EMAIL = `<form><input type="email" name="email"></form>`;
const obs = (o: Partial<CrawlObservation> & { paths?: [string, string?][]; links?: [string, number][] }): CrawlObservation => ({
  home: doc("/", EMAIL), catchAll: { status: 404, body: "" }, linksFound: 0, sitemap: { read: false, urlCount: 0, checks: [] }, robotsBlocked: 0, budgetExhausted: false,
  ...o,
  pages: (o.paths ?? []).map(([path, body]) => ({ kind: null, fetch: doc(path, body) })) as unknown as CrawlObservation["pages"],
  linkChecks: (o.links ?? []).map(([path, status]) => ({ url: H + path, status })) as unknown as CrawlObservation["linkChecks"],
});

describe("choosing the pages to type into", () => {
  it("puts a contact page with a field first, then links that answered, then the homepage", () => {
    const urls = formPages(obs({ paths: [["/about"], ["/contact", EMAIL]], links: [["/signup", 200], ["/register", 404]] }));
    expect(urls).toEqual([`${H}/contact`, `${H}/signup`, `${H}/`]);
  });
  it("tries one language of the same page, not each", () => {
    expect(formPages(obs({ home: doc("/", EMAIL), paths: [["/us/", EMAIL], ["/en-au/", EMAIL]] }))).toEqual([`${H}/`]);
  });
  it("finds nothing where there is no form", () => {
    expect(formPages(obs({ home: doc("/"), paths: [["/about"], ["/contactless-payments"]] }))).toEqual([]);
  });
});

describe("choosing the cookie policy", () => {
  it("prefers a cookie page, takes a privacy page that covers cookies, and is not sent to a biscuit", () => {
    expect(policyPage(obs({ paths: [["/privacy", "<p>cookies</p>"], ["/legal/cookies"]] }))).toBe(`${H}/legal/cookies`);
    expect(policyPage(obs({ paths: [["/privacy", "<p>We use cookies.</p>"]] }))).toBe(`${H}/privacy`);
    expect(policyPage(obs({ paths: [["/recipes/best-cookies"], ["/about"]] }))).toBeNull();
  });
});

it("says so when the site turned Pulse away", async () => {
  const refused = { ...doc("/"), status: 403 };
  expect((await runPrivacyPagesAgent(obs({ home: refused }))).checks[0].status).toBe("INCONCLUSIVE");
});

it("says so when the site could not be crawled", async () => {
  expect((await runPrivacyPagesAgent(null)).checks[0]).toMatchObject({ checkKey: "form_data_shared_before_submit", status: "INCONCLUSIVE" });
});
