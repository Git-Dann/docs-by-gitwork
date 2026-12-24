/**
 * HR over MCP, the rest of the Staff record (§406): adding, archiving, merging and deleting
 * records, a person's activity and HR access log, documents beyond asking for one, suppliers,
 * document settings, public profile pages, and your own developer details. The directory and
 * employment edits, the roster and HR's reminders are in people-tools.ts.
 *
 * Every tool runs as the person calling it through the functions the Staff pages use, with the
 * route checks they add (Edit staff records or HR to add someone; HR for suppliers; Edit staff
 * records to hide a public page) and the same audit entries for archive, merge and delete.
 *
 * ⚠️ The personal tier (date of birth, address, NI and ID numbers, emergency contacts) is not
 * here either, and nor are document files: titles, dates and status only. A test fails if any
 * tool reads `getSensitive` or opens a document's bytes. Guests are refused every tool.
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import {
  ForbiddenError,
  assertCan,
  canEditStaffDirectory,
  canManageCode,
  canManageHr,
  canViewStaff,
} from "@/server/auth/effective-user";
import { recordAuditEntry } from "@/server/audit-log";
import {
  createOwnStaffRecord,
  createStaffRecord,
  getOwnDeveloperDetails,
  getOwnStaffRecordId,
  updateOwnDeveloperDetails,
} from "@/server/staff";
import { deleteRecord, listAccessLog, mergeRecords, setRecordArchived } from "@/server/hr/profile";
import {
  addDocumentLink,
  deleteDocument,
  getDocumentSettings,
  retryDriveCopy,
  updateDocument,
  updateDocumentSettings,
} from "@/server/hr/documents";
import { getStaffActivity } from "@/server/hr/activity";
import { createSupplier, listSuppliers, updateSupplier } from "@/server/hr/suppliers";
import { getPublicProfileForRecord, savePublicProfileForRecord, unpublishProfile } from "@/server/public-profile";
import { publicProfileSchema } from "@/app/api/staff/me/public-profile/schema";
import { EMPLOYMENT_TYPES } from "@/lib/staff";
import { DOCUMENT_VISIBILITIES, STAFF_DOCUMENT_LABEL, STAFF_DOCUMENT_TYPES } from "@/lib/hr-documents";
import { HR_ACCESS_LABEL } from "@/lib/hr";
import type { MyPublicProfile } from "@/server/public-profile";
import type { StaffDocumentRecord } from "@/lib/hr-documents";
import type { ToolDef } from "@/server/mcp/tool-kit";
import { assertInternal, isMe, isoDay, pickOne, resolveStaffRecordId, type PeopleToolDeps } from "@/server/mcp/people-shared";

const RECORD = { type: "string", description: "Whose record: a name, an email, a record id, or \"me\"." };
const nullableText = (max: number) => z.string().max(max).nullable().optional();

function documentOut(d: StaffDocumentRecord) {
  return {
    id: d.id,
    type: d.type,
    label: STAFF_DOCUMENT_LABEL[d.type],
    title: d.title,
    status: d.status,
    visibility: d.visibility,
    ...(d.expiresOn ? { expiresOn: d.expiresOn } : {}),
    ...(d.note ? { note: d.note } : {}),
  };
}

function profileOut(p: MyPublicProfile) {
  return {
    published: p.enabled,
    handle: p.slug || p.suggestedSlug,
    headline: p.headline,
    bio: p.bio,
    summary: p.summary,
    location: p.location,
    pronouns: p.pronouns,
    skills: p.skills,
    yearsExperience: p.yearsExperience,
    linkedinUrl: p.linkedinUrl,
    portfolioUrl: p.portfolioUrl,
    bookingUrl: p.bookingUrl,
    achievements: p.achievements,
    links: p.links,
    highlights: p.extras.highlights,
    featured: p.extras.featured,
    testimonials: p.extras.testimonials,
    clients: p.extras.clients,
    complete: `${p.completeness.percent}%`,
    ...(p.completeness.missing.length ? { missing: p.completeness.missing } : {}),
  };
}

/** A login's membership id (for linking a new Staff record to someone who signs in). */
async function resolveMembershipId(workspaceId: string, input: string): Promise<string> {
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    select: { id: true, user: { select: { name: true, email: true } } },
  });
  return pickOne(input, members, (m) => ({ id: m.id, name: m.user.name ?? m.user.email, email: m.user.email }), "team member").id;
}

