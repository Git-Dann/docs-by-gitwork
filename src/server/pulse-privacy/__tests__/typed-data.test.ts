import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { evaluateTypedData, findTyped, isFormProvider, leaksOn, madeUpValue, type TypedField, type TypedPage } from "../typed-data";

const email: TypedField = { kind: "email", label: "Email", value: "pulsetestbcdf123@example.com", token: "pulsetestbcdf123" };
const phone: TypedField = { kind: "phone", label: "Phone", value: "07700 900123", token: "7700900123" };
const name: TypedField = { kind: "name", label: "Your name", value: "Wren Quillbcdfgh", token: "quillbcdfgh" };
const PAGE = "https://www.corner-shop.co.uk/contact";
const get = (url: string) => ({ url, method: "GET", body: null });
const post = (url: string, body: string | Buffer) => ({ url, method: "POST", body: Buffer.from(body) });
const hash = (alg: string, v: string, as: "hex" | "base64" = "hex") => createHash(alg).update(v).digest(as);
const page = (p: Partial<TypedPage>): TypedPage => ({ url: PAGE, typed: [email, phone, name], refused: [], attempts: [], formProviders: [], ...p });
const judge = (p: Partial<TypedPage>, notTried = 0) => evaluateTypedData({ pages: [page(p)], notTried });

describe("made-up details", () => {
  it("belong to nobody", () => {
    expect(madeUpValue("email").value).toMatch(/^pulsetest\w+@example\.com$/);
    expect(madeUpValue("phone").value).toMatch(/^07700 900\d{3}$/);
    expect(madeUpValue("name").value).toMatch(/^Wren Quill/);
  });
});

it("knows Google Ads by its address on google.com, and no other Google page by it", () => {
  const sent = (path: string) => leaksOn(page({ attempts: [post(`https://www.google.com/${path}`, `em=${hash("sha256", email.value)}`)] }))[0];
  expect(sent("ccm/form-data/123")).toMatchObject({ company: "Google Ads", purpose: "Advertising", how: "hashed" });
  expect(sent("search")).toMatchObject({ company: "Google", purpose: "Google services" });
  expect(judge({ attempts: [post("https://www.google.com/ccm/form-data/1", `em=${hash("sha256", email.value)}`)] }).status).toBe("FAIL");
});

describe("finding what was typed in a request", () => {
  const url = "https://t.example.net/x";
  it.each([
    ["as typed", get(`${url}?e=${email.value}`), email, "plain"],
    ["percent-encoded", get(`${url}?e=${encodeURIComponent(email.value)}`), email, "plain"],
    ["percent-encoded twice", get(`${url}?u=${encodeURIComponent(encodeURIComponent(email.value))}`), email, "plain"],
    ["base64 on its own", post(url, Buffer.from(email.value).toString("base64")), email, "plain"],
    ["base64 one byte along", post(url, Buffer.from(`x${JSON.stringify({ e: email.value })}`).toString("base64")), email, "plain"],
    ["base64 two bytes along", post(url, Buffer.from(`xy${JSON.stringify({ e: email.value })}`).toString("base64url")), email, "plain"],
    ["zipped", post(url, gzipSync(JSON.stringify({ e: email.value }))), email, "plain"],
    ["a number with its country code", post(url, "tel=%2B44+7700+900+123"), phone, "plain"],
    ["md5", get(`${url}?h=${hash("md5", email.value)}`), email, "hashed"],
    ["sha-1", get(`${url}?h=${hash("sha1", email.value).toUpperCase()}`), email, "hashed"],
    ["sha-256", get(`${url}?udff[em]=${hash("sha256", email.value)}`), email, "hashed"],
    ["sha-256 in base64", get(`${url}?em=${encodeURIComponent(hash("sha256", email.value, "base64"))}`), email, "hashed"],
    ["sha-256 of the number without a plus", get(`${url}?ph=${hash("sha256", "447700900123")}`), phone, "hashed"],
    ["sha-256 of the surname", get(`${url}?ln=${hash("sha256", name.token)}`), name, "hashed"],
  ] as const)("%s", (_, attempt, field, how) => { expect(findTyped(attempt, field)).toBe(how); });

  it("is not fooled by other text, a broken escape or a broken archive", () => {
    expect(findTyped(get(`${url}?e=someone@example.com&p=%E0%A4%A`), email)).toBeNull();
    expect(findTyped(post(url, Buffer.from([0x1f, 0x8b, 1, 2, 3])), email)).toBeNull();
    expect(findTyped(get(`${url}?id=7700900999`), phone)).toBeNull();
  });
});

