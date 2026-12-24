/**
 * Public profiles (CLAUDE.md §139). A person's shareable page at /u/<handle>.
 *
 * ⚠️ Privacy rules, each enforced here rather than in the page:
 *  - Off until the PERSON switches it on (`saveMyPublicProfile`, their own record only). Someone
 *    managing Staff can switch it OFF (`unpublishProfile`), never on.
 *  - The public read selects an allow-list of fields. Rates, clients, email, HR and personal
 *    details are never selected, so they can't leak through a new field.
 *  - An archived record, or a login whose membership is archived, has no public page.
 */
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  PROFILE_LIMITS,
  profileCompleteness,
  readAchievements,
  readLinks,
  readExtras,
  type ProfileExtras,
  safeProfileUrl,
  slugProblem,
  suggestSlug,
  type ProfileAchievement,
  type ProfileLink,
  type ProfileCompleteness,
} from "@/lib/public-profile";
import { cleanSkills, splitSkills } from "@/lib/profile-skills";
import { AVATAR_INITIALS } from "@/lib/avatar";
import { readCard, type ProfileCard } from "@/lib/profile-card";
import { isDeveloperRecord } from "@/server/codeclear-archived";
import { getOwnStaffRecordId, StaffInputError } from "@/server/staff";
import { canEditPublicPage } from "@/lib/hr";
import type { EffectiveUser } from "@/server/auth/effective-user";

export interface PublicProfile {
  slug: string;
  name: string;
  pronouns: string | null;
  headline: string | null;
  /** Their job title, for the doc card; null when none is set. */
  position: string | null;
  location: string | null;
  bio: string | null;
  summary: string | null;
  avatarUrl: string | null;
  company: string;
  yearsExperience: number | null;
  skills: string[];
  achievements: ProfileAchievement[];
  /** LinkedIn, portfolio and GitHub first, then the person's own links. */
  links: ProfileLink[];
  /** The business card they designed; null draws the plain header. */
  card: ProfileCard | null;
  /** Their booking page, for "Book a call". */
  bookingUrl: string | null;
  extras: ProfileExtras;
}

export interface MyPublicProfile {
  enabled: boolean;
  slug: string;
  suggestedSlug: string;
  pronouns: string;
  headline: string;
  bio: string;
  summary: string;
  location: string;
  linkedinUrl: string;
  portfolioUrl: string;
  achievements: ProfileAchievement[];
  links: ProfileLink[];
  /** Anyone's, whatever their job. A developer's are their stack, main one first. */
  skills: string[];
  yearsExperience: number | null;
  card: ProfileCard | null;
  bookingUrl: string;
  extras: ProfileExtras;
  /** The page exactly as a visitor gets it, so the profile inside Foundry draws the same thing. */
  page: PublicProfile;
  /** What the card editor's preview draws: the same name, company and photo the page shows. */
  preview: { name: string; company: string; avatarUrl: string | null };
  completeness: ProfileCompleteness;
}

const SELECT = {
  id: true,
  name: true,
  preferredName: true,
  pronouns: true,
  jobTitle: true,
  location: true,
  bio: true,
  avatarUrl: true,
  linkedinUrl: true,
  portfolioUrl: true,
  githubHandle: true,
  isDeveloper: true,
  primaryStack: true,
  techStacks: true,
  yearsExperience: true,
  archivedAt: true,
  profilePublic: true,
  profileSlug: true,
  profileHeadline: true,
  profileSummary: true,
  profileAchievements: true,
  profileLinks: true,
  profileCard: true,
  profileBookingUrl: true,
  profileExtras: true,
  workspace: { select: { name: true } },
  member: { select: { archivedAt: true, userId: true, user: { select: { name: true, avatarUrl: true, avatarPosition: true } } } },
} as const satisfies Prisma.CandidateSelect;

type Row = Prisma.CandidateGetPayload<{ select: typeof SELECT }>;

/** A developer's main stack first, then the rest, without repeats. */
const skillsOf = (r: Row): string[] => cleanSkills([r.primaryStack, ...r.techStacks]);

/** The name their profile inside Foundry shows (server/hr/profile.ts), so the two agree. */
const nameOf = (r: Row): string => (r.preferredName?.trim() || r.member?.user?.name?.trim() || r.name).trim();

