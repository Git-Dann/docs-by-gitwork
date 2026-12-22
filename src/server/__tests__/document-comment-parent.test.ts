/** A reply can only hang off a comment on the same document. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { count, create } = vi.hoisted(() => ({ count: vi.fn(), create: vi.fn(async ({ data }: { data: unknown }) => data) }));
vi.mock("@/lib/prisma", () => ({ prisma: { documentComment: { count, create } } }));

import { createPublicComment, createWorkspaceComment } from "@/server/document-comments";

const base = { documentId: "doc-a", sectionId: null, body: "Hi" };

beforeEach(() => vi.clearAllMocks());

describe("comment replies", () => {
  it("refuses a parent from another document", async () => {
    count.mockResolvedValue(0);
    await expect(
      createPublicComment({ ...base, parentId: "comment-on-doc-b", authorName: "A", authorEmail: "a@x.com" }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createWorkspaceComment({ ...base, parentId: "comment-on-doc-b", authorName: "A", authorUserId: "u" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(count).toHaveBeenCalledWith({ where: { id: "comment-on-doc-b", documentId: "doc-a" } });
    expect(create).not.toHaveBeenCalled();
  });

  it("accepts a parent on the same document, and a top-level comment without a lookup", async () => {
    count.mockResolvedValue(1);
    await createWorkspaceComment({ ...base, parentId: "comment-on-doc-a", authorName: "A", authorUserId: "u" });
    await createPublicComment({ ...base, parentId: null, authorName: "A", authorEmail: "a@x.com" });
    expect(count).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(2);
  });
});
