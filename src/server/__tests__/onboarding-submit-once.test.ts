/**
 * §430: a client onboarding link is written once. A submitted link stops taking answers and bank
 * details, a double submit makes one client, a moved-to-workflow link is LINKED whichever path
 * made its client, and the new client's slug skips reserved route names and survives a clash.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const db = vi.hoisted(() => ({
  clientOnboarding: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  clientOnboardingBankAccount: { upsert: vi.fn(), updateMany: vi.fn() },
  clientBankAccount: { create: vi.fn(), upsert: vi.fn() },
  workspaceClient: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/clients", () => ({
  RESERVED_CLIENT_SLUGS: new Set(["summary", "new", "api", "deleted"]),
}));

import {
  autosaveOnboarding,
  moveOnboardingToWorkflow,
  saveOnboardingBank,
  submitOnboarding,
} from "../onboarding";

const TOKEN = "t".repeat(32);

function row(over: Record<string, unknown> = {}) {
  return {
    id: "ob1",
    workspaceId: "ws1",
    accessToken: TOKEN,
    status: "IN_PROGRESS",
    currentStep: 0,
    // A form with no required fields, so submit's own validation passes.
    formSnapshot: { welcome: {}, steps: [] },
    answers: {},
    companyName: "Acme",
    contactFirstName: null,
    contactLastName: null,
    billingDiffers: false,
    bankAccount: null,
    workspaceClientId: null,
    submittedAt: null,
    linkedAt: null,
    ...over,
  };
}

beforeEach(() => {
  for (const delegate of Object.values(db)) {
    for (const fn of Object.values(delegate)) (fn as ReturnType<typeof vi.fn>).mockReset();
  }
});

describe("a submitted onboarding link is read-only (§430)", () => {
  it("autosave writes nothing once the link is SUBMITTED", async () => {
    db.clientOnboarding.findUnique.mockResolvedValue(row({ status: "SUBMITTED" }));
    await autosaveOnboarding(TOKEN, { currentStep: 3 });
    expect(db.clientOnboarding.update).not.toHaveBeenCalled();
    expect(db.clientOnboarding.updateMany).not.toHaveBeenCalled();
  });

  it("autosave on an open link writes only while it is still IN_PROGRESS", async () => {
    db.clientOnboarding.findUnique.mockResolvedValue(row());
    db.clientOnboarding.updateMany.mockResolvedValue({ count: 1 });
    await autosaveOnboarding(TOKEN, { currentStep: 2 });
    expect(db.clientOnboarding.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "ob1", status: "IN_PROGRESS" } }),
    );
  });

  it("bank details are not saved once the link is SUBMITTED", async () => {
    db.clientOnboarding.findUnique.mockResolvedValue(row({ status: "SUBMITTED" }));
    await saveOnboardingBank(TOKEN, { accountNumber: "12345678" });
    expect(db.clientOnboardingBankAccount.upsert).not.toHaveBeenCalled();
  });
});

describe("bank details already on file (§455)", () => {
  beforeEach(() => db.clientOnboarding.findUnique.mockResolvedValue(row()));

  // The form fills the currency in itself, so passing the step again sent only that.
  it("are kept when nothing but a currency comes back", async () => {
    await saveOnboardingBank(TOKEN, { currency: "GBP" });
    expect(db.clientOnboardingBankAccount.upsert).not.toHaveBeenCalled();
    expect(db.clientOnboardingBankAccount.updateMany).toHaveBeenCalledWith({ where: { onboardingId: "ob1" }, data: { currency: "GBP" } });
  });

  it("are kept when every field is blank", async () => {
    await saveOnboardingBank(TOKEN, { accountHolder: " ", accountNumber: "", currency: null });
    expect(db.clientOnboardingBankAccount.upsert).not.toHaveBeenCalled();
    expect(db.clientOnboardingBankAccount.updateMany).not.toHaveBeenCalled();
  });

  it("a row with only a currency doesn't count as details, nor reach the client", async () => {
    db.clientOnboarding.findUnique.mockResolvedValue(row({ bankAccount: { currency: "GBP", accountNumberLast4: null } }));
    const out = await saveOnboardingBank(TOKEN, {});
    expect(out?.bank.onFile).toBe(false);

    db.clientOnboarding.updateMany.mockResolvedValue({ count: 1 });
    db.workspaceClient.findUnique.mockResolvedValue(null);
    db.workspaceClient.create.mockImplementation(async ({ data }) => ({ id: "c1", ...data }));
    await submitOnboarding(TOKEN);
    expect(db.clientBankAccount.create).not.toHaveBeenCalled();
    expect(db.clientBankAccount.upsert).not.toHaveBeenCalled();
  });
});

describe("submit makes one client (§430)", () => {
  it("a second submit that loses the claim creates nothing", async () => {
    db.clientOnboarding.findUnique.mockResolvedValue(row());
    db.clientOnboarding.updateMany.mockResolvedValue({ count: 0 });
    await submitOnboarding(TOKEN);
    expect(db.workspaceClient.create).not.toHaveBeenCalled();
  });

  it("the submit that wins the claim creates the client and links it", async () => {
    db.clientOnboarding.findUnique.mockResolvedValue(row());
    db.clientOnboarding.updateMany.mockResolvedValue({ count: 1 });
    db.workspaceClient.findUnique.mockResolvedValue(null);
    db.workspaceClient.create.mockImplementation(async ({ data }) => ({ id: "c1", ...data }));
    await submitOnboarding(TOKEN);
    expect(db.clientOnboarding.updateMany).toHaveBeenCalledWith({
      where: { id: "ob1", status: "IN_PROGRESS" },
      data: expect.objectContaining({ status: "SUBMITTED" }),
    });
    expect(db.workspaceClient.create).toHaveBeenCalledTimes(1);
    expect(db.clientOnboarding.update).toHaveBeenCalledWith({
      where: { id: "ob1" },
      data: { workspaceClientId: "c1" },
    });
  });

  it("a failure after the claim hands it back, so the client can submit again", async () => {
    db.clientOnboarding.findUnique.mockResolvedValue(row());
    db.clientOnboarding.updateMany.mockResolvedValue({ count: 1 });
    db.workspaceClient.findUnique.mockResolvedValue(null);
    db.workspaceClient.create.mockRejectedValue(new Error("db down"));
    await expect(submitOnboarding(TOKEN)).rejects.toThrow("db down");
    expect(db.clientOnboarding.updateMany).toHaveBeenLastCalledWith({
      where: { id: "ob1", status: "SUBMITTED" },
      data: { status: "IN_PROGRESS", submittedAt: null },
    });
  });

  it("skips a reserved slug, and moves past a slug taken between the check and the insert", async () => {
    db.clientOnboarding.findUnique.mockResolvedValue(row({ companyName: "New" }));
    db.clientOnboarding.updateMany.mockResolvedValue({ count: 1 });
    db.workspaceClient.findUnique.mockResolvedValue(null);
    const clash = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "test",
    });
    db.workspaceClient.create
      .mockRejectedValueOnce(clash)
      .mockImplementation(async ({ data }) => ({ id: "c1", ...data }));
    await submitOnboarding(TOKEN);
    const slugs = db.workspaceClient.create.mock.calls.map(([arg]) => arg.data.slug);
    expect(slugs).toEqual(["new-2", "new-3"]);
  });
});

describe("move to workflow always ends on LINKED (§430)", () => {
  it("a link whose client submit already made is marked LINKED", async () => {
    db.clientOnboarding.findFirst.mockResolvedValue(
      row({ status: "SUBMITTED", workspaceClientId: "c1" }),
    );
    db.workspaceClient.findUnique.mockResolvedValue({ slug: "acme" });
    const result = await moveOnboardingToWorkflow("ws1", "ob1");
    expect(result).toEqual({ slug: "acme" });
    expect(db.workspaceClient.create).not.toHaveBeenCalled();
    expect(db.clientOnboarding.update).toHaveBeenCalledWith({
      where: { id: "ob1" },
      data: expect.objectContaining({ status: "LINKED" }),
    });
  });
});