function linksOf(r: Row): ProfileLink[] {
  const out: ProfileLink[] = [];
  const li = safeProfileUrl(r.linkedinUrl);
  if (li) out.push({ label: "LinkedIn", url: li });
  const site = safeProfileUrl(r.portfolioUrl);
  if (site) out.push({ label: "Portfolio", url: site });
  if (r.githubHandle?.trim()) out.push({ label: "GitHub", url: `https://github.com/${encodeURIComponent(r.githubHandle.trim())}` });
  return [...out, ...readLinks(r.profileLinks)];
}

/** The photo on their login, if they have one. "Use my initials" is a choice, not a picture. */
function loginPhoto(r: Row): string | null {
  const url = r.member?.user?.avatarUrl?.trim();
  return url && url !== AVATAR_INITIALS ? url : null;
}

/** A web address on the Staff record. A path on Foundry (an old copy of a login's photo) isn't one. */
function recordPhoto(r: Row): string | null {
  if (r.member?.user?.avatarUrl === AVATAR_INITIALS) return null;
  return /^https?:\/\//i.test(r.avatarUrl?.trim() ?? "") ? safeProfileUrl(r.avatarUrl) : null;
}

function avatarOf(r: Row, slug: string): string | null {
  // A login's photo is served by the profile's own route, public only while the page is.
  // `?v=` changes whenever the photo or its crop does: browsers keep the image for 5 minutes, so
  // a fixed address showed the old photo after someone changed theirs.
  if (r.member?.userId && loginPhoto(r)) {
    const v = createHash("sha1").update(`${r.member.user.avatarUrl}|${r.member.user.avatarPosition ?? ""}`).digest("hex").slice(0, 10);
    return `/api/u/${encodeURIComponent(slug)}/avatar?v=${v}`;
  }
  return recordPhoto(r);
}

function isLive(r: Row): boolean {
  return r.profilePublic && !r.archivedAt && (!r.member || !r.member.archivedAt);
}

/** The public page's data, or null for no such page (off, unknown, archived). */
export async function loadPublicProfile(slug: string): Promise<PublicProfile | null> {
  if (slugProblem(slug)) return null;
  const r = await prisma.candidate.findFirst({ where: { profileSlug: slug, profilePublic: true }, select: SELECT });
  return r && isLive(r) ? pageOf(r, slug) : null;
}

/** What the page shows. The one place it's worked out: the page itself and the profile inside
 *  Foundry both draw this, so what someone sees of theirs is what a visitor sees. */
function pageOf(r: Row, slug: string): PublicProfile {
  return {
    slug,
    name: nameOf(r),
    pronouns: r.pronouns?.trim() || null,
    headline: r.profileHeadline?.trim() || r.jobTitle?.trim() || null,
    position: r.jobTitle?.trim() || null,
    location: r.location?.trim() || null,
    bio: r.bio?.trim() || null,
    summary: r.profileSummary?.trim() || null,
    avatarUrl: avatarOf(r, slug),
    company: r.workspace.name,
    yearsExperience: r.yearsExperience,
    skills: skillsOf(r),
    achievements: readAchievements(r.profileAchievements),
    links: linksOf(r),
    card: r.profileCard ? readCard(r.profileCard) : null,
    bookingUrl: safeProfileUrl(r.profileBookingUrl),
    extras: readExtras(r.profileExtras),
  };
}

/** The login whose photo the public avatar route may serve, or null. */
export async function publicAvatarUserId(slug: string): Promise<string | null> {
  if (slugProblem(slug)) return null;
  const r = await prisma.candidate.findFirst({ where: { profileSlug: slug, profilePublic: true }, select: SELECT });
  return r && isLive(r) ? (r.member?.userId ?? null) : null;
}

