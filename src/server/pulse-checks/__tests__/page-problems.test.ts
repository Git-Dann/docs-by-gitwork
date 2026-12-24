import { describe, expect, it } from "vitest";
import { evaluatePageProblems, pageProblemsUnavailable, pagesToConfirm, weighError, type PageProblems, type ScriptError } from "../page-problems";
import { cleanText, readException, readIssue, sameOwner, writtenIntoPage } from "@/server/pulse-agents/page-problems-agent";

const HOME = "https://acme.com/";
const err = (o: Partial<ScriptError> = {}): ScriptError => ({ message: "TypeError: Cannot read properties of null (reading 'addEventListener')", name: "TypeError", rejection: false, file: "https://acme.com/js/menu.js", line: 12, column: 4, owner: "own", ...o });
const page = (o: Partial<PageProblems> = {}): PageProblems => ({ url: HOME, errors: [], missing: [], notes: [], withheld: [], ...o });
const get = (rows: ReturnType<typeof evaluatePageProblems>, key: string) => rows.find((r) => r.checkKey === key)!;
const again = (...p: PageProblems[]) => new Map(p.map((x) => [x.url, x]));

describe("a script of the site's own stopping", () => {
  it("passes a page with nothing wrong, and says how much was opened", () => {
    const rows = evaluatePageProblems([page()]);
    expect(rows.map((r) => r.status)).toEqual(["PASS", "PASS", "PASS"]);
    expect(rows[0].detail).toContain("1 page opened");
  });
  it("fails when it is there on a second look, and names the file and line", () => {
    const p = page({ errors: [err()] });
    const r = get(evaluatePageProblems([p], again(p)), "rendered_no_script_errors");
    expect(r.status).toBe("FAIL");
    expect(r.detail).toContain("/js/menu.js line 12");
  });
  it("fails when the same error is on two pages, whatever the fingerprint in the file name", () => {
    const a = page({ errors: [err({ file: "https://acme.com/js/app.Ab12Cd34.js" })] });
    const b = page({ url: "https://acme.com/pricing", errors: [err({ file: "https://acme.com/js/app.Zz98Yy76.js" })] });
    const r = get(evaluatePageProblems([a, b, page({ url: "https://acme.com/contact" })]), "rendered_no_script_errors");
    expect(r.status).toBe("FAIL");
    expect(r.detail).toContain("2 of the 3 pages");
  });
  it("does not accuse on an error that was gone the second time, or was never looked at again", () => {
    const p = page({ errors: [err()] });
    expect(get(evaluatePageProblems([p], again(page())), "rendered_no_script_errors").status).toBe("INCONCLUSIVE");
    expect(get(evaluatePageProblems([p]), "rendered_no_script_errors").status).toBe("INCONCLUSIVE");
  });
  it("does not accuse when a file did not reach Pulse", () => {
    const p = page({ errors: [err()], withheld: ["https://widgets.example/w.js"] });
    const r = get(evaluatePageProblems([p], again(p)), "rendered_no_script_errors");
    expect(r.status).toBe("INCONCLUSIVE");
    expect(r.detail).toContain("widgets.example/w.js");
  });
  it("weighs each kind", () => {
    expect(weighError(err())).toBe("fail");
    expect(weighError(err({ name: "", message: "ResizeObserver loop completed with undelivered notifications." }))).toBe("ignore");
    expect(weighError(err({ message: "Error creating WebGL context.", name: "Error" }))).toBe("ignore");
    expect(weighError(err({ owner: "other" }))).toBe("note");
    expect(weighError(err({ owner: "injected" }))).toBe("note");
    expect(weighError(err({ name: "Error", message: "Error: Minified React error #418; visit https://react.dev" }))).toBe("note");
    expect(weighError(err({ rejection: true, message: "TypeError: Failed to fetch" }))).toBe("ignore");
    expect(weighError(err({ rejection: true, name: "", message: "Object" }))).toBe("note");
    expect(weighError(err({ rejection: true }))).toBe("fail");
  });
});

describe("the site's own files", () => {
  const css = { url: "https://acme.com/app.css", kind: "stylesheet" as const, why: "missing, 404" };
  it("fails for a missing stylesheet asked for twice", () => {
    const p = page({ missing: [css] });
    const r = get(evaluatePageProblems([p], again(p)), "rendered_own_files_load");
    expect(r.status).toBe("FAIL");
    expect(r.detail).toContain("/app.css (missing, 404)");
    expect(r.detail).toContain("styling");
  });
  it("is unsure when the second look had it", () => {
    expect(get(evaluatePageProblems([page({ missing: [css] })], again(page())), "rendered_own_files_load").status).toBe("INCONCLUSIVE");
  });
  it("does not say every file loaded when some never reached Pulse", () => {
    expect(get(evaluatePageProblems([page({ withheld: ["https://acme.com/js/x.js"] })]), "rendered_own_files_load").status).toBe("INCONCLUSIVE");
    expect(get(evaluatePageProblems([page({ withheld: ["https://ads.example/x.js"] })]), "rendered_own_files_load").status).toBe("PASS");
  });
  it("asks for a second look only where something serious was seen once", () => {
    expect(pagesToConfirm([page()])).toEqual([]);
    expect(pagesToConfirm([page({ errors: [err({ owner: "other" })] })])).toEqual([]);
    expect(pagesToConfirm([page({ missing: [css] })])).toEqual([HOME]);
    expect(pagesToConfirm([page({ missing: [css] }), page({ url: "https://acme.com/x", missing: [css] })])).toEqual([]);
  });
});

