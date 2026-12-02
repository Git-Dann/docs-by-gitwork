/**
 * "New FAQ" on Pages (§184): the starting page must be one the server accepts and one the editor
 * opens and saves without changing it, so the first Save of an untouched FAQ is a no-op.
 */
import { describe, expect, it } from "vitest";
import { FAQ_TEMPLATE } from "../wiki-pages/faq-template";
import { roundTripPage } from "../wiki-pages/markdown-page";
import { textPageCreateSchema } from "@/server/validators";

describe("the FAQ template", () => {
  it("is a valid new page", () => {
    expect(() => textPageCreateSchema.parse({ ...FAQ_TEMPLATE })).not.toThrow();
  });

  it("survives the editor unchanged", () => {
    expect(roundTripPage(FAQ_TEMPLATE.content)).toBe(FAQ_TEMPLATE.content.trimEnd());
  });

  it("is laid out as topics (H2) and questions (H3)", () => {
    expect(FAQ_TEMPLATE.content).toMatch(/^## /m);
    expect(FAQ_TEMPLATE.content.match(/^### .+\?$/gm)?.length).toBeGreaterThanOrEqual(2);
  });
});
