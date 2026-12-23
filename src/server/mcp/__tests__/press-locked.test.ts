/** A document out for signature, or signed, can't be rewritten over MCP either (§467). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const lock = vi.hoisted(() => ({ reason: null as string | null }));
const update = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    document: {
      findUnique: vi.fn(async () => ({ id: "d1", workspaceId: "w", clientId: null, ownerId: "u1", visibility: "WORKSPACE", documentType: "PRESS", title: "MSA" })),
      findUniqueOrThrow: vi.fn(async () => ({ pressDoc: Buffer.from("docx") })),
      update,
    },
  },
}));
vi.mock("@/server/mcp/document-scope", () => ({ canReachDocument: vi.fn(async () => true) }));
vi.mock("@/server/documents/press-file", () => ({ pressEditLock: vi.fn(async () => lock.reason) }));
vi.mock("@/server/documents/press-theme", () => ({ coverBrand: vi.fn(), pressBodyOptionsFor: vi.fn(async () => ({})) }));
vi.mock("@/server/documents/press-body", () => ({
  MAX_PRESS_BYTES: 1024,
  PressBodyRefused: class extends Error {},
  appendPressBody: vi.fn(() => new Uint8Array([1])),
  setPressBody: vi.fn(() => new Uint8Array([1])),
}));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { DOCUMENT_TOOLS } from "@/server/mcp/document-tools";
import { buildPressTools } from "@/server/mcp/press-tools";

const textResult = (_p: unknown, summary?: string) => ({ content: [{ type: "text" as const, text: summary ?? "" }] });
const deps = { textResult, resolveClient: vi.fn() } as never;
const tools = [...DOCUMENT_TOOLS, ...buildPressTools(deps)];
const user = { id: "u1", role: "ADMIN", permissions: ["proposals", "docs.manage", "docs.share"], workspaceId: "w" } as unknown as EffectiveUser;
const write = (name: string) => tools.find((t) => t.name === name)!.handler(user, { documentId: "d1", markdown: "New words" });

beforeEach(() => {
  update.mockClear();
  lock.reason = null;
});

describe.each(["set_press_content", "append_press_content"])("%s", (name) => {
  it("refuses a signed document", async () => {
    lock.reason = "This document is fully executed and locked.";
    await expect(write(name)).rejects.toThrow("fully executed");
    expect(update).not.toHaveBeenCalled();
  });
  it("still writes one that isn't", async () => {
    await write(name);
    expect(update).toHaveBeenCalledOnce();
  });
});
