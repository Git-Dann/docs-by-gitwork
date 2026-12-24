/**
 * The body each write route is sent in the isolation suite: a valid, realistic one, the same shape
 * the app sends, aimed at the OTHER business's rows (§369).
 *
 * Before §369 every write carried `{}`. A route that validates its body before it checks whose
 * row it is answered 400 to that, which the suite counted as "rejected" and which proved nothing:
 * the same route with a real body might have written. With a real body, the only way to stay out
 * of the other business's data is the ownership check.
 *
 * Keyed by `METHOD /api/pattern`. `attacker` is the caller's business, `victim` the one whose ids
 * are in the path. A route with no entry still gets `{}`: `routes.test.ts` counts those writes
 * that end "rejected" against `REJECTED_WRITE_CEILING`, which may only go down.
 */
import { strToU8, zipSync } from "fflate";
import type { SideIds } from "./fixtures";

export type Body = { json: unknown } | { form: () => FormData } | { bytes: Uint8Array; type: string };

/** A real 1x1 PNG, so an upload passes the image sniffing every upload route does. */
export const PNG = Uint8Array.from(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==", "base64"),
);
/**
 * A minimal real .docx: the Press file route unzips it and wants `[Content_Types].xml` and
 * `word/document.xml` (§430), so the bare "PK" signature this used to be is refused with 415.
 */
export const DOCX = zipSync({
  "[Content_Types].xml": strToU8(
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  ),
  "word/document.xml": strToU8(
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>isolation-suite-docx</w:t></w:r></w:p></w:body></w:document>',
  ),
});

const json = (value: unknown): Body => ({ json: value });
const png = (field = "file", extra: Record<string, string> = {}): Body => ({
  form: () => {
    const form = new FormData();
    form.append(field, new File([PNG], "pixel.png", { type: "image/png" }));
    for (const [k, v] of Object.entries(extra)) form.append(k, v);
    return form;
  },
});

const DAY = "2027-01-15";
const TITLE = "Written by the other business";

type Make = (attacker: SideIds, victim: SideIds) => Body;

