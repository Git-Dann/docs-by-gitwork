/**
 * The Social planner (§444): each person's LinkedIn posts, and what the writer may say for them.
 *
 * Who can reach what:
 *  - Your own planner: anyone inside the business.
 *  - Someone else's: Admins and Super Admins, so a post can be prepared for a colleague. Everyone
 *    else gets a 404 for it, never a 403, so an id can't be probed.
 *  - Guests and clients: nothing.
 *  - The AI writer: the same people, up to a daily limit (§471, social-writer.ts).
 * Every query is scoped to the caller's workspace AND the planner's owner.
 *
 * Nothing here posts to LinkedIn. A person copies the post out and presses Post themselves.
 *
 * Images are not stored: a post holds the words they are drawn from (src/types/social.ts), and
 * unsaved drafts never leave the browser.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sniffImage } from "@/lib/forge-import/images";
import { addDays } from "@/lib/my-work/quick-add";
import { SOCIAL_LATE_DAYS, type SocialDueInput } from "@/lib/needs-you";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import { tonesFrom, GITWORK_TONES } from "@/lib/social/brand";
import { EMPTY_PROFILE, GITWORK_PROFILE } from "@/lib/social/house";
import { isSceneKind, PACK_IDS, type PackId } from "@/lib/social/scenes";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import { workspaceIdentity } from "@/lib/workspace-identity";
import { buildBrand } from "@/components/studio/brand-core";
import { canSeeAllClients, ForbiddenError, NotFoundError, type EffectiveUser } from "@/server/auth/effective-user";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { placementClientIds } from "@/server/client-assignments";
import { isAtLeast, isExternalRole } from "@/types/auth";
import type { DesignTokens } from "@/types/design-tokens";
import type { SocialArt, SocialBrand, SocialBrandOption, SocialPlannerDTO, SocialPostDTO, SocialPostFields, SocialProfileDTO } from "@/types/social";

/** Posted ones shown under "Posted". Everything still to post is always shown. */
const POSTED_SHOWN = 60;
const MAX_POSTS = 500;
export const MAX_PHOTOS = 30;
/** After the browser has shrunk it to 1600px. A bigger one didn't come from the planner. */
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

const bad = (message: string) => Object.assign(new Error(message), { status: 400 });

export interface PlannerOwner {
  id: string;
  name: string;
}

/** Super Admins only (Dan, 24 Dec 2026): what someone is planning to say is theirs until it's posted. */
function canOpenOthers(user: EffectiveUser): boolean {
  return isAtLeast(user.role, "SUPER_ADMIN");
}

/** Whose planner this is, or a 404. The one place that decides it, used by every function here. */
export async function plannerOwner(user: EffectiveUser, forId?: string | null): Promise<PlannerOwner> {
  if (isExternalRole(user.role)) throw new ForbiddenError("The Social planner is for your own team.");
  const id = forId || user.id;
  if (id !== user.id && !canOpenOthers(user)) throw new NotFoundError("Planner not found");
  const member = await prisma.workspaceMember.findFirst({
    where: { workspaceId: user.workspaceId, userId: id, ...ACTIVE_MEMBER },
    select: { role: true, user: { select: { id: true, name: true, email: true } } },
  });
  if (!member || isExternalRole(member.role)) throw new NotFoundError("Planner not found");
  return { id: member.user.id, name: member.user.name?.trim() || member.user.email };
}

async function isHome(workspaceId: string): Promise<boolean> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { slug: true } });
  return ws?.slug === HOME_WORKSPACE_SLUG;
}

/** Picture packs are Gitwork's own photographs, so only its workspace has them. */
export function packsFor(home: boolean): PackId[] {
  return home ? [...PACK_IDS] : [];
}

// ── Profile ─────────────────────────────────────────────────────────────────

type ProfileRow = Prisma.SocialProfileGetPayload<object>;

function profileDTO(row: ProfileRow | null, home: boolean): SocialProfileDTO {
  if (!row) return home ? GITWORK_PROFILE : EMPTY_PROFILE;
  return {
    role: row.role,
    voice: row.voice,
    topics: row.topics,
    facts: row.facts,
    link: row.link,
    brands: row.brands,
    packs: packsFor(home).filter((p) => row.packs.includes(p)),
    days: row.days,
  };
}

export async function loadProfile(user: EffectiveUser, owner: PlannerOwner): Promise<{ profile: SocialProfileDTO; home: boolean; started: boolean }> {
  const [row, home] = await Promise.all([
    prisma.socialProfile.findFirst({ where: { workspaceId: user.workspaceId, userId: owner.id }, orderBy: { createdAt: "asc" } }),
    isHome(user.workspaceId),
  ]);
  return { profile: profileDTO(row, home), home, started: !!row };
}