function toMine(r: Row): MyPublicProfile {
  const achievements = readAchievements(r.profileAchievements);
  const links = readLinks(r.profileLinks);
  const suggestedSlug = suggestSlug(nameOf(r));
  const photo = loginPhoto(r) ?? recordPhoto(r);
  return {
    enabled: r.profilePublic,
    slug: r.profileSlug ?? "",
    suggestedSlug,
    pronouns: r.pronouns ?? "",
    headline: r.profileHeadline ?? "",
    bio: r.bio ?? "",
    summary: r.profileSummary ?? "",
    location: r.location ?? "",
    linkedinUrl: r.linkedinUrl ?? "",
    portfolioUrl: r.portfolioUrl ?? "",
    achievements,
    links,
    skills: skillsOf(r),
    yearsExperience: r.yearsExperience,
    card: r.profileCard ? readCard(r.profileCard) : null,
    bookingUrl: r.profileBookingUrl ?? "",
    extras: readExtras(r.profileExtras),
    page: pageOf(r, r.profileSlug || suggestedSlug),
    preview: {
      name: nameOf(r),
      company: r.workspace.name,
      avatarUrl: photo,
    },
    completeness: profileCompleteness({
      avatar: Boolean(photo),
      headline: Boolean(r.profileHeadline?.trim() || r.jobTitle?.trim()),
      bio: Boolean(r.bio?.trim()),
      summary: Boolean(r.profileSummary?.trim()),
      location: Boolean(r.location?.trim()),
      achievements: achievements.length > 0,
      links: linksOf(r).length > 0,
      skills: skillsOf(r).length > 0,
    }),
  };
}

async function ownRecord(workspaceId: string, membershipId: string): Promise<Row> {
  const id = await getOwnStaffRecordId(workspaceId, membershipId);
  const r = id ? await prisma.candidate.findFirst({ where: { id, workspaceId }, select: SELECT }) : null;
  if (!r) throw Object.assign(new Error("You don't have a Staff profile yet"), { status: 404 });
  return r;
}

export async function getMyPublicProfile(workspaceId: string, membershipId: string): Promise<MyPublicProfile> {
  return toMine(await ownRecord(workspaceId, membershipId));
}

export interface MyPublicProfileInput {
  enabled?: boolean;
  slug?: string;
  pronouns?: string;
  headline?: string;
  bio?: string;
  summary?: string;
  location?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  achievements?: ProfileAchievement[];
  links?: ProfileLink[];
  skills?: string[];
  yearsExperience?: number | null;
  /** null switches the card off and goes back to the plain header. */
  card?: Partial<Record<keyof ProfileCard, string>> | null;
  bookingUrl?: string;
  extras?: unknown;
}

const text = (v: string | undefined, max: number) => (v === undefined ? undefined : v.trim().slice(0, max) || null);

function urlField(v: string | undefined, what: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (!v.trim()) return null;
  const url = safeProfileUrl(v);
  if (!url) throw new StaffInputError(`${what} must be a web address (https://…).`);
  return url;
}

/** Someone edits their own public profile. Only their own record. */
export async function saveMyPublicProfile(
  workspaceId: string,
  membershipId: string,
  input: MyPublicProfileInput,
): Promise<MyPublicProfile> {
  return applySave(await ownRecord(workspaceId, membershipId), input, { mayPublish: true });
}

/**
 * Someone else's record, for an Admin editing their page from Staff (canEditPublicPage). The
 * person's own record goes through here too when they open themselves on Staff. 404 for anyone
 * the viewer may not edit, so the id says nothing.
 */
async function editableRecord(user: EffectiveUser, recordId: string): Promise<{ row: Row; self: boolean }> {
  const r = await prisma.candidate.findFirst({
    where: { id: recordId, workspaceId: user.workspaceId },
    select: { ...SELECT, memberId: true, member: { select: { ...SELECT.member.select, role: true } } },
  });
  if (!r) throw Object.assign(new Error("Not found"), { status: 404 });
  const self = Boolean(r.memberId) && r.memberId === user.membershipId;
  const ok = canEditPublicPage({ relation: self ? "self" : "other", actorRole: user.role, targetRole: r.member?.role ?? null });
  if (!ok) throw Object.assign(new Error("Not found"), { status: 404 });
  return { row: r, self };
}

export async function getPublicProfileForRecord(user: EffectiveUser, recordId: string): Promise<MyPublicProfile> {
  return toMine((await editableRecord(user, recordId)).row);
}

/** An Admin can edit someone's page and hide it, but switching it on is only ever the person's own call. */
export async function savePublicProfileForRecord(user: EffectiveUser, recordId: string, input: MyPublicProfileInput): Promise<MyPublicProfile> {
  const { row, self } = await editableRecord(user, recordId);
  return applySave(row, input, { mayPublish: self });
}