describe("everything else, and not being able to look", () => {
  it("other companies' errors are mentioned and never held against the site", () => {
    const r = get(evaluatePageProblems([page({ errors: [err({ owner: "other", file: "https://cdn.chat.example/x.js" })] })]), "rendered_browser_log_clean");
    expect(r.status).toBe("PASS");
    expect(r.detail).toContain("cdn.chat.example");
  });
  it("a note about the site is at most a warning", () => {
    expect(get(evaluatePageProblems([page({ notes: [{ kind: "mixed", text: "x was blocked" }] })]), "rendered_browser_log_clean").status).toBe("WARN");
  });
  it("what a script chose to log is passed on, not judged", () => {
    const r = get(evaluatePageProblems([page({ notes: [{ kind: "console", text: 'the page logged "no basket"' }] })]), "rendered_browser_log_clean");
    expect(r).toMatchObject({ status: "PASS", detail: expect.stringContaining("no basket") });
  });
  it("no page opened is not a pass", () => {
    expect(evaluatePageProblems([]).every((r) => r.status === "INCONCLUSIVE")).toBe(true);
    expect(pageProblemsUnavailable("no browser.").every((r) => r.status === "INCONCLUSIVE")).toBe(true);
  });
});

describe("reading what the browser said", () => {
  const html = '<html><head></head>\n<body>\n<script>\nvar a = null;\na.b();\n</script>\n</body></html>';
  const thrown = (o: object) => ({ text: "Uncaught", exception: { subtype: "error", className: "TypeError", description: "TypeError: x\n at y" }, ...o });
  it("knows a script written into the page from one added while it ran", () => {
    expect(writtenIntoPage(html, 4, 2)).toBe(true);
    expect(writtenIntoPage(html, 0, 2)).toBe(false);
    expect(readException(thrown({ url: HOME, lineNumber: 4, columnNumber: 2 }), HOME, html).owner).toBe("own");
    expect(readException(thrown({ url: HOME, lineNumber: 0, columnNumber: 9 }), HOME, html).owner).toBe("injected");
  });
  it("puts the blame where the code is", () => {
    const own = readException(thrown({ stackTrace: { callFrames: [{ url: "https://code.jquery.com/jquery.js", lineNumber: 1, columnNumber: 1 }, { url: "https://acme.com/a.js?v=2", lineNumber: 6, columnNumber: 0 }] } }), HOME, "");
    expect(own).toMatchObject({ owner: "own", file: "https://acme.com/a.js", line: 7 });
    expect(readException(thrown({ url: "https://www.googletagmanager.com/gtm.js" }), HOME, "").owner).toBe("other");
    expect(readException(thrown({ url: "https://acme.com/cdn-cgi/challenge.js" }), HOME, "").owner).toBe("other");
    expect(readException(thrown({}), HOME, "").owner).toBe("unknown");
  });
  it("same registered name is the same owner; a neighbour on a shared host is not", () => {
    expect(sameOwner("https://static.acme.co.uk/a.js", "https://www.acme.co.uk/")).toBe(true);
    expect(sameOwner("https://bob.vercel.app/a.js", "https://alice.vercel.app/")).toBe(false);
  });
  it("keeps no query, token or address", () => {
    const t = cleanText("failed for jo@example.com at https://a.com/x?token=abc key " + "sk_" + "live_0123456789abcdef0123456789abcdef");
    expect(t).not.toMatch(/jo@|token=|0123456789/);
  });
  it("reads Chrome's issues, and ignores report-only policies and other people's cookies", () => {
    expect(readIssue({ details: { mixedContentIssueDetails: { resolutionStatus: "MixedContentBlocked", insecureURL: "http://a.com/x.js" } } }, HOME)?.kind).toBe("mixed");
    expect(readIssue({ details: { mixedContentIssueDetails: { resolutionStatus: "MixedContentAutomaticallyUpgraded", insecureURL: "http://a.com/x.png" } } }, HOME)).toBeNull();
    expect(readIssue({ details: { contentSecurityPolicyIssueDetails: { blockedURL: "https://b.com/x.js", violatedDirective: "script-src", isReportOnly: true } } }, HOME)).toBeNull();
    expect(readIssue({ details: { cookieIssueDetails: { cookie: { name: "x", domain: ".ads.example" }, cookieExclusionReasons: ["ExcludeSameSiteLax"] } } }, HOME)).toBeNull();
  });
});
