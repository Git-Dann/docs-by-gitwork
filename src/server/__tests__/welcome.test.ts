import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Onboarding on the server (CLAUDE.md §274), run as Gitwork, as a business that existed before
 * onboarding, and as a new business. Only the new business gets a welcome page, a welcome email,
 * a sample client or an HQ offer; the other two get a 404 or nothing, and nothing is written.
 */

type Ws = {
  id: string;
  slug: string;
  name: string;
  onboardingRequired: boolean;
  onboardingCompletedAt: Date | null;
  onboardingDismissedAt: Date | null;
  onboardingSampleClientId: string | null;
  billingStatus: string;
  trialEndsAt: Date | null;
  modulesRestricted: boolean;
  enabledModules: string[];
};

const db = vi.hoisted(() => ({
  workspaces: [] as Array<Record<string, unknown>>,
  clients: [] as Array<{ id: string; workspaceId: string; slug: string; name: string }>,
  tasks: [] as Array<{ clientId: string; workspaceId: string; title: string }>,
  emails: [] as Array<{ workspaceId: string | null; to: string; subject: string; text?: string }>,
  updates: [] as Array<{ id: string; data: Record<string, unknown> }>,
}));

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));
vi.mock("@/server/auth/effective-user", () => ({
  NotFoundError: class NotFoundError extends Error {
    status = 404;
  },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => db.workspaces.find((w) => w.id === where.id) ?? null),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => db.workspaces.find((w) => w.id === where.id)),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        db.updates.push({ id: where.id, data });
        Object.assign(db.workspaces.find((w) => w.id === where.id)!, data);
      }),
    },
    workspaceMember: { count: vi.fn(async () => 0) },
    workspaceInvite: { count: vi.fn(async () => 0) },
    workspaceConnection: { count: vi.fn(async () => 0) },
    workspaceClient: {
      count: vi.fn(async ({ where }: { where: { workspaceId: string } }) => db.clients.filter((c) => c.workspaceId === where.workspaceId).length),
      findFirst: vi.fn(async ({ where }: { where: { id?: string; workspaceId: string; name?: string } }) =>
        db.clients.find(
          (c) => c.workspaceId === where.workspaceId && (where.id ? c.id === where.id : true) && (where.name ? c.name === where.name : true),
        ) ?? null,
      ),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        db.clients = db.clients.filter((c) => c.id !== where.id);
      }),
    },
    task: {
      create: vi.fn(async ({ data }: { data: { clientId: string; workspaceId: string; title: string } }) => db.tasks.push(data)),
      deleteMany: vi.fn(async ({ where }: { where: { clientId: string } }) => {
        db.tasks = db.tasks.filter((t) => t.clientId !== where.clientId);
      }),
    },
  },
}));
vi.mock("@/server/clients", () => ({
  createClientRecord: vi.fn(async (workspaceId: string, input: { name: string }) => {
    const c = { id: `c${db.clients.length + 1}`, workspaceId, name: input.name, slug: input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") };
    db.clients.push(c);
    return c;
  }),
}));
vi.mock("@/server/team", () => ({
  createInvite: vi.fn(async (_ws: string, _by: string, opts: { email: string }) => ({ token: "tok1", email: opts.email })),
}));
vi.mock("@/server/email", () => ({
  escapeHtml: (s: string) => s,
  sendWorkspaceEmail: vi.fn(async (m: { workspaceId: string | null; to: string; subject: string; text?: string }) => {
    db.emails.push(m);
    return { ok: true, id: "e1" };
  }),
}));
vi.mock("@/server/workspace-identity", async () => {
  const { workspaceIdentity } = await import("@/lib/workspace-identity");
  return {
    loadWorkspaceIdentity: vi.fn(async (id: string) => {
      const w = db.workspaces.find((x) => x.id === id) as Ws | undefined;
      return workspaceIdentity({ slug: w?.slug, name: w?.name, branding: null });
    }),
  };
});

import {
  addSampleClient,
  inviteFromWelcome,
  removeSampleClient,
  sendWelcomeEmail,
  settleWelcome,
  welcomeState,
  welcomeSummary,
} from "@/server/welcome";
import type { EffectiveUser } from "@/server/auth/effective-user";

function ws(id: string, slug: string, onboardingRequired: boolean, extra: Partial<Ws> = {}): Ws {
  return {
    id,
    slug,
    name: slug === "gitwork" ? "Gitwork" : `${slug[0].toUpperCase()}${slug.slice(1)}`,
    onboardingRequired,
    onboardingCompletedAt: null,
    onboardingDismissedAt: null,
    onboardingSampleClientId: null,
    billingStatus: onboardingRequired ? "TRIALING" : "COMPLIMENTARY",
    trialEndsAt: new Date("2026-12-24T12:00:00Z"),
    modulesRestricted: false,
    enabledModules: [],
    ...extra,
  };
}
const owner = (workspaceId: string, role = "SUPER_ADMIN"): EffectiveUser => ({
  id: `u-${workspaceId}`,
  email: `owner@${workspaceId}.test`,
  name: "Ada Owner",
  avatarUrl: null,
  role,
  permissions: [],
  workspaceId,
  membershipId: `m-${workspaceId}`,
});

beforeEach(() => {
  db.workspaces = [ws("ws-g", "gitwork", false), ws("ws-old", "canary", false), ws("ws-new", "acme", true)];
  db.clients = [];
  db.tasks = [];
  db.emails = [];
  db.updates = [];
});

const notFound = expect.objectContaining({ status: 404 });

describe("Gitwork and existing workspaces are untouched", () => {
  for (const id of ["ws-g", "ws-old"]) {
    it(`${id}: no welcome page, no HQ offer, no sample, no invite, no email, nothing written`, async () => {
      await expect(welcomeState(owner(id))).rejects.toEqual(notFound);
      expect(await welcomeSummary(owner(id))).toBeNull();
      await expect(addSampleClient(owner(id))).rejects.toEqual(notFound);
      await expect(removeSampleClient(owner(id))).rejects.toEqual(notFound);
      await expect(settleWelcome(owner(id), "dismiss")).rejects.toEqual(notFound);
      await expect(inviteFromWelcome(owner(id), { email: "x@y.test", role: null })).rejects.toEqual(notFound);
      expect(await sendWelcomeEmail({ workspaceId: id, to: "x@y.test", ownerName: "X", trialEndsAt: null })).toBe(false);
      expect(db.emails).toEqual([]);
      expect(db.clients).toEqual([]);
      expect(db.updates).toEqual([]);
    });
  }
});

describe("a new business is shown round", () => {
  it("its owner sees six steps and HQ offers them, until skipped", async () => {
    const state = await welcomeState(owner("ws-new"));
    expect(state.steps).toHaveLength(6);
    expect(state.done).toBe(1);
    expect(state.trialEndsAt).toBe("2026-12-24T12:00:00.000Z");
    expect(await welcomeSummary(owner("ws-new"))).toEqual({ done: 1, total: 6 });
    await settleWelcome(owner("ws-new"), "dismiss");
    expect(await welcomeSummary(owner("ws-new"))).toBeNull();
  });

  it("an Admin who isn't an owner can't open it", async () => {
    await expect(welcomeState(owner("ws-new", "ADMIN"))).rejects.toEqual(notFound);
    expect(await welcomeSummary(owner("ws-new", "ADMIN"))).toBeNull();
  });

  it("adds a labelled sample client with one task, and removes both in one go", async () => {
    const client = await addSampleClient(owner("ws-new"));
    expect(client.name).toMatch(/^Sample · /);
    expect(db.tasks).toHaveLength(1);
    expect(db.tasks[0].title).toMatch(/^Sample · /);
    expect((await welcomeState(owner("ws-new"))).sampleClient?.name).toBe(client.name);
    // A second press doesn't make a second one.
    await addSampleClient(owner("ws-new"));
    expect(db.clients).toHaveLength(1);

    await removeSampleClient(owner("ws-new"));
    expect(db.clients).toEqual([]);
    expect(db.tasks).toEqual([]);
    expect((await welcomeState(owner("ws-new"))).sampleClient).toBeNull();
  });

  it("an invite from the welcome page is emailed", async () => {
    const res = await inviteFromWelcome(owner("ws-new"), { email: "sam@acme.test", role: "ADMIN" });
    expect(res).toEqual({ url: expect.stringMatching(/\/invite\/tok1$/), emailed: true });
    expect(db.emails.at(-1)).toMatchObject({ workspaceId: "ws-new", to: "sam@acme.test" });
  });

  it("the welcome email names the trial and links to the welcome page", async () => {
    expect(
      await sendWelcomeEmail({ workspaceId: "ws-new", to: "ada@acme.test", ownerName: "Ada Owner", trialEndsAt: new Date("2026-12-24T12:00:00Z") }),
    ).toBe(true);
    const mail = db.emails.at(-1)!;
    expect(mail).toMatchObject({ workspaceId: "ws-new", to: "ada@acme.test" });
    expect(mail.text).toContain("/app/welcome");
    expect(mail.text).toContain("until 24 December 2026");
  });

  it("a failing mail server never throws", async () => {
    const { sendWorkspaceEmail } = await import("@/server/email");
    vi.mocked(sendWorkspaceEmail).mockRejectedValueOnce(new Error("smtp down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await sendWelcomeEmail({ workspaceId: "ws-new", to: "a@b.test", ownerName: null, trialEndsAt: null })).toBe(false);
    err.mockRestore();
  });
});