export async function saveProfile(user: EffectiveUser, forId: string | null | undefined, input: SocialProfileDTO): Promise<SocialProfileDTO> {
  const owner = await plannerOwner(user, forId);
  const { profile: before, home } = await loadProfile(user, owner);
  // A brand can be added only by someone who can see that client; one already there may stay.
  const allowed = new Set([...before.brands, ...(await visibleBrands(user)).map((b) => b.slug)]);
  const data = {
    ...input,
    brands: [...new Set(input.brands)].filter((b) => allowed.has(b)),
    packs: packsFor(home).filter((p) => input.packs.includes(p)),
    days: [...new Set(input.days)].sort(),
  };
  const row = await prisma.$transaction(async (tx) => {
    const existing = await tx.socialProfile.findFirst({ where: { workspaceId: user.workspaceId, userId: owner.id }, orderBy: { createdAt: "asc" }, select: { id: true } });
    return existing
      ? tx.socialProfile.update({ where: { id: existing.id }, data })
      : tx.socialProfile.create({ data: { ...data, workspaceId: user.workspaceId, userId: owner.id } });
  });
  return profileDTO(row, home);
}

// ── Brands ──────────────────────────────────────────────────────────────────

/** Clients with a design system that the caller may see: the brands they can offer. */
async function visibleBrands(user: EffectiveUser): Promise<SocialBrandOption[]> {
  let scope: Prisma.WorkspaceClientWhereInput = {};
  if (!canSeeAllClients(user)) {
    const [assigned, placed] = await Promise.all([
      prisma.clientAssignment.findMany({ where: { workspaceId: user.workspaceId, userId: user.id }, select: { clientId: true } }),
      placementClientIds(user),
    ]);
    scope = { id: { in: [...assigned.map((a) => a.clientId), ...placed] } };
  }
  const rows = await prisma.workspaceClient.findMany({
    where: { ...scope, workspaceId: user.workspaceId, designSystem: { isNot: null } },
    select: { slug: true, name: true },
    orderBy: { name: "asc" },
  });
  return rows;
}

/** What the caller can pick for this planner: their own visible brands, plus the ones already chosen for it. */
async function brandOptions(user: EffectiveUser, profile: SocialProfileDTO): Promise<SocialBrandOption[]> {
  const seen = await visibleBrands(user);
  const missing = profile.brands.filter((s) => !seen.some((b) => b.slug === s));
  if (missing.length === 0) return seen;
  const chosen = await prisma.workspaceClient.findMany({
    where: { workspaceId: user.workspaceId, slug: { in: missing } },
    select: { slug: true, name: true },
  });
  return [...seen, ...chosen].sort((a, b) => a.name.localeCompare(b.name));
}

/** One brand, ready to draw with. Loaded on its own because its logos can be large data URLs. */
export async function loadBrand(user: EffectiveUser, slug: string, forId?: string | null): Promise<SocialBrand> {
  const owner = await plannerOwner(user, forId);
  if (slug === "house") return houseBrand(user.workspaceId);
  const { profile } = await loadProfile(user, owner);
  if (!(await brandOptions(user, profile)).some((b) => b.slug === slug)) throw new NotFoundError("Brand not found");
  const row = await prisma.workspaceClient.findFirst({
    where: { workspaceId: user.workspaceId, slug },
    select: { name: true, logoUrl: true, designSystem: { select: { tokens: true } } },
  });
  if (!row?.designSystem?.tokens) throw new NotFoundError("Brand not found");
  const tokens = row.designSystem.tokens as unknown as DesignTokens;
  const brand = buildBrand(tokens, row.name, slug, row.logoUrl);
  // The full lockups, not the app icon or the mark: a signature has to say the name.
  const lockups = brand.logo.assets.filter((a) => !/icon|mark\b|logomark|-mark-/i.test(a.label)).map((a) => a.dataUrl);
  return {
    slug,
    name: tokens.clientName || row.name,
    tones: tonesFrom(brand.colors),
    family: tokens.typography?.displayFont?.trim() || null,
    weight: brand.fontWeights.display,
    logos: [...new Set([...lockups, ...(brand.logo.dataUrl ? [brand.logo.dataUrl] : [])])].slice(0, 8),
  };
}