async function supplierId(workspaceId: string, input: string): Promise<string> {
  const all = await listSuppliers(workspaceId, true);
  return pickOne(input, all, (s) => ({ id: s.id, name: s.name }), "supplier").id;
}

// ── Schemas ────────────────────────────────────────────────────────────────

const recordSchema = z.object({ person: z.string().min(1).max(200) }).strict();
const idOnly = z.object({ id: z.string().min(1).max(64) }).strict();
const empty = z.object({}).strict();

const createSchema = z
  .object({
    name: z.string().max(200).optional(),
    email: z.string().email().max(200).nullable().optional(),
    login: z.string().max(200).optional(),
    forMe: z.boolean().optional(),
    preferredName: nullableText(200),
    pronouns: nullableText(100),
    jobTitle: nullableText(200),
    department: nullableText(200),
    employmentType: z.enum(EMPLOYMENT_TYPES).nullable().optional(),
    startDate: isoDay.nullable().optional(),
    manager: z.string().max(200).optional(),
    isDeveloper: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.forMe || v.login || v.name?.trim(), { message: "Give a name, a login to link, or forMe: true." });

const archiveSchema = z.object({ person: z.string().min(1).max(200), archived: z.boolean().optional() }).strict();
const mergeSchema = z.object({ person: z.string().min(1).max(200), other: z.string().min(1).max(200) }).strict();
const accessLogSchema = z.object({ person: z.string().min(1).max(200), limit: z.number().int().min(1).max(200).optional() }).strict();

const addLinkSchema = z
  .object({
    person: z.string().min(1).max(200),
    type: z.enum(STAFF_DOCUMENT_TYPES),
    link: z.string().url().max(2048),
    title: z.string().max(400).optional(),
    expiresOn: isoDay.nullable().optional(),
    visibility: z.enum(DOCUMENT_VISIBILITIES).optional(),
  })
  .strict();

const updateDocSchema = z
  .object({
    id: z.string().min(1).max(64),
    review: z.enum(["accept", "reject"]).optional(),
    note: z.string().max(300).optional(),
    title: z.string().max(400).optional(),
    expiresOn: isoDay.nullable().optional(),
    visibility: z.enum(DOCUMENT_VISIBILITIES).optional(),
  })
  .strict();

const docSettingsSchema = z
  .object({ selfUploadTypes: z.array(z.enum(STAFF_DOCUMENT_TYPES)).max(20).optional(), driveEnabled: z.boolean().optional() })
  .strict();

const supplierFields = {
  companyNumber: nullableText(4000),
  vatNumber: nullableText(4000),
  country: nullableText(4000),
  contactName: nullableText(4000),
  contactEmail: nullableText(4000),
  agreementRenewsOn: isoDay.nullable().optional(),
  notes: nullableText(4000),
};
const listSuppliersSchema = z.object({ archived: z.boolean().optional() }).strict();
const createSupplierSchema = z.object({ name: z.string().min(1).max(400), ...supplierFields }).strict();
const updateSupplierSchema = z
  .object({ supplier: z.string().min(1).max(400), name: z.string().min(1).max(400).optional(), archived: z.boolean().optional(), ...supplierFields })
  .strict();

/** The person, then the page fields, checked by the same schema the Staff page sends. */
const profileUpdateSchema = z.object({ person: z.string().min(1).max(200) }).passthrough();

const developerSchema = z
  .object({
    githubHandle: nullableText(100),
    primaryStack: nullableText(100),
    techStacks: z.array(z.string().max(60)).max(30).optional(),
    location: nullableText(200),
    timezone: nullableText(100),
    linkedinUrl: nullableText(500),
    portfolioUrl: nullableText(500),
    removeGithubHandle: z.boolean().optional(),
    notDeveloper: z.boolean().optional(),
  })
  .strict();

const TEXT_OR_NULL = { type: ["string", "null"] };

export function buildHrTools({ textResult }: PeopleToolDeps): ToolDef[] {
  return [
    // ── Records: add, archive, merge, delete ──
    {
      name: "create_staff_record",
      description:
        "Add someone to Staff: a name (and email) for a person who doesn't sign in, or login to give a team member their " +
        "record, or forMe: true for your own. Optionally their preferred name, pronouns, job title, department, employment " +
        "type, start date, manager and whether they're a developer. HR or whoever edits staff records (anyone for their own).",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          email: TEXT_OR_NULL,
          login: { type: "string", description: "A team member's name or email, to link the record to their login." },
          forMe: { type: "boolean", description: "Create your own record." },
          preferredName: TEXT_OR_NULL,
          pronouns: TEXT_OR_NULL,
          jobTitle: TEXT_OR_NULL,
          department: TEXT_OR_NULL,
          employmentType: { type: ["string", "null"], enum: [...EMPLOYMENT_TYPES, null] },
          startDate: { type: ["string", "null"], description: "YYYY-MM-DD" },
          manager: { type: "string", description: "Their manager's name or email." },
          isDeveloper: { type: "boolean" },
        },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const { forMe, login, manager, ...p } = createSchema.parse(args);
        assertInternal(user);
        if (forMe) {
          const existing = await getOwnStaffRecordId(user.workspaceId, user.membershipId);
          if (existing) return textResult({ recordId: existing }, "You already have a Staff record.");
          const r = await createOwnStaffRecord(user.workspaceId, user.membershipId);
          return textResult(r, "Your Staff record is made. Fill it in with update_staff_record (person: \"me\").");
        }
        assertCan(user, canEditStaffDirectory, "add people to Staff");
        if (p.isDeveloper && !canManageCode(user)) throw new ForbiddenError("Marking someone a developer needs Edit staff records.");
        const memberId = login ? await resolveMembershipId(user.workspaceId, login) : undefined;
        const managerRecordId = manager ? await resolveStaffRecordId(user, manager) : undefined;
        const r = await createStaffRecord(user.workspaceId, { ...p, memberId, ...(managerRecordId ? { managerRecordId } : {}) });
        return textResult(r, "Added to Staff.");
      },
    },
    {
      name: "archive_staff_record",
      description:
        "Archive the Staff record of someone who has left (archived: false brings it back). Only for people who don't sign in; " +
        "someone with a login is archived on their login, from their profile. Written to the audit log.",
      inputSchema: {
        type: "object",
        properties: { person: RECORD, archived: { type: "boolean", description: "false to restore. Default true." } },
        required: ["person"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = archiveSchema.parse(args);
        assertInternal(user);
        const archived = p.archived ?? true;
        const recordId = await resolveStaffRecordId(user, p.person);
        await setRecordArchived(user, recordId, archived);
        await recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action: archived ? "staff.record.archived" : "staff.record.restored", target: `staff:${recordId}` });
        return textResult({ recordId, archived }, archived ? "Archived." : "Restored.");
      },
    },
    {
      name: "merge_staff_records",
      description:
        "Merge two Staff records that are the same person. The older one is kept, everything on the other (placements, " +
        "notes, documents, personal details, the HR log, the people it manages) moves onto it, and the other is deleted. " +
        "Refused if both sign in. For whoever edits staff records and is an Admin or HR. Written to the audit log.",
      inputSchema: {
        type: "object",
        properties: { person: RECORD, other: { type: "string", description: "The other record: a name, an email or a record id." } },
        required: ["person", "other"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = mergeSchema.parse(args);
        assertInternal(user);
        const [a, b] = [await resolveStaffRecordId(user, p.person), await resolveStaffRecordId(user, p.other)];
        if (a === b) throw new ForbiddenError("That's the same record twice.");
        const r = await mergeRecords(user, a, b);
        await recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action: "staff.record.merged", target: `staff:${r.keptId}`, metadata: { records: [a, b], kept: r.keptId } });
        return textResult(r, `Merged into ${r.name}.`);
      },
    },
    {
      name: "delete_staff_record",
      description:
        "Delete a Staff record made by mistake. Refused for anyone with history (a login, placements, developer reviews): " +
        "archive them instead. Their personal details go with it; the HR access log stays. Written to the audit log.",
      inputSchema: { type: "object", properties: { person: RECORD }, required: ["person"], additionalProperties: false },
      handler: async (user, args) => {
        const p = recordSchema.parse(args);
        assertInternal(user);
        const recordId = await resolveStaffRecordId(user, p.person);
        const { name } = await deleteRecord(user, recordId);
        await recordAuditEntry({ workspaceId: user.workspaceId, actorId: user.id, action: "staff.record.deleted", target: `staff:${recordId}`, metadata: { name } });
        return textResult({ deleted: recordId, name }, `Deleted ${name}'s record.`);
      },
    },

    // ── What a record shows ──
    {
      name: "get_staff_activity",
      description:
        "What someone has been doing: tasks completed over the last 26 weeks, their client placements (with allocation and " +
        "dates), leave in the next 90 days, this holiday year's allowance (for them, HR and approvers), and developer details. " +
        "Needs Staff, or your own. Read-only.",
      inputSchema: { type: "object", properties: { person: RECORD }, required: ["person"], additionalProperties: false },
      handler: async (user, args) => {
        const p = recordSchema.parse(args);
        assertInternal(user);
        const recordId = await resolveStaffRecordId(user, p.person);
        if (!isMe(p.person)) assertCan(user, canViewStaff, "view Staff");
        const a = await getStaffActivity(user, recordId);
        const byWeek = new Map<string, number>();
        for (const d of a.completedByDay) {
          const dt = new Date(`${d.date}T00:00:00Z`);
          dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
          const k = dt.toISOString().slice(0, 10);
          byWeek.set(k, (byWeek.get(k) ?? 0) + d.value);
        }
        return textResult({
          tasksCompleted: a.completedTotal,
          tasksByWeek: [...byWeek].filter(([, n]) => n > 0).map(([week, done]) => ({ week, done })),
          placements: a.placements.map((x) => ({ client: x.clientName, project: x.projectName, from: x.startDate, to: x.endDate, allocation: `${x.allocationPercent}%`, ...(x.notes ? { notes: x.notes } : {}) })),
          upcomingLeave: a.upcomingLeave,
          allowance: a.allowance ? { allocated: a.allowance.allocated, used: a.allowance.used, pending: a.allowance.pending, left: a.allowance.remaining, year: `${a.allowance.periodStart} to ${a.allowance.periodEnd}` } : null,
          developer: a.developer,
        });
      },
    },
    {
      name: "get_staff_access_log",
      description:
        "Someone's HR access log: who looked at their personal details, and every change to their employment details, " +
        "personal details or documents, with when. It names which fields changed, never the values. HR only. Read-only.",
      inputSchema: {
        type: "object",
        properties: { person: RECORD, limit: { type: "integer", description: "Most to return (default 50, at most 200)." } },
        required: ["person"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = accessLogSchema.parse(args);
        assertInternal(user);
        const recordId = await resolveStaffRecordId(user, p.person);
        const rows = await listAccessLog(user, recordId, p.limit ?? 50);
        return textResult(
          { entries: rows.map((r) => ({ at: r.at, by: r.actorName, action: HR_ACCESS_LABEL[r.action] ?? r.action, ...(r.detail ? { detail: r.detail } : {}) })) },
          `${rows.length} entr${rows.length === 1 ? "y" : "ies"}.`,
        );
      },
    },

    // ── Documents ──
    {
      name: "add_staff_document_link",
      description:
        "Put a document on someone's record as a Google Drive or Docs link (a contract, NDA, right to work and so on), " +
        "with a title, an expiry date and who can see it (PERSON_HR: them and HR; HR_ONLY; MANAGER: also their manager). " +
        "It's on file straight away, and answers any open request for that type. HR only. Files are uploaded on the Staff page.",
      inputSchema: {
        type: "object",
        properties: {
          person: RECORD,
          type: { type: "string", enum: [...STAFF_DOCUMENT_TYPES] },
          link: { type: "string", description: "https://drive.google.com/… or https://docs.google.com/…" },
          title: { type: "string" },
          expiresOn: { type: ["string", "null"], description: "YYYY-MM-DD" },
          visibility: { type: "string", enum: [...DOCUMENT_VISIBILITIES] },
        },
        required: ["person", "type", "link"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const { person, ...meta } = addLinkSchema.parse(args);
        assertInternal(user);
        const recordId = await resolveStaffRecordId(user, person);
        const d = await addDocumentLink(user, recordId, meta);
        return textResult(documentOut(d), `${STAFF_DOCUMENT_LABEL[d.type]} on file.`);
      },
    },
    {
      name: "update_staff_document",
      description:
        "Accept or send back someone's upload that's waiting to be checked (review, with a note when sending back), or " +
        "change a document's title, expiry date or who can see it. HR only. Find the id with list_staff_documents.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          review: { type: "string", enum: ["accept", "reject"] },
          note: { type: "string", description: "Why it's sent back. Shown to them." },
          title: { type: "string" },
          expiresOn: { type: ["string", "null"], description: "YYYY-MM-DD" },
          visibility: { type: "string", enum: [...DOCUMENT_VISIBILITIES] },
        },
        required: ["id"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const { id, ...input } = updateDocSchema.parse(args);
        assertInternal(user);
        const d = await updateDocument(user, id, input);
        return textResult(documentOut(d), input.review ? (input.review === "accept" ? "Accepted: on file." : "Sent back.") : "Document updated.");
      },
    },
    {
      name: "delete_staff_document",
      description: "Delete a document from someone's record, with its earlier versions and its Drive copy (to Drive's bin). HR only; logged. Find the id with list_staff_documents.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      handler: async (user, args) => {
        const { id } = idOnly.parse(args);
        assertInternal(user);
        await deleteDocument(user, id);
        return textResult({ deleted: id }, "Document deleted.");
      },
    },
    {
      name: "retry_staff_document_drive_copy",
      description: "Try again to copy a document to the business's Google Drive, after a copy failed. HR only.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      handler: async (user, args) => {
        const { id } = idOnly.parse(args);
        assertInternal(user);
        await retryDriveCopy(user, id);
        return textResult({ id }, "Copied to Drive.");
      },
    },
    {
      name: "get_staff_document_settings",
      description: "HR's document settings: which types people may upload for themselves, and whether files are copied to Google Drive. HR only. Read-only.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      handler: async (user, args) => {
        empty.parse(args ?? {});
        assertInternal(user);
        return textResult(await getDocumentSettings(user));
      },
    },
    {
      name: "update_staff_document_settings",
      description: "Change which document types people may upload for themselves, and whether files are copied to Google Drive. HR only.",
      inputSchema: {
        type: "object",
        properties: {
          selfUploadTypes: { type: "array", items: { type: "string", enum: [...STAFF_DOCUMENT_TYPES] } },
          driveEnabled: { type: "boolean" },
        },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = docSettingsSchema.parse(args);
        assertInternal(user);
        const current = await getDocumentSettings(user);
        const next = await updateDocumentSettings(user, { ...current, ...p });
        return textResult(next, "Document settings saved.");
      },
    },

    // ── Suppliers ──
    {
      name: "list_suppliers",
      description: "The companies people are supplied through: company and VAT numbers, country, contact, when the agreement renews, and how many people come through each. HR only. Read-only.",
      inputSchema: { type: "object", properties: { archived: { type: "boolean", description: "Include archived suppliers." } }, additionalProperties: false },
      handler: async (user, args) => {
        const p = listSuppliersSchema.parse(args);
        assertInternal(user);
        assertCan(user, canManageHr, "manage suppliers");
        const rows = await listSuppliers(user.workspaceId, p.archived ?? false);
        return textResult({ suppliers: rows }, `${rows.length} supplier${rows.length === 1 ? "" : "s"}.`);
      },
    },
    {
      name: "create_supplier",
      description: "Add a supplier company: name, and optionally company number, VAT number, country, contact name and email, agreement renewal date and notes. HR only.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          companyNumber: TEXT_OR_NULL,
          vatNumber: TEXT_OR_NULL,
          country: TEXT_OR_NULL,
          contactName: TEXT_OR_NULL,
          contactEmail: TEXT_OR_NULL,
          agreementRenewsOn: { type: ["string", "null"], description: "YYYY-MM-DD" },
          notes: TEXT_OR_NULL,
        },
        required: ["name"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = createSupplierSchema.parse(args);
        assertInternal(user);
        assertCan(user, canManageHr, "manage suppliers");
        const r = await createSupplier(user.workspaceId, p);
        return textResult(r, `Added ${p.name}.`);
      },
    },
    {
      name: "update_supplier",
      description: "Change a supplier's details, or archive it (archived: true) or bring it back. null clears a field. HR only.",
      inputSchema: {
        type: "object",
        properties: {
          supplier: { type: "string", description: "Its name or id." },
          name: { type: "string" },
          archived: { type: "boolean" },
          companyNumber: TEXT_OR_NULL,
          vatNumber: TEXT_OR_NULL,
          country: TEXT_OR_NULL,
          contactName: TEXT_OR_NULL,
          contactEmail: TEXT_OR_NULL,
          agreementRenewsOn: { type: ["string", "null"], description: "YYYY-MM-DD" },
          notes: TEXT_OR_NULL,
        },
        required: ["supplier"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const { supplier, ...input } = updateSupplierSchema.parse(args);
        assertInternal(user);
        assertCan(user, canManageHr, "manage suppliers");
        const id = await supplierId(user.workspaceId, supplier);
        await updateSupplier(user.workspaceId, id, input);
        return textResult({ id }, input.archived === true ? "Supplier archived." : input.archived === false ? "Supplier restored." : "Supplier updated.");
      },
    },

    // ── Public profile page ──
    {
      name: "get_public_profile",
      description:
        "Someone's public profile page (the page at /u/<handle>): whether it's published, its handle, headline, bio, summary, skills, " +
        "location, links, achievements, highlights, featured work, testimonials and clients, and what's missing. " +
        "Yours, or anyone's you can edit on Staff. Read-only.",
      inputSchema: { type: "object", properties: { person: RECORD }, required: ["person"], additionalProperties: false },
      handler: async (user, args) => {
        const p = recordSchema.parse(args);
        assertInternal(user);
        const recordId = await resolveStaffRecordId(user, p.person);
        return textResult(profileOut(await getPublicProfileForRecord(user, recordId)));
      },
    },
    {
      name: "update_public_profile",
      description:
        "Edit a public profile page. Send only what changes: slug (the handle), headline, pronouns, bio, summary, location, " +
        "skills (the whole list, anyone's, not only developers'), yearsExperience, linkedinUrl, " +
        "portfolioUrl, bookingUrl, links [{label, url}], achievements [{title, year, detail, kind: role|education|award}], " +
        "extras {highlights, featured, testimonials, clients}. enabled: true publishes it, and only the person can publish their own; " +
        "anyone who edits it can switch it off.",
      inputSchema: {
        type: "object",
        properties: {
          person: RECORD,
          enabled: { type: "boolean" },
          slug: { type: "string" },
          headline: { type: "string" },
          pronouns: { type: "string" },
          skills: { type: "array", items: { type: "string" } },
          yearsExperience: { type: ["integer", "null"] },
          bio: { type: "string" },
          summary: { type: "string" },
          location: { type: "string" },
          linkedinUrl: { type: "string" },
          portfolioUrl: { type: "string" },
          bookingUrl: { type: "string" },
          links: { type: "array", items: { type: "object" } },
          achievements: { type: "array", items: { type: "object" } },
          extras: { type: "object" },
        },
        required: ["person"],
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const { person, ...rest } = profileUpdateSchema.parse(args) as { person: string } & Record<string, unknown>;
        assertInternal(user);
        const input = publicProfileSchema.parse(rest);
        const recordId = await resolveStaffRecordId(user, person);
        const out = await savePublicProfileForRecord(user, recordId, input);
        return textResult(profileOut(out), out.enabled ? "Saved; the page is live." : "Saved; the page isn't published.");
      },
    },
    {
      name: "unpublish_public_profile",
      description: "Take someone's public profile page down. Its content stays, so they can publish it again. Whoever edits staff records.",
      inputSchema: { type: "object", properties: { person: RECORD }, required: ["person"], additionalProperties: false },
      handler: async (user, args) => {
        const p = recordSchema.parse(args);
        assertInternal(user);
        assertCan(user, canManageCode, "manage Staff");
        const recordId = await resolveStaffRecordId(user, p.person);
        await unpublishProfile(user.workspaceId, recordId);
        return textResult({ recordId }, "The page is down.");
      },
    },

    // ── Your own developer details ──
    {
      name: "get_my_developer_details",
      description: "Your own developer details on Staff: GitHub handle, main stack, tech stacks, location, timezone, LinkedIn and portfolio. Read-only.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      handler: async (user, args) => {
        empty.parse(args ?? {});
        assertInternal(user);
        const d = await getOwnDeveloperDetails(user.workspaceId, user.membershipId);
        if (!d) return textResult({ recordId: null }, "You don't have a Staff record yet. create_staff_record with forMe: true makes one.");
        return textResult(d);
      },
    },
    {
      name: "update_my_developer_details",
      description:
        "Fill in your own developer details: GitHub handle, main stack, tech stacks, location, timezone, LinkedIn and portfolio " +
        "links. removeGithubHandle: true takes off a handle that isn't yours; notDeveloper: true takes you off the Developers " +
        "list. Only once you're listed as a developer.",
      inputSchema: {
        type: "object",
        properties: {
          githubHandle: TEXT_OR_NULL,
          primaryStack: TEXT_OR_NULL,
          techStacks: { type: "array", items: { type: "string" } },
          location: TEXT_OR_NULL,
          timezone: TEXT_OR_NULL,
          linkedinUrl: TEXT_OR_NULL,
          portfolioUrl: TEXT_OR_NULL,
          removeGithubHandle: { type: "boolean" },
          notDeveloper: { type: "boolean" },
        },
        additionalProperties: false,
      },
      handler: async (user, args) => {
        const p = developerSchema.parse(args);
        assertInternal(user);
        const d = await updateOwnDeveloperDetails(user.workspaceId, user.membershipId, p);
        return textResult(d, "Saved your developer details.");
      },
    },
  ];
}
