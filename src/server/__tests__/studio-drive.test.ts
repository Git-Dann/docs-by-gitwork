/**
 * Studio → the client's Drive (§408). Pins where the files land (Creatives / Social, else Social at
 * the top of the client folder, made when missing), what is refused before Drive is touched, and
 * that the browser's batches stay under the upload limit.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
const db = vi.hoisted(() => ({ workspaceClient: { findFirst: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/server/client-assignments", () => ({ assertClientAccess: vi.fn(async () => undefined) }));
const google = vi.hoisted(() => ({ getUserGoogleAuth: vi.fn(), googleAuthProblem: vi.fn(() => "Connect your Google account.") }));
vi.mock("@/server/google-auth", () => google);

import type { drive_v3 } from "googleapis";
import type { EffectiveUser } from "@/server/auth/effective-user";
import {
  cleanDriveName,
  driveQueryString,
  findOrMakeSocialFolder,
  pickCreativesFolder,
  pickSocialFolder,
  saveStudioFilesToDrive,
} from "@/server/studio-drive";
import { batchUploads, uploadType, uploadsFrom } from "@/components/studio/drive-save";

const user = { id: "u1", workspaceId: "w1", role: "ADMIN", permissions: ["studio"] } as unknown as EffectiveUser;

/** A Drive with folders by parent; `create` records what was made. */
function fakeDrive(tree: Record<string, { id: string; name: string }[]>) {
  const created: { name: string; parents: string[] }[] = [];
  const drive = {
    files: {
      list: vi.fn(async ({ q }: { q: string }) => {
        const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
        return { data: { files: parents.flatMap((p) => (tree[p] ?? []).map((f) => ({ ...f, parents: [p] }))) } };
      }),
      create: vi.fn(async ({ requestBody }: { requestBody: { name: string; parents: string[] } }) => {
        created.push(requestBody);
        return { data: { id: `new-${created.length}`, name: requestBody.name, webViewLink: null } };
      }),
    },
  } as unknown as drive_v3.Drive;
  return { drive, created };
}

describe("where it lands", () => {
  it("finds Creatives, however it is written", () => {
    expect(pickCreativesFolder([{ name: "Admin" }, { name: "creatives" }])?.name).toBe("creatives");
    expect(pickCreativesFolder([{ name: "03 Creative" }])?.name).toBe("03 Creative");
    expect(pickCreativesFolder([{ name: "Procreative" }])).toBeNull();
    expect(pickSocialFolder([{ name: "Social media" }])?.name).toBe("Social media");
  });

  it("uses Creatives / Social when both are there", async () => {
    const { drive, created } = fakeDrive({ root: [{ id: "cr", name: "Creatives" }], cr: [{ id: "so", name: "Social" }] });
    expect(await findOrMakeSocialFolder(drive, "root")).toMatchObject({ id: "so", path: "Creatives / Social", created: false });
    expect(created).toEqual([]);
  });

  it("makes Social inside Creatives when it isn't there", async () => {
    const { drive, created } = fakeDrive({ root: [{ id: "cr", name: "Creatives" }] });
    expect(await findOrMakeSocialFolder(drive, "root")).toMatchObject({ path: "Creatives / Social", created: true });
    expect(created[0]).toMatchObject({ name: "Social", parents: ["cr"] });
  });

  it("finds Creatives one level down", async () => {
    const { drive } = fakeDrive({ root: [{ id: "m", name: "Marketing" }], m: [{ id: "cr", name: "Creatives" }], cr: [{ id: "so", name: "Social" }] });
    expect(await findOrMakeSocialFolder(drive, "root")).toMatchObject({ id: "so", path: "Marketing / Creatives / Social" });
  });

  it("prefers an exact Creatives one level down to a fuzzy one at the top (§430)", async () => {
    const { drive } = fakeDrive({
      root: [{ id: "b", name: "Creative Brief" }, { id: "m", name: "Marketing" }],
      m: [{ id: "cr", name: "Creatives" }],
      cr: [{ id: "so", name: "Social" }],
    });
    expect(await findOrMakeSocialFolder(drive, "root")).toMatchObject({ id: "so", path: "Marketing / Creatives / Social" });
  });

  it("still uses a fuzzy top-level match when there is no exact one anywhere", async () => {
    const { drive, created } = fakeDrive({ root: [{ id: "b", name: "03 Creative" }] });
    expect(await findOrMakeSocialFolder(drive, "root")).toMatchObject({ path: "03 Creative / Social", created: true });
    expect(created[0]).toMatchObject({ parents: ["b"] });
  });

  it("doesn't guess between two exact Creatives one level down", async () => {
    const { drive, created } = fakeDrive({
      root: [{ id: "a", name: "2025" }, { id: "b", name: "2026" }],
      a: [{ id: "c1", name: "Creatives" }],
      b: [{ id: "c2", name: "Creatives" }],
    });
    expect(await findOrMakeSocialFolder(drive, "root")).toMatchObject({ path: "Social", created: true });
    expect(created[0]).toMatchObject({ parents: ["root"] });
  });

  it("with no Creatives folder, makes Social at the top of the client folder", async () => {
    const { drive, created } = fakeDrive({ root: [{ id: "a", name: "Contracts" }] });
    expect(await findOrMakeSocialFolder(drive, "root")).toMatchObject({ path: "Social", created: true });
    expect(created[0]).toMatchObject({ name: "Social", parents: ["root"] });
  });
});