async function houseBrand(workspaceId: string): Promise<SocialBrand> {
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { slug: true, name: true, branding: true } });
  const identity = workspaceIdentity({ slug: ws.slug, name: ws.name, branding: parseWorkspaceBranding(ws.branding) });
  if (identity.isGitwork) {
    return { slug: "house", name: "Gitwork", tones: GITWORK_TONES, family: null, weight: 700, logos: ["/social/gitwork-light.png", "/social/gitwork-dark.png"] };
  }
  const accent = identity.accentHex ?? "#1D4ED8";
  const logos = [identity.logoLightUrl, identity.logoDarkUrl]
    .filter((u): u is string => !!u)
    .map((u) => (/^https?:/i.test(u) ? `/api/studio/image-proxy?url=${encodeURIComponent(u)}` : u));
  return { slug: "house", name: identity.companyName, tones: tonesFrom({ primary: accent, accent, palette: [] }), family: null, weight: 700, logos };
}

// ── Posts ───────────────────────────────────────────────────────────────────

/** Rows are checked on the way in, but a picture kind can be retired later: never crash on one. */
function readSlides(v: Prisma.JsonValue): SocialArt[] {
  const list = Array.isArray(v) ? (v as unknown as SocialArt[]) : [];
  const ok = list
    .filter((a) => a && typeof a === "object" && !Array.isArray(a))
    .map((a) => ({ ...a, kind: isSceneKind(a.kind) ? a.kind : ("say" as const), items: Array.isArray(a.items) ? a.items.map(String) : [], head: String(a.head ?? "") }));
  return ok.length ? ok : [{ kind: "say", brand: "house", tone: 0, head: "", items: [] }];
}

function postDTO(r: Prisma.SocialPostGetPayload<object>): SocialPostDTO {
  return {
    id: r.id,
    date: r.date,
    about: r.about,
    strength: r.strength,
    text: r.text,
    comment: r.comment,
    check: r.check,
    carousel: r.carousel,
    slides: readSlides(r.slides),
    postedAt: r.postedAt ? r.postedAt.toISOString() : null,
  };
}

export async function loadPlanner(user: EffectiveUser, forId?: string | null): Promise<SocialPlannerDTO> {
  const owner = await plannerOwner(user, forId);
  const mine = { workspaceId: user.workspaceId, userId: owner.id };
  const { profile, home, started } = await loadProfile(user, owner);
  const [todo, posted, photos, brands, staff, members, counts] = await Promise.all([
    prisma.socialPost.findMany({ where: { ...mine, postedAt: null }, orderBy: { createdAt: "asc" }, take: MAX_POSTS }),
    prisma.socialPost.findMany({ where: { ...mine, postedAt: { not: null } }, orderBy: { postedAt: "desc" }, take: POSTED_SHOWN }),
    prisma.socialPhoto.findMany({ where: mine, orderBy: { createdAt: "desc" }, select: { id: true, name: true } }),
    brandOptions(user, profile),
    started
      ? null
      : prisma.candidate.findFirst({
          where: { workspaceId: user.workspaceId, member: { userId: owner.id, workspaceId: user.workspaceId } },
          orderBy: { createdAt: "asc" },
          select: { jobTitle: true, workspace: { select: { name: true } } },
        }),
    canOpenOthers(user)
      ? prisma.workspaceMember.findMany({
          where: { workspaceId: user.workspaceId, ...ACTIVE_MEMBER },
          select: { role: true, user: { select: { id: true, name: true, email: true } } },
        })
      : null,
    canOpenOthers(user) ? prisma.socialPost.groupBy({ by: ["userId"], where: { workspaceId: user.workspaceId, postedAt: null }, _count: { _all: true } }) : [],
  ]);
  const waiting = new Map(counts.map((c) => [c.userId, c._count._all]));
  const people = members
    ? members.filter((m) => !isExternalRole(m.role)).map((m) => ({ id: m.user.id, name: m.user.name?.trim() || m.user.email, waiting: waiting.get(m.user.id) ?? 0 }))
    : [{ id: owner.id, name: owner.name, waiting: todo.length }];
  const job = staff?.jobTitle?.trim();
  return {
    owner,
    draftsKey: `foundry.social.${user.workspaceId}.${owner.id}`,
    people: people.sort((a, b) => a.name.localeCompare(b.name)),
    mine: owner.id === user.id,
    started,
    suggestedRole: job ? `${job} at ${home ? "Gitwork" : staff?.workspace.name}`.slice(0, 160) : "",
    hasFacts: profile.facts.trim().length > 0,
    profile,
    packs: packsFor(home),
    brands,
    photos,
    posts: [...todo, ...posted].map(postDTO),
  };
}

/** The caller's own unposted posts for `today` or a day just missed, oldest first (§451). */
export async function dueSocialPosts(user: EffectiveUser, today: string): Promise<SocialDueInput[]> {
  const rows = await prisma.socialPost.findMany({
    where: { workspaceId: user.workspaceId, userId: user.id, postedAt: null, date: { gte: addDays(today, -SOCIAL_LATE_DAYS), lte: today } },
    orderBy: { date: "asc" },
    take: 10,
    select: { id: true, date: true, text: true, check: true },
  });
  return rows.flatMap((r) => (r.date ? [{ id: r.id, date: r.date, title: r.text.split("\n")[0].slice(0, 100), check: r.check }] : []));
}

