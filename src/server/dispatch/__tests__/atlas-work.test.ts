import { beforeEach, expect, it, vi } from "vitest";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { FOLDER_MIME } from "@/lib/client-drive";
import { directory, folder, workFlow } from "../atlas-work";

const db = vi.hoisted(() => ({
  visible: vi.fn(),
  clients: vi.fn(),
  single: vi.fn(),
  group: vi.fn(),
  tasks: vi.fn(),
  auth: vi.fn(),
  get: vi.fn(),
  list: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceClient: { findMany: db.clients, findFirst: db.single },
    task: { groupBy: db.group, findMany: db.tasks },
  },
}));
vi.mock("@/server/google-auth", () => ({ googleAuthForUser: db.auth }));
vi.mock("@/server/dispatch/local-pilot", () => ({ tidy: (s: string) => s.trim() }));
vi.mock("@/server/knowledge/ask", () => ({ clientsVisibleTo: db.visible }));
vi.mock("googleapis", () => ({
  google: { drive: () => ({ files: { get: db.get, list: db.list } }) },
}));

const viewer = { id: "staff", workspaceId: "test" } as EffectiveUser;
const root = "example_root";
const item = "example_subfolder";
const fake = (id: string, name: string, parents: string[] = []) => ({
  data: { id, name, parents, trashed: false, mimeType: FOLDER_MIME },
});

beforeEach(() => {
  vi.resetAllMocks();
  db.auth.mockResolvedValue({ ok: true, client: {} });
  db.visible.mockResolvedValue(new Map([["one", "Sample"]]));
  db.clients.mockResolvedValue([
    { id: "one", slug: "sample", name: "Sample", googleDriveFolderUrl: root },
  ]);
  db.single.mockResolvedValue({ googleDriveFolderUrl: root });
  db.group.mockResolvedValue([{ clientId: "one", _count: { _all: 2 } }]);
  db.get.mockResolvedValue(fake(root, "Example"));
  db.list.mockResolvedValue({
    data: {
      files: [
        { name: "Design", id: item, mimeType: FOLDER_MIME },
        { name: "Guide", id: "example_file", mimeType: "text/plain" },
        { name: "98 Restricted", id: "example_restricted", mimeType: FOLDER_MIME },
        {
          name: "Shortcut",
          id: "example_shortcut",
          mimeType: "application/vnd.google-apps.shortcut",
        },
      ],
    },
  });
});

it("limits each group to the viewer's clients and excludes Drive IDs from activity", async () => {
  const data = await directory(viewer, false);
  expect(data.clients).toEqual([
    { name: "Sample", slug: "sample", linked: false, created: 2, done: 2, open: 2 },
  ]);
  expect(db.group).toHaveBeenCalledTimes(3);
  for (const [q] of db.group.mock.calls) {
    expect(q.where).toMatchObject({
      workspaceId: "test",
      parentId: null,
      clientId: { in: ["one"] },
    });
  }
});

it("drops the entire response if access changes during aggregation", async () => {
  db.visible.mockResolvedValueOnce(new Map([["one", "Sample"]])).mockResolvedValueOnce(new Map());
  await expect(directory(viewer, true)).rejects.toThrow();
});

it("uses the viewer's own sign-in and returns only safe children", async () => {
  const result = await folder(viewer, "one", "");
  expect(db.auth).toHaveBeenCalledWith("staff", { needs: ["driveRead"] });
  expect(result).toEqual({
    state: "folder",
    crumbs: [{ id: root, name: "Example" }],
    limited: false,
    items: [
      { name: "Design", id: item, kind: "folder" },
      { name: "Guide", id: null, kind: "text" },
    ],
  });
});

it("never falls back to a shared Drive reader", async () => {
  db.auth.mockResolvedValue({ ok: false });
  await expect(folder(viewer, "one", "")).resolves.toEqual({ state: "unavailable" });
  expect(db.list).not.toHaveBeenCalled();
});

it("does not list a foreign parent or a restricted path", async () => {
  db.get.mockResolvedValueOnce(fake(item, "Other"));
  await expect(folder(viewer, "one", item)).rejects.toThrow();
  db.get.mockResolvedValueOnce(fake(item, "98 Restricted", [root]));
  await expect(folder(viewer, "one", item)).rejects.toThrow();
  expect(db.list).not.toHaveBeenCalled();
});

it("discards the response if the folder moves mid-request", async () => {
  db.get
    .mockResolvedValueOnce(fake(item, "Design", [root]))
    .mockResolvedValueOnce(fake(root, "Example"))
    .mockResolvedValueOnce(fake(item, "Design", []));
  await expect(folder(viewer, "one", item)).rejects.toThrow();
  expect(db.list).toHaveBeenCalledTimes(1);
});

it("groups the rolling year on UK dates and counts each client only once per month", async () => {
  const now = new Date("2026-12-23T14:00:00Z");
  const t = {
    clientId: "one",
    status: "DONE",
    createdAt: new Date("2026-06-30T23:15:00Z"),
    completedAt: new Date("2026-07-31T23:15:00Z"),
  };
  db.tasks.mockResolvedValue([
    t,
    t,
    { ...t, status: "DOING", createdAt: new Date("2025-12-23T23:30:00Z") },
  ]);
  const r = await workFlow("test", now);
  expect(r.first).toBe("2025-12-24");
  expect(r.months.length).toBe(13);
  expect(r.months[0]).toMatchObject({ created: 0, done: 0, clients: 0, mail: null });
  expect(r.months[7]).toMatchObject({
    start: "2026-07-01",
    created: 2,
    done: 0,
    clients: 1,
    mail: null,
  });
  expect(r.months[8]).toMatchObject({
    start: "2026-08-01",
    created: 0,
    done: 2,
    clients: 1,
    mail: null,
  });
  expect(db.tasks.mock.calls[0][0].where).toMatchObject({
    workspaceId: "test",
    parentId: null,
    clientId: { in: ["one"] },
  });
  expect(db.tasks.mock.calls[0][0].select).toEqual({
    clientId: true,
    status: true,
    createdAt: true,
    completedAt: true,
  });
  expect(JSON.stringify(r)).not.toContain('"one"');
});
it("never passes off a capped or cross-workspace read as complete", async () => {
  db.tasks.mockResolvedValueOnce(Array(20001).fill({}));
  await expect(workFlow("test")).rejects.toThrow();
  db.tasks.mockResolvedValueOnce([
    { clientId: "unknown", createdAt: new Date("2026-05-10T15:00:00Z"), status: "DOING" },
  ]);
  await expect(workFlow("test", new Date("2026-05-15T15:00:00Z"))).rejects.toThrow();
});