describe("saving", () => {
  beforeEach(() => vi.clearAllMocks());
  const png = { name: "post__2x.png", mime: "image/png", bytes: Buffer.from([1, 2, 3]) };

  it("refuses a client with no Drive folder linked, before asking Google", async () => {
    db.workspaceClient.findFirst.mockResolvedValue({ id: "c1", googleDriveFolderUrl: null });
    await expect(saveStudioFilesToDrive(user, "acme", [png])).rejects.toThrow(/no Drive folder linked/);
    expect(google.getUserGoogleAuth).not.toHaveBeenCalled();
  });

  it("refuses anything Studio doesn't make", async () => {
    await expect(saveStudioFilesToDrive(user, "acme", [{ ...png, mime: "text/html" }])).rejects.toThrow(/Only the PNG, JPEG and zip/);
  });

  it("needs the studio permission", async () => {
    await expect(saveStudioFilesToDrive({ ...user, role: "STAFF", permissions: [] } as unknown as EffectiveUser, "acme", [png])).rejects.toThrow(/Studio permission/);
  });

  it("says to connect Google when the person hasn't", async () => {
    db.workspaceClient.findFirst.mockResolvedValue({ id: "c1", googleDriveFolderUrl: "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz" });
    google.getUserGoogleAuth.mockResolvedValue({ ok: false, reason: "not_connected" });
    await expect(saveStudioFilesToDrive(user, "acme", [png])).rejects.toThrow(/Connect your Google/);
  });

  it("names files so Drive shows them plainly", () => {
    expect(cleanDriveName("de-DE/launch__s1.png")).toBe("de-DE - launch__s1.png");
    expect(cleanDriveName("  ")).toBe("studio-export");
  });
});

describe("the browser's batches", () => {
  const f = (n: number, mb: number) => ({ name: `f${n}.png`, bytes: new Uint8Array(mb * 1024 * 1024), type: "image/png" as const });

  it("keeps each request under the limit, and never splits a file", () => {
    const batches = batchUploads([f(1, 8), f(2, 8), f(3, 8), f(4, 1)]);
    expect(batches.map((b) => b.map((x) => x.name))).toEqual([["f1.png", "f2.png"], ["f3.png", "f4.png"]]);
  });

  it("types files by extension and flattens folders", () => {
    expect(uploadType("a.jpg")).toBe("image/jpeg");
    expect(uploadType("a.zip")).toBe("application/zip");
    expect(uploadsFrom({ "de-DE/a.png": new Uint8Array(1) })[0]).toMatchObject({ name: "de-DE - a.png", type: "image/png" });
  });
});

describe("driveQueryString (§430)", () => {
  it("quotes a plain id unchanged", () => {
    expect(driveQueryString("1AbC-d_e")).toBe("'1AbC-d_e'");
  });
  it("escapes the backslash before the quote, so a trailing backslash cannot end the string", () => {
    expect(driveQueryString("a'b")).toBe("'a\\'b'");
    expect(driveQueryString("a\\")).toBe("'a\\\\'");
    expect(driveQueryString("x\\' or name contains '")).toBe("'x\\\\\\' or name contains \\''");
  });
});
