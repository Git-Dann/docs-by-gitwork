import { google } from "googleapis";
import { prisma } from "@/lib/prisma";
import { googleAuthForUser } from "@/server/google-auth";
import { clientsVisibleTo } from "@/server/knowledge/ask";
import { driveFolderIdFromUrl, isDriveId, FOLDER_MIME, driveFileKind } from "@/lib/client-drive";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { check } from "./atlas-contract";
import { tidy } from "@/server/dispatch/local-pilot";

export async function directory(user: EffectiveUser, driveEnabled: boolean, now = new Date()) {
  const workspaceId = user.workspaceId;
  const visible = await clientsVisibleTo(user);
  const clients = await prisma.workspaceClient.findMany({
    where: { workspaceId, id: { in: [...visible.keys()] }, status: "ACTIVE" },
    select: { id: true, slug: true, name: true, googleDriveFolderUrl: true },
    orderBy: { name: "asc" },
    take: 201,
  });
  const page = clients.slice(0, 200);
  const where = { workspaceId, clientId: { in: page.map((x) => x.id) }, parentId: null };
  const since = new Date(+now - 28 * 86400000);
  const [added, closed, open] = await Promise.all([
    prisma.task.groupBy({
      by: ["clientId"],
      where: { ...where, createdAt: { gte: since, lte: now } },
      _count: { _all: true },
    }),
    prisma.task.groupBy({
      by: ["clientId"],
      where: { ...where, status: "DONE", completedAt: { gte: since, lte: now } },
      _count: { _all: true },
    }),
    prisma.task.groupBy({
      by: ["clientId"],
      where: { ...where, status: { not: "DONE" }, archivedAt: null },
      _count: { _all: true },
    }),
  ]);
  const allowed = await clientsVisibleTo(user);
  check(page.every((x) => allowed.has(x.id)));
  const byClient = (rows: typeof added, id: string) =>
    rows.find((x) => x.clientId === id)?._count._all ?? 0;
  return {
    state: "directory",
    limited: clients.length > 200,
    through: now.toISOString(),
    clients: page.map((c) => ({
      slug: c.slug,
      name: tidy(c.name).slice(0, 120),
      created: byClient(added, c.id),
      done: byClient(closed, c.id),
      open: byClient(open, c.id),
      linked: driveEnabled && !!driveFolderIdFromUrl(c.googleDriveFolderUrl),
    })),
  };
}

const restricted =
  /^(98 Restricted|99 Archive|Archived Clients|\.env\b|credentials\b|passwords\b|payroll\b|private keys\b)/i;
export async function folder(user: EffectiveUser, clientId: string, target: string) {
  check(!target || isDriveId(target));
  const lookup = () =>
    prisma.workspaceClient.findFirst({
      where: { workspaceId: user.workspaceId, id: clientId, status: "ACTIVE" },
      select: { googleDriveFolderUrl: true },
    });
  const root = driveFolderIdFromUrl((await lookup())?.googleDriveFolderUrl);
  check(root && isDriveId(root));
  const token = await googleAuthForUser(user.id, { needs: ["driveRead"] });
  if (!token.ok) return { state: "unavailable" };
  const drive = google.drive({ version: "v3", auth: token.client });
  // Recheck ancestry with the requesting user's own Drive session, also after listing.
  // The shared folder cache is intentionally not used for access decisions.
  const ancestry = async () => {
    let id: string = target || root;
    const crumbs: { name: string; id: string }[] = [];
    for (let i = 0; i < 24; i++) {
      const { data: x } = await drive.files.get({
        fileId: id,
        fields: "id,name,mimeType,parents,trashed",
        supportsAllDrives: true,
      });
      check(
        x.id === id &&
          x.trashed === false &&
          x.mimeType === FOLDER_MIME &&
          x.name &&
          !restricted.test(x.name.trim()),
      );
      crumbs.unshift({ name: tidy(x.name).slice(0, 128), id });
      if (id === root) return crumbs;
      check(x.parents?.length === 1 && isDriveId(x.parents[0]));
      id = x.parents[0];
    }
    throw Error();
  };
  const crumbs = await ancestry();
  const { data } = await drive.files.list({
    q: "'" + (target || root) + "' in parents and trashed = false",
    fields: "nextPageToken,incompleteSearch,files(id,name,mimeType)",
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
    pageSize: 300,
    orderBy: "folder,name_natural",
  });
  check(
    root === driveFolderIdFromUrl((await lookup())?.googleDriveFolderUrl) &&
      JSON.stringify(crumbs) === JSON.stringify(await ancestry()),
  );
  return {
    state: "folder",
    crumbs,
    limited: !!data.nextPageToken || !!data.incompleteSearch,
    items: (data.files ?? []).flatMap((x) => {
      if (
        !x.name ||
        restricted.test(x.name.trim()) ||
        !isDriveId(x.id) ||
        x.mimeType === "application/vnd.google-apps.shortcut"
      )
        return [];
      const kind = driveFileKind(x.mimeType);
      return [{ name: tidy(x.name).slice(0, 128), kind, id: kind === "folder" ? x.id : null }];
    }),
  };
}

// Staff-wide business counts only. Never select a task title, a person's identity,
// a client name or any evidence. Group on UK civil dates, including summer time.
export async function workFlow(workspaceId: string, now = new Date()) {
  const fmt = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" });
  const through = fmt.format(now);
  const end = new Date(Date.parse(through + "T12:00Z") + 86400000).toISOString().slice(0, 10);
  const first =
    String(Number(end.slice(0, 4)) - 1) + "-" + (end.slice(5) === "02-29" ? "02-28" : end.slice(5));
  const clients = await prisma.workspaceClient.findMany({
    where: { workspaceId, status: "ACTIVE" },
    select: { id: true },
    take: 1001,
  });
  check(clients.length > 0 && clients.length <= 1000);
  const range = { gte: new Date(Date.parse(first + "T00:00:00Z") - 3600000), lte: now };
  const rows = await prisma.task.findMany({
    where: {
      workspaceId,
      clientId: { in: clients.map((c) => c.id) },
      parentId: null,
      OR: [{ createdAt: range }, { status: "DONE", completedAt: range }],
    },
    select: { clientId: true, createdAt: true, completedAt: true, status: true },
    take: 20001,
  });
  check(rows.length <= 20000);
  const groups = new Map<
    string,
    { start: string; until: string; created: number; done: number; ids: Set<string> }
  >();
  for (let start = first; start < end;) {
    const next = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 1))
      .toISOString()
      .slice(0, 10);
    const until = next < end ? next : end;
    groups.set(start.slice(0, 7), { start, until, created: 0, done: 0, ids: new Set() });
    start = until;
  }
  const allowed = new Set(clients.map((c) => c.id));
  function count(id: string, at: Date | null, key: "created" | "done") {
    if (!at || at > now) return;
    const day = fmt.format(at);
    if (day < first || day >= end) return;
    const bucket = groups.get(day.slice(0, 7));
    check(bucket && allowed.has(id));
    bucket[key]++;
    bucket.ids.add(id);
  }
  for (const t of rows) {
    count(t.clientId, t.createdAt, "created");
    if (t.status === "DONE") count(t.clientId, t.completedAt, "done");
  }
  return {
    version: 1,
    timeZone: "Europe/London",
    first,
    through,
    checked: now.getTime(),
    boards: clients.length,
    partial: 0,
    missing: 0,
    months: [...groups.values()].map(({ ids, ...m }) => ({
      ...m,
      clients: ids.size,
      mail: null as number | null,
    })),
  };
}
