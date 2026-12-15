/**
 * With no DOCUSEAL_API_KEY, signing hands out mock links in local work and tests, but production
 * refuses with a 503 rather than giving out links DocuSeal will never complete.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DocuSealNotConfigured,
  createDocuSealDocxSubmission,
  createDocuSealSubmission,
} from "@/server/docuseal";

const submission = {
  title: "Invoice 0042",
  html: "<p>Sign here</p>",
  submitters: [{ name: "Ada", email: "ada@example.com", role: "client" }],
};
const docxSubmission = {
  title: "Invoice 0042",
  docxBase64: Buffer.from("docx").toString("base64"),
  submitters: [{ role: "Client", name: "Ada", email: "ada@example.com" }],
};

describe("DocuSeal with no API key", () => {
  const fetchSpy = vi.fn();

  beforeEach(() => {
    vi.stubEnv("DOCUSEAL_API_KEY", "");
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fetchSpy.mockReset();
  });

  it("refuses both kinds of submission in production, with a 503", async () => {
    vi.stubEnv("NODE_ENV", "production");

    await expect(createDocuSealSubmission(submission)).rejects.toBeInstanceOf(DocuSealNotConfigured);
    const err = await createDocuSealDocxSubmission(docxSubmission).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DocuSealNotConfigured);
    expect((err as DocuSealNotConfigured).status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("still gives mock submitters outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const html = await createDocuSealSubmission(submission);
    const docx = await createDocuSealDocxSubmission(docxSubmission);

    expect(String(html.id)).toMatch(/^mock_ds_/);
    expect(String(docx.id)).toMatch(/^mock_ds_/);
    expect(docx.submitters).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
