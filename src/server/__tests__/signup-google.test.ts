// @vitest-environment node
/**
 * Sign up with Google (CLAUDE.md §424): the state must match this browser's cookie and is spent
 * once; the ID token must be Google's, for our client, with our nonce and a verified email; an
 * address that already has an account makes nothing; a new one makes the business and connects
 * the owner's Google.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ states: [] as Row[], users: [] as Row[] }));

vi.mock("@/lib/prisma", () => {
  const match = (row: Row, where: Row = {}) =>
    Object.entries(where).every(([k, v]) => (v && typeof v === "object" && !(v instanceof Date) ? true : row[k] === v));
  return {
    prisma: {
      oAuthConnectState: {
        deleteMany: vi.fn(async ({ where }: { where: Row }) => {
          if (typeof where.id !== "string") return { count: 0 };
          const i = db.states.findIndex((s) => s.id === where.id);
          if (i < 0) return { count: 0 };
          db.states.splice(i, 1);
          return { count: 1 };
        }),
        create: vi.fn(async ({ data }: { data: Row }) => {
          const row = { id: `s${db.states.length + 1}`, ...data };
          db.states.push(row);
          return row;
        }),
        findFirst: vi.fn(async ({ where }: { where: Row }) => db.states.find((s) => match(s, where)) ?? null),
        delete: vi.fn(async ({ where }: { where: Row }) => {
          const i = db.states.findIndex((s) => s.id === where.id);
          return db.states.splice(i, 1)[0];
        }),
      },
      user: { findUnique: vi.fn(async ({ where }: { where: Row }) => db.users.find((u) => u.email === where.email) ?? null) },
    },
  };
});

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null), signIn: vi.fn() }));

const created = vi.hoisted(() => [] as Row[]);
vi.mock("@/server/billing/signup", async (importActual) => {
  const actual = await importActual<typeof import("@/server/billing/signup")>();
  return {
    ...actual,
    createSignupBusiness: vi.fn(async (input: Row) => {
      created.push(input);
      return { email: input.email, workspaceId: "ws_new", userId: "u_new" };
    }),
  };
});
vi.mock("@/server/billing/plans", () => ({
  getDefaultPlan: vi.fn(async () => ({ id: "plan-trial", modules: ["proposals"], trialDays: 14 })),
}));
const savedGoogle = vi.hoisted(() => [] as Row[]);
vi.mock("@/server/google-business-oauth", async (importActual) => {
  const actual = await importActual<typeof import("@/server/google-business-oauth")>();
  return { ...actual, saveBusinessGoogle: vi.fn(async (userId: string, input: Row) => void savedGoogle.push({ userId, ...input })) };
});

import { SignupError } from "@/server/billing/signup";
import { TERMS_VERSION } from "@/lib/legal";
import { checkIdClaims, finishGoogleSignup, googleSignupAvailable, startGoogleSignup } from "@/server/billing/signup-google";

const CLIENT = "client-123.apps.googleusercontent.com";
const NOW = new Date("2026-12-22T10:00:00Z");

function idToken(claims: Row): string {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b({ alg: "RS256" })}.${b(claims)}.sig`;
}

function google(claims: Row, extra: Row = {}) {
  return vi.fn(async () => new Response(JSON.stringify({ id_token: idToken(claims), refresh_token: "1//rt", scope: "openid email calendar", ...extra }), { status: 200 })) as unknown as typeof fetch;
}

const goodClaims = (nonce: string, over: Row = {}) => ({
  iss: "https://accounts.google.com",
  aud: CLIENT,
  exp: Math.floor(NOW.getTime() / 1000) + 600,
  nonce,
  email: "Sam@Acme.test",
  email_verified: true,
  name: "Sam Smith",
  ...over,
});

beforeEach(() => {
  db.states.splice(0);
  db.users.splice(0);
  created.splice(0);
  savedGoogle.splice(0);
  process.env.AUTH_GOOGLE_BUSINESS_ID = CLIENT;
  process.env.AUTH_GOOGLE_BUSINESS_SECRET = "secret";
});

async function started(businessName = "Acme Studio") {
  const { state, url } = await startGoogleSignup({ businessName, acceptTerms: true, now: NOW });
  const nonce = new URL(url).searchParams.get("nonce")!;
  return { state, nonce, url };
}

describe("when it is offered", () => {
  it("needs the sign-up live and the business Google client set up", () => {
    const live = { SIGNUP_ENABLED: "1", STRIPE_SECRET_KEY: "sk", STRIPE_WEBHOOK_SECRET: "wh" };
    expect(googleSignupAvailable({ ...live, AUTH_GOOGLE_BUSINESS_ID: "id", AUTH_GOOGLE_BUSINESS_SECRET: "s" })).toBe(true);
    expect(googleSignupAvailable(live)).toBe(false);
    expect(googleSignupAvailable({ AUTH_GOOGLE_BUSINESS_ID: "id", AUTH_GOOGLE_BUSINESS_SECRET: "s" })).toBe(false);
  });
});

describe("starting", () => {
  it("stores the state hashed with a nonce, and asks Google for sign-in, calendar and Drive files", async () => {
    const { state, nonce, url } = await started();
    expect(db.states[0]).toMatchObject({ provider: "signup-google", payload: { businessName: "Acme Studio", nonce } });
    expect(db.states[0].stateHash).not.toBe(state);
    const scope = new URL(url).searchParams.get("scope")!;
    expect(scope).toContain("calendar.readonly");
    expect(scope).toContain("drive.file");
    expect(scope).not.toContain("gmail");
    expect(new URL(url).searchParams.get("redirect_uri")).toMatch(/\/api\/signup\/google\/callback$/);
  });
  it("refuses a business name that isn't one", async () => {
    await expect(startGoogleSignup({ businessName: "x", acceptTerms: true })).rejects.toBeInstanceOf(SignupError);
    await expect(startGoogleSignup({ businessName: "Gitwork", acceptTerms: true })).rejects.toThrow(/different business name/);
  });
  it("refuses to start without the Terms box ticked, and stores nothing (§425)", async () => {
    await expect(startGoogleSignup({ businessName: "Acme Studio", now: NOW })).rejects.toThrow(/agree to the Terms/);
    expect(db.states).toHaveLength(0);
  });
});

describe("the callback", () => {
  it("makes the business for a new, verified address and connects their Google", async () => {
    const { state, nonce } = await started();
    const out = await finishGoogleSignup({ state, cookie: state, code: "c", now: NOW }, google(goodClaims(nonce)));
    expect(out).toEqual({ kind: "created", email: "sam@acme.test", workspaceId: "ws_new" });
    expect(created).toMatchObject([{ email: "sam@acme.test", ownerName: "Sam Smith", businessName: "Acme Studio", passwordHash: null, via: "signup-google" }]);
    // The Terms they agreed to on the form go onto the owner and the business (§425).
    expect(created[0].terms).toMatchObject({ version: TERMS_VERSION, acceptedAt: NOW });
    expect(savedGoogle).toMatchObject([{ userId: "u_new", refreshToken: "1//rt" }]);
  });

  it("makes nothing for an address that already has an account", async () => {
    db.users.push({ id: "u1", email: "sam@acme.test" });
    const { state, nonce } = await started();
    const out = await finishGoogleSignup({ state, cookie: state, code: "c", now: NOW }, google(goodClaims(nonce)));
    expect(out).toEqual({ kind: "exists", email: "sam@acme.test" });
    expect(created).toHaveLength(0);
  });

  it("refuses a state without this browser's cookie, and spends it on first use", async () => {
    const { state, nonce } = await started();
    await expect(finishGoogleSignup({ state, cookie: null, code: "c", now: NOW }, google(goodClaims(nonce)))).rejects.toBeInstanceOf(SignupError);
    await expect(finishGoogleSignup({ state, cookie: "other".padEnd(43, "x"), code: "c", now: NOW }, google(goodClaims(nonce)))).rejects.toThrow(/start again/);
    await finishGoogleSignup({ state, cookie: state, code: "c", now: NOW }, google(goodClaims(nonce)));
    await expect(finishGoogleSignup({ state, cookie: state, code: "c", now: NOW }, google(goodClaims(nonce)))).rejects.toThrow(/start again/);
    expect(created).toHaveLength(1);
  });

  it("makes one business when the callback arrives twice at once (§430)", async () => {
    const { state, nonce } = await started();
    const results = await Promise.allSettled([
      finishGoogleSignup({ state, cookie: state, code: "c", now: NOW }, google(goodClaims(nonce))),
      finishGoogleSignup({ state, cookie: state, code: "c", now: NOW }, google(goodClaims(nonce))),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(created).toHaveLength(1);
  });

  it("refuses a lapsed state", async () => {
    const { state, nonce } = await started();
    const later = new Date(NOW.getTime() + 16 * 60_000);
    await expect(finishGoogleSignup({ state, cookie: state, code: "c", now: later }, google(goodClaims(nonce)))).rejects.toThrow(/start again/);
    expect(created).toHaveLength(0);
  });

  it("refuses an ID token with another nonce", async () => {
    const { state } = await started();
    await expect(finishGoogleSignup({ state, cookie: state, code: "c", now: NOW }, google(goodClaims("someone-elses")))).rejects.toThrow(/didn't confirm/);
    expect(created).toHaveLength(0);
  });
});

describe("the ID token", () => {
  const expectOk = { clientId: CLIENT, nonce: "n", now: NOW };
  it("must be Google's, for our client, unexpired and verified", () => {
    expect(checkIdClaims(goodClaims("n"), expectOk)).toEqual({ email: "sam@acme.test", name: "Sam Smith" });
    expect(() => checkIdClaims(goodClaims("n", { iss: "https://evil.test" }), expectOk)).toThrow(SignupError);
    expect(() => checkIdClaims(goodClaims("n", { aud: "another-client" }), expectOk)).toThrow(SignupError);
    expect(() => checkIdClaims(goodClaims("n", { exp: Math.floor(NOW.getTime() / 1000) - 1 }), expectOk)).toThrow(SignupError);
    expect(() => checkIdClaims(goodClaims("n", { email_verified: false }), expectOk)).toThrow(/verified/);
    expect(() => checkIdClaims(null, expectOk)).toThrow(SignupError);
  });
  it("never admits a Gitwork address", () => {
    expect(() => checkIdClaims(goodClaims("n", { email: "dan@gitwork.co.uk" }), expectOk)).toThrow(/Gitwork people/);
  });
});