async function applySave(r: Row, input: MyPublicProfileInput, opts: { mayPublish: boolean }): Promise<MyPublicProfile> {
  if (input.enabled === true && !opts.mayPublish && !r.profilePublic) {
    throw Object.assign(new Error("Only they can publish their page. You can edit it, and they switch it on."), { status: 403 });
  }
  const data: Prisma.CandidateUpdateInput = {};

  if (input.slug !== undefined) {
    const slug = input.slug.trim().toLowerCase();
    const problem = slugProblem(slug);
    if (problem) throw new StaffInputError(`Handle: ${problem}`);
    const taken = await prisma.candidate.findFirst({ where: { profileSlug: slug, NOT: { id: r.id } }, select: { id: true } });
    if (taken) throw Object.assign(new Error("That handle is taken. Try another."), { status: 409 });
    data.profileSlug = slug;
  }
  const pronouns = text(input.pronouns, PROFILE_LIMITS.pronouns);
  if (pronouns !== undefined) data.pronouns = pronouns;
  const headline = text(input.headline, PROFILE_LIMITS.headline);
  if (headline !== undefined) data.profileHeadline = headline;
  const bio = text(input.bio, PROFILE_LIMITS.bio);
  if (bio !== undefined) data.bio = bio;
  const summary = text(input.summary, PROFILE_LIMITS.summary);
  if (summary !== undefined) data.profileSummary = summary;
  const location = text(input.location, 120);
  if (location !== undefined) data.location = location;
  const li = urlField(input.linkedinUrl, "LinkedIn");
  if (li !== undefined) data.linkedinUrl = li;
  const site = urlField(input.portfolioUrl, "Portfolio");
  if (site !== undefined) data.portfolioUrl = site;
  if (input.achievements !== undefined) {
    data.profileAchievements = readAchievements(input.achievements) as unknown as Prisma.InputJsonValue;
  }
  if (input.links !== undefined) {
    for (const l of input.links) {
      if (l.url.trim() && !safeProfileUrl(l.url)) throw new StaffInputError(`"${l.label || l.url}" isn't a web address (https://…).`);
    }
    data.profileLinks = readLinks(input.links) as unknown as Prisma.InputJsonValue;
  }
  if (input.skills !== undefined) {
    const s = splitSkills(input.skills, { primaryStack: r.primaryStack, isDeveloper: isDeveloperRecord(r) });
    data.primaryStack = s.primaryStack;
    data.techStacks = s.techStacks;
  }
  if (input.yearsExperience !== undefined) data.yearsExperience = input.yearsExperience;
  const booking = urlField(input.bookingUrl, "Booking link");
  if (booking !== undefined) data.profileBookingUrl = booking;
  if (input.extras !== undefined) {
    const raw = input.extras as { featured?: { url?: unknown; title?: unknown }[] } | null;
    for (const f of raw?.featured ?? []) {
      if (typeof f?.url === "string" && f.url.trim() && !safeProfileUrl(f.url)) {
        throw new StaffInputError(`"${typeof f.title === "string" && f.title ? f.title : f.url}" isn't a web address (https://…).`);
      }
    }
    data.profileExtras = readExtras(input.extras) as unknown as Prisma.InputJsonValue;
  }
  if (input.card !== undefined) {
    data.profileCard = input.card === null ? Prisma.DbNull : (readCard(input.card) as unknown as Prisma.InputJsonValue);
  }
  if (input.enabled !== undefined) {
    const slug = (data.profileSlug as string | undefined) ?? r.profileSlug;
    if (input.enabled && !slug) throw new StaffInputError("Choose a handle first: it's the address of your page.");
    data.profilePublic = input.enabled;
  }
  const saved = await prisma.candidate.update({ where: { id: r.id }, data, select: SELECT });
  return toMine(saved);
}

/** Someone managing Staff takes a page down. Switching it back on is only ever the person's own call. */
export async function unpublishProfile(workspaceId: string, recordId: string): Promise<void> {
  const r = await prisma.candidate.findFirst({ where: { id: recordId, workspaceId }, select: { id: true } });
  if (!r) throw Object.assign(new Error("Not found"), { status: 404 });
  await prisma.candidate.update({ where: { id: r.id }, data: { profilePublic: false } });
}