export const BODIES: Record<string, Make> = {
  // ── Tasks ──────────────────────────────────────────────────────────────────
  "PATCH /api/tasks/[id]": () => json({ title: TITLE, priority: "HIGH" }),
  "POST /api/tasks/[id]/move": () => json({ status: "DOING", orderKey: 5 }),
  "POST /api/tasks/[id]/comments": () => json({ body: TITLE }),
  "POST /api/tasks/[id]/attachments": () => png(),
  "DELETE /api/tasks/[id]": () => json({}),

  // ── DevSignal: another business's candidate can't be scored, decided on, promoted or erased ──
  "POST /api/devsignal/assessments/[assessmentId]/identity": () => json({ confirmed: true, how: "Video call" }),
  "POST /api/devsignal/assessments/[assessmentId]/interview": () => json({ dimensions: [{ key: "ownership", label: "Ownership", score: 90 }], verdict: "PASS" }),
  "POST /api/devsignal/assessments/[assessmentId]/decision": () => json({ decision: "REJECTED", reason: TITLE }),
  "POST /api/devsignal/assessments/[assessmentId]/promote-to-code": () => json({ reason: TITLE }),
  "PATCH /api/devsignal/data-requests/[id]": () => json({ status: "RESOLVED" }),

  // ── Clients, CRM, the client page ─────────────────────────────────────────
  "PATCH /api/clients/[slug]": () => json({ name: TITLE }),
  // Integrations (§445)
  "POST /api/clients/[slug]/integrations": () => json({ provider: "LINEAR" }),
  "POST /api/clients/[slug]/integrations/[id]/reviews": (_attacker, victim) => json({ decisions: [{ id: victim.integrationReview, action: "create" }] }),
  "PATCH /api/clients/[slug]/integrations/[id]": () => json({ sendChanges: true }),
  "POST /api/tasks/[id]/integration": (_a, v) => json({ connectionId: v.integrationConnection }),
  "POST /api/integration-connect/[token]/credentials": () => json({ fields: { apiKey: "iso-key" } }),
  "POST /api/integration-connect/[token]/scopes": () => json({ groupId: "g", scopeId: "s" }),
  "POST /api/integration-hook/[token]": (_a, v) => json({ type: "Issue", data: { id: "iso-1" }, clientId: v.client }),
  "POST /api/integration-push/[token]": (_a, v) => json({ id: "iso-1", title: TITLE, clientId: v.client }),
  "DELETE /api/clients/[slug]/permanent": (_a, v) => json({ confirmName: v.clientSlug }),
  "POST /api/clients/[slug]/status": () => json({ status: "ARCHIVED" }),
  "POST /api/clients/[slug]/touchpoints": () => json({ type: "NOTE", note: TITLE }),
  // §374: hide a line on the fact sheet; the path names the victim's client, the body its fact.
  "PATCH /api/clients/[slug]/facts": (_a, v) => json({ id: v.clientFact, hidden: true }),
  "POST /api/clients/[slug]/crm/actions": () => json({ title: TITLE }),
  "POST /api/clients/[slug]/crm/convert": () => json({ fields: ["website"] }),
  "PUT /api/clients/[slug]/product-team": (a) => json({ userIds: [a.user] }),
  "PATCH /api/clients/summary/[clientId]": () => json({ note: TITLE }),
  "PATCH /api/clients/[slug]/platforms/[platformId]/logins/[loginId]": () => json({ label: TITLE }),
  "POST /api/clients/[slug]/meetings/ingest": () =>
    json({ calendarEventId: "iso-event", meetingCode: "abc-defg-hij", title: TITLE, start: `${DAY}T10:00:00Z`, end: `${DAY}T11:00:00Z` }),
  "POST /api/clients/[slug]/wiki/links": (a) => json({ linkedClientId: a.client }),

  // ── Requests (the wiki's intake items) and their replies ──────────────────
  "PATCH /api/clients/[slug]/wiki/intake-items/[id]": () => json({ title: TITLE, priority: "HIGH" }),
  "POST /api/clients/[slug]/wiki/intake-items/[id]/comments": () => json({ body: TITLE }),
  "PATCH /api/clients/[slug]/wiki/intake-items/[id]/comments/[commentId]": () => json({ body: TITLE }),
  "POST /api/clients/[slug]/wiki/intake-items/[id]/comments/[commentId]/image": () => png(),
  "PATCH /api/wiki/[token]/intake-items/[id]": () => json({ title: TITLE, priority: "HIGH" }),
  "POST /api/wiki/[token]/intake-items/[id]/comments": () => json({ body: TITLE }),
  "PATCH /api/wiki/[token]/intake-items/[id]/comments/[commentId]": () => json({ body: TITLE }),
  "POST /api/wiki/[token]/intake-items/[id]/comments/[commentId]/image": () => png(),
  "POST /api/wiki/[token]/intake-items/[id]/image": () => png(),

  // ── The client's Board, from their own wiki link ──────────────────────────
  "PATCH /api/wiki/[token]/board/tasks/[taskId]": () => json({ title: TITLE }),
  "POST /api/wiki/[token]/board/tasks/[taskId]/move": () => json({ laneKey: "DOING", orderKey: 5 }),
  "POST /api/wiki/[token]/board/tasks/[taskId]/feedback": () => json({ kind: "comment", body: TITLE }),
  "POST /api/wiki/[token]/board/tasks/[taskId]/hidden": () => json({ hidden: true }),
  "POST /api/wiki/[token]/board/tasks/[taskId]/images": () => png(),
  "PATCH /api/wiki/[token]/board/releases/[releaseId]": () => json({ startDate: DAY, endDate: "2027-02-15" }),
  "PATCH /api/clients/[slug]/wiki/board/releases/[releaseId]": () => json({ startDate: DAY, endDate: "2027-02-15" }),

  // ── Wiki Pages and monitors ───────────────────────────────────────────────
  "PATCH /api/clients/[slug]/wiki/text-pages/[pageId]": () => json({ title: TITLE, content: TITLE }),
  "PATCH /api/wiki/[token]/text-pages/[pageId]": () => json({ title: TITLE, content: TITLE }),
  "PATCH /api/clients/[slug]/wiki/monitors/[id]": () => json({ name: TITLE, enabled: false }),
  "PATCH /api/pulse/monitors/[monitorId]": () => json({ frequency: "OFF", isActive: false }),
  "PATCH /api/pulse/journeys/[journeyId]": () => json({ name: TITLE, frequency: "OFF" }),
  "POST /api/pulse/journeys/[journeyId]/run": () => json({}),
  "POST /api/pulse/scans/[scanId]/sign-offs": () => json({ question: "backup_restored", answer: "YES", note: TITLE }),
  "POST /api/pulse/scans/[scanId]/review": () => json({}),
  "POST /api/pulse/scans/[scanId]/recheck": () => json({ checkKeys: ["https_enabled"] }),
  "POST /api/pulse/scans/[scanId]/speed-without": () => json({}),

  // ── Documents ─────────────────────────────────────────────────────────────
  "PATCH /api/documents/[id]": () => json({ title: TITLE }),
  "POST /api/proposals/[id]/timeline": () =>
    json({ timelinePhases: [{ name: TITLE, duration: "2 weeks", summary: "", deliverables: [], sortOrder: 0, viewMode: "LIST" }] }),
  "POST /api/proposals/[id]/costing": () =>
    json({ costLineItems: [{ category: "Build", itemName: TITLE, quantity: 1, unitCost: 100, costKind: "ONE_OFF", sortOrder: 0 }], discount: 0 }),
  "PUT /api/documents/[id]/file": () => ({ bytes: DOCX, type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
  "POST /api/documents/[id]/comments": () => json({ body: TITLE }),
  "PUT /api/documents/[id]/access": () => json({ visibility: "WORKSPACE", memberIds: [] }),
  "PATCH /api/documents/[id]/suite-payment": () => json({ paid: true }),
  "POST /api/documents/[id]/suite-follow-up": () => json({ kind: "next-invoice" }),

  // ── Meetings, releases ────────────────────────────────────────────────────
  "POST /api/recordings/[id]/ask": () => json({ messages: [{ role: "user", text: "What was agreed?" }] }),
  "PATCH /api/recordings/[id]": (attacker) => json({ title: "Mine now", clientId: attacker.client }),
  "PATCH /api/clients/[slug]/meetings/[id]": () => json({ decisionText: TITLE }),
  "PATCH /api/releases/[id]": () => json({ name: TITLE }),

  // ── My work, Needs you's actions, the Desk ────────────────────────────────
  "PATCH /api/my-work/items/[id]": () => json({ title: TITLE, status: "DONE" }),
  "PATCH /api/my-work/lists/[id]": () => json({ name: TITLE }),
  "PATCH /api/social/posts/[id]": () => json({ text: TITLE }),
  "PATCH /api/desk/reminders/[id]": () => json({ done: true }),
  "POST /api/backstage/expenses/[id]/review": () => json({ status: "APPROVED", note: TITLE }),
  "POST /api/backstage/expenses/[id]/receipt": () => png(),
  "POST /api/dispatch/actions/[id]": () => json({ decision: "cancel" }),

  // ── People ────────────────────────────────────────────────────────────────
  "PATCH /api/backstage/members/[userId]/allowance": () => json({ annualLeaveDays: 40 }),
  "PATCH /api/backstage/members/[userId]/permission": () => json({ canApprove: true }),
  "POST /api/team/[userId]/reset-password": () => json({ newPassword: "isolation-suite-password" }),
  "PATCH /api/codeclear/candidates/[id]": () => json({ name: TITLE }),
  "POST /api/codeclear/candidates/[id]/notes": () => json({ body: TITLE }),
  "PUT /api/codeclear/candidates/[id]/score": () => json({ technicalDepth: 90 }),
  "POST /api/staff/[id]/archive": () => json({ archived: true }),
  "POST /api/staff/[id]/merge": (a) => json({ otherRecordId: a.candidate }),
  "POST /api/staff/[id]/documents": () => png("file", { type: "NDA", title: TITLE }),
  "POST /api/staff/[id]/documents/link": () => json({ type: "NDA", title: TITLE, link: "https://drive.google.com/file/d/iso" }),
  "POST /api/staff/[id]/documents/request": () => json({ type: "NDA", note: TITLE }),
  "POST /api/staff/documents/[docId]/file": () => png("file"),
  "PATCH /api/rate-card/people/[id]": () => json({ name: TITLE }),

  // ── Dispatch's library ────────────────────────────────────────────────────
  "PATCH /api/dispatch/library/[id]": () => json({ title: TITLE, priority: "pin" }),
};

export function bodyFor(method: string, pattern: string, attacker: SideIds, victim: SideIds): Body | undefined {
  return BODIES[`${method} ${pattern}`]?.(attacker, victim);
}
