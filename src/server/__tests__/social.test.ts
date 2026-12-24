import { beforeEach, describe, expect, it, vi } from "vitest";

/** Who can open whose Social planner (§444). The database is stubbed; the rule is what's tested. */
const member = vi.fn();
const post = vi.fn();
const photo = vi.fn();
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceMember: { findFirst: (a: unknown) => member(a) },
    socialPost: { findFirst: (a: unknown) => post(a), deleteMany: vi.fn(async () => ({ count: 1 })) },
    socialPhoto: { findFirst: (a: unknown) => photo(a), count: async () => 0, create: vi.fn() },
  },
}));

vi.mock("@/auth", () => ({ auth: async () => null }));

const { addPhoto, deletePost, plannerOwner, readPhoto } = await import("../social");
type U = Parameters<typeof plannerOwner>[0];
const user = (role: string, id = "me"): U => ({ id, role, workspaceId: "ws", permissions: [] }) as unknown as U;

beforeEach(() => {
  member.mockReset().mockImplementation(async ({ where }: { where: { userId: string } }) => ({ role: "STAFF", user: { id: where.userId, name: "A Person", email: "a@example.com" } }));
  post.mockReset();
  photo.mockReset();
});

describe("a planner belongs to one person", () => {
  it("opens your own, always inside your own business", async () => {
    expect((await plannerOwner(user("DEVELOPER"))).id).toBe("me");
    expect(member.mock.calls[0][0].where).toEqual({ workspaceId: "ws", userId: "me", archivedAt: null });
  });

  it("opens a colleague's only for a Super Admin; anyone else gets a 404", async () => {
    expect((await plannerOwner(user("SUPER_ADMIN"), "other")).id).toBe("other");
    for (const role of ["ADMIN", "STAFF", "DEVELOPER"]) await expect(plannerOwner(user(role), "other")).rejects.toMatchObject({ status: 404 });
  });

  it("refuses a guest, and a Super Admin can't open a guest's or a stranger's", async () => {
    await expect(plannerOwner(user("GUEST"))).rejects.toMatchObject({ status: 403 });
    member.mockResolvedValueOnce({ role: "GUEST", user: { id: "g", name: "", email: "g@example.com" } });
    await expect(plannerOwner(user("SUPER_ADMIN"), "g")).rejects.toMatchObject({ status: 404 });
    member.mockResolvedValueOnce(null);
    await expect(plannerOwner(user("SUPER_ADMIN"), "x")).rejects.toMatchObject({ status: 404 });
  });

  it("holds the same rule for a post or photo reached by its id", async () => {
    post.mockResolvedValue({ userId: "other" });
    photo.mockResolvedValue({ userId: "other", mime: "image/png", data: new Uint8Array() });
    await expect(deletePost(user("STAFF"), "p")).rejects.toMatchObject({ status: 404 });
    await expect(readPhoto(user("STAFF"), "p")).rejects.toMatchObject({ status: 404 });
    await expect(deletePost(user("SUPER_ADMIN"), "p")).resolves.toBeUndefined();
    expect(post.mock.calls[0][0].where).toEqual({ id: "p", workspaceId: "ws" });
  });

  it("takes a photo by what it is, not what it says it is", async () => {
    await expect(addPhoto(user("STAFF"), null, "x.png", Buffer.from("<svg onload=alert(1)>"))).rejects.toMatchObject({ status: 400 });
  });
});