/** Every brand and photo a post names must be one this planner can use; anything else falls back. */
async function safeSlides(user: EffectiveUser, owner: PlannerOwner, slides: SocialArt[]): Promise<Prisma.InputJsonValue> {
  const { profile } = await loadProfile(user, owner);
  const [brands, photos] = await Promise.all([
    brandOptions(user, profile),
    prisma.socialPhoto.findMany({ where: { workspaceId: user.workspaceId, userId: owner.id }, select: { id: true } }),
  ]);
  const okBrand = new Set(["house", ...brands.map((b) => b.slug)]);
  const okPhoto = new Set(photos.map((p) => p.id));
  return slides.map((a) => ({
    kind: a.kind,
    brand: okBrand.has(a.brand) ? a.brand : "house",
    tone: a.tone,
    head: a.head,
    items: a.items,
    ...(a.photo && okPhoto.has(a.photo) ? { photo: a.photo } : {}),
  })) as Prisma.InputJsonValue;
}

export async function createPost(user: EffectiveUser, forId: string | null | undefined, input: SocialPostFields): Promise<SocialPostDTO> {
  const owner = await plannerOwner(user, forId);
  const row = await prisma.socialPost.create({
    data: { ...input, slides: await safeSlides(user, owner, input.slides), workspaceId: user.workspaceId, userId: owner.id },
  });
  return postDTO(row);
}

/** A post the caller may change, and whose planner it is in. */
async function ownPost(user: EffectiveUser, id: string): Promise<PlannerOwner> {
  const row = await prisma.socialPost.findFirst({ where: { id, workspaceId: user.workspaceId }, select: { userId: true } });
  if (!row) throw new NotFoundError("Post not found");
  return plannerOwner(user, row.userId);
}

export async function updatePost(user: EffectiveUser, id: string, patch: Partial<SocialPostFields> & { posted?: boolean }): Promise<SocialPostDTO> {
  const owner = await ownPost(user, id);
  const { posted, slides, ...rest } = patch;
  const row = await prisma.socialPost.update({
    where: { id, workspaceId: user.workspaceId },
    data: {
      ...rest,
      ...(slides ? { slides: await safeSlides(user, owner, slides) } : {}),
      ...(posted === undefined ? {} : { postedAt: posted ? new Date() : null }),
    },
  });
  return postDTO(row);
}

export async function deletePost(user: EffectiveUser, id: string): Promise<void> {
  const owner = await ownPost(user, id);
  await prisma.socialPost.deleteMany({ where: { id, workspaceId: user.workspaceId, userId: owner.id } });
}

// ── Photos ──────────────────────────────────────────────────────────────────

export async function addPhoto(user: EffectiveUser, forId: string | null | undefined, name: string, bytes: Buffer): Promise<{ id: string; name: string }> {
  const owner = await plannerOwner(user, forId);
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw bad("That photo is too big. Try one under 2MB.");
  const mime = sniffImage(bytes);
  if (mime !== "image/jpeg" && mime !== "image/png" && mime !== "image/webp") throw bad("Use a JPEG, PNG or WebP photo.");
  const mine = { workspaceId: user.workspaceId, userId: owner.id };
  if ((await prisma.socialPhoto.count({ where: mine })) >= MAX_PHOTOS) throw bad(`You can keep ${MAX_PHOTOS} photos. Remove one first.`);
  return prisma.socialPhoto.create({
    data: { ...mine, name: name.trim().slice(0, 120), mime, data: new Uint8Array(bytes) },
    select: { id: true, name: true },
  });
}

async function ownPhoto(user: EffectiveUser, id: string) {
  const row = await prisma.socialPhoto.findFirst({ where: { id, workspaceId: user.workspaceId }, select: { userId: true } });
  if (!row) throw new NotFoundError("Photo not found");
  await plannerOwner(user, row.userId);
}

export async function readPhoto(user: EffectiveUser, id: string): Promise<{ mime: string; data: Uint8Array }> {
  await ownPhoto(user, id);
  const row = await prisma.socialPhoto.findFirst({ where: { id, workspaceId: user.workspaceId }, select: { mime: true, data: true } });
  if (!row) throw new NotFoundError("Photo not found");
  return row;
}

export async function deletePhoto(user: EffectiveUser, id: string): Promise<void> {
  await ownPhoto(user, id);
  await prisma.socialPhoto.deleteMany({ where: { id, workspaceId: user.workspaceId } });
}