describe("the verdict", () => {
  it("fails when an advertising company gets an email, and names company, field and page", () => {
    const r = judge({ attempts: [get(`https://www.facebook.com/tr/?id=1&udff[em]=${hash("sha256", email.value)}`)] });
    expect(r.status).toBe("FAIL");
    expect(r.detail).toMatch(/Meta \(Facebook\).*"Email".*www\.corner-shop\.co\.uk\/contact.*fingerprint/);
    expect(`${r.detail}${r.evidence}`).not.toContain(email.value);
  });
  it("fails for a session recorder getting a phone number, warns when it only gets a name", () => {
    expect(judge({ attempts: [post("https://in.hotjar.com/api", phone.value)] }).status).toBe("FAIL");
    expect(judge({ attempts: [post("https://in.hotjar.com/api", name.value)] }).status).toBe("WARN");
  });
  it("warns for other companies, and says when it may be the site's own service", () => {
    const r = judge({ attempts: [post("https://collect.unheard-of.net/a", email.value)] });
    expect(r.status).toBe("WARN");
    expect(r.detail).toContain("is your own service");
  });
  it("leaves alone the site itself, payment, address lookup, spam protection and the form's own maker", () => {
    const attempts = [
      post("https://api.corner-shop.co.uk/draft", email.value), post("https://api.stripe.com/v1/consumers/sessions/lookup", email.value),
      get(`https://api.addressy.com/find?q=${name.token}`), post("https://www.google.com/recaptcha/api2/userverify", email.value),
      post("https://api.sift.com/e", email.value), post("https://forms.hubspot.com/validate", email.value),
    ];
    expect(leaksOn(page({ attempts, formProviders: ["HubSpot"] }))).toEqual([]);
    expect(judge({ attempts, formProviders: ["HubSpot"] }).status).toBe("PASS");
    expect(isFormProvider("x", "eu.formco.test", ["formco.test"])).toBe(true);
    expect(isFormProvider("x", "evilformco.test", ["formco.test"])).toBe(false);
  });
  it("passes a quiet form, and says what was not covered", () => {
    const r = judge({ refused: ["Mobile"], attempts: [get("https://www.google-analytics.com/g/collect?en=scroll")] }, 2);
    expect(r.status).toBe("PASS");
    expect(r.detail).toMatch(/could not type into "Mobile".*2 more pages with a form were not tried/);
    expect(r.detail).toContain("It did not accept cookies");
  });
  it("does not pass what it could not try", () => {
    expect(judge({ typed: [], refused: ["Email"] }).status).toBe("INCONCLUSIVE");
    expect(judge({ typed: [], problem: "the page took too long" })).toMatchObject({ status: "INCONCLUSIVE", detail: expect.stringContaining("took too long") });
    expect(judge({ typed: [name] }).status).toBe("INCONCLUSIVE");
    expect(evaluateTypedData({ pages: [], notTried: 0 }).status).toBe("NOT_APPLICABLE");
  });
  it("mentions a page that stopped part way", () => {
    const r = evaluateTypedData({ pages: [page({}), page({ url: "https://www.corner-shop.co.uk/signup", typed: [], problem: "the page took too long" })], notTried: 0 });
    expect(r.detail).toContain("www.corner-shop.co.uk/signup was only partly tried");
  });
});
