/**
 * §353: a caught error that becomes a 500 is logged and reported, and a database error's text
 * (tables, columns, query shape) stays out of the response.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fromError, isDatabaseError, setCaughtErrorReporter } from "@/lib/api-response";

describe("fromError on a 500", () => {
  afterEach(() => setCaughtErrorReporter(null));

  it("reports the error and keeps a plain message", async () => {
    const reporter = vi.fn();
    setCaughtErrorReporter(reporter);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const err = new Error("That client has no wiki yet.");
    const res = fromError(err);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: "That client has no wiki yet." });
    expect(reporter).toHaveBeenCalledWith(err);
  });

  it("hides a Prisma error's text", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new Error("Invalid `prisma.task.findMany()` invocation: column \"x\" does not exist"), { name: "PrismaClientKnownRequestError" });
    expect(isDatabaseError(err)).toBe(true);
    const body = await fromError(err).json();
    expect(body.error).not.toMatch(/prisma|column/i);
  });

  it("does not report errors that carry their own status", () => {
    const reporter = vi.fn();
    setCaughtErrorReporter(reporter);
    expect(fromError(Object.assign(new Error("Not found"), { status: 404 })).status).toBe(404);
    expect(reporter).not.toHaveBeenCalled();
  });

  it("survives a reporter that throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setCaughtErrorReporter(() => {
      throw new Error("boom");
    });
    expect(fromError(new Error("x")).status).toBe(500);
  });
});
