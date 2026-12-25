// @vitest-environment node
/**
 * pulse_open_redirect must flag a redirect to a user-supplied value, not a redirect to the
 * request's own path. Fixture from django/djangoproject.com docs/views.py (Oct 2026).
 */
import { describe, expect, it } from "vitest";
import { dangerousCodeChecks } from "../web-repo-source";

const flagged = (line: string) => dangerousCodeChecks(new Map([["src/views.py", line]])).some((c) => c.checkKey === "pulse_open_redirect" && c.status === "FAIL");

describe("pulse_open_redirect pattern", () => {
  it("flags user-supplied destinations", () => {
    for (const line of [
      "return redirect(request.GET.get('next'))",
      "return redirect(request.args.get('url'))",
      "res.redirect(req.query.returnTo)",
      "redirect_to params[:return_to]",
    ]) expect(flagged(line.replace("redirect_to ", "redirect(")), line).toBe(true);
  });
  it("does not flag the request's own path (djangoproject.com docs/views.py)", () => {
    expect(flagged("return redirect(request.path[:-6])")).toBe(false);
    expect(flagged("return redirect(request.get_full_path())")).toBe(false);
  });
});
