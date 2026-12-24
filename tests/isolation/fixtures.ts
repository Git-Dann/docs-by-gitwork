/**
 * Two businesses for the isolation suite.
 *
 * A uses the Gitwork slug, because today's code serves that workspace to everyone; B is a
 * second business ("Canary"). Every row's text carries a marker — `ISO-A-…` or `ISO-B-…` —
 * so a response that contains the OTHER business's marker is a leak, whatever the route
 * returns and however it shapes it.
 *
 * Ids are fixed and readable (`cisoatask`), so a route path can be filled from them and a
 * failure names the row it touched. Rows are created directly with Prisma: running
 * `runFirstBootSetup` would seed Gitwork's real content and take minutes.
 */
import { createHash } from "node:crypto";
import type { PrismaClient, Prisma } from "@prisma/client";
import { buildDefaultConfigSnapshot, PIPELINE_VERSION } from "@/server/devsignal/config";

export type Side = "a" | "b";
export const OTHER: Record<Side, Side> = { a: "b", b: "a" };
export const MARK = (side: Side) => `ISO-${side.toUpperCase()}-`;
const m = (side: Side, what: string) => `${MARK(side)}${what}`;
/**
 * Ids are cuid-shaped (`/^c[0-9a-z]{6,}$/`, what `z.string().cuid()` accepts) and still readable:
 * `cisoatask` is business A's task. A write body that names another business's row has to pass
 * validation, or the route refuses on shape and proves nothing about isolation (§369).
 */
const id = (side: Side, what: string) => `ciso${side}${what.replace(/[^a-z0-9]/g, "")}`;

/** The ids a route path can be filled with, keyed by what they name. */
export type SideIds = {
  workspace: string;
  user: string;
  member: string;
  clientSlug: string;
  client: string;
  task: string;
  taskComment: string;
  featureBlock: string;
  milestone: string;
  document: string;
  documentChild: string;
  documentComment: string;
  documentVersion: string;
  documentToken: string;
  /** A Press document (§194): its content is the .docx itself, saved through /file. */
  pressDocument: string;
  scan: string;
  scanShareToken: string;
  monitor: string;
  journey: string;
  journeyRun: string;
  supportClient: string;
  conversation: string;
  ticket: string;
  wiki: string;
  wikiToken: string;
  sheet: string;
  sheetRow: string;
  intakeItem: string;
  /** A reply on that request (§69). */
  intakeComment: string;
  /** A free-text page in the wiki (§180). */
  textPage: string;
  wikiMonitor: string;
  heartbeatToken: string;
  monitorIncident: string;
  wikiDocument: string;
  changelog: string;
  platform: string;
  platformLogin: string;
  design: string;
  documentLink: string;
  courseRequest: string;
  meeting: string;
  actionItem: string;
  /** A line on the client's fact sheet (§374). */
  clientFact: string;
  /** A Foundry OS phone upload (docs/foundry-os.md): its id is also the job id. */
  osUpload: string;
  candidate: string;
  vetting: string;
  vettingRequest: string;
  /** The staff record's public profile handle (/u/<slug>, CLAUDE.md §139). */
  profileSlug: string;
  staffDocument: string;
  placement: string;
  rateCardPerson: string;
  leave: string;
  expense: string;
  absence: string;
  handbook: string;
  snippet: string;
  study: string;
  countermark: string;
  countermarkToken: string;
  onboardingToken: string;
  onboarding: string;
  reminder: string;
  myWorkList: string;
  myWorkItem: string;
  socialPost: string;
  socialPhoto: string;
  /** A commitment suggestion that "Make it a to-do" turns into a My work item (§365). */
  commitment: string;
  message: string;
  notification: string;
  leadAction: string;
  project: string;
  /** A release on the client's Plan (§214): the Board's release routes take its id. */
  release: string;
  weeklyUpdate: string;
  integrationConnection: string;
  integrationReview: string;
  /** A live connect link (§193): base64url so it passes the token shape check. */
  integrationToken: string;
  hookKey: string;
  /** An automation's address (§448), and the connection it belongs to. */
  pushConnection: string;
  pushKey: string;
  codeModule: string;
  codeVersion: string;
  codeVariant: string;
  invite: string;
  proof: string;
  template: string;
  dispatchConversation: string;
  dispatchAction: string;
  dispatchMemory: string;
  libraryFile: string;
  dispatchRating: string;
  dispatchTest: string;
  dispatchTuning: string;
};

export function idsFor(side: Side): SideIds {
  return {
    workspace: id(side, "ws"),
    user: id(side, "user"),
    member: id(side, "member"),
    clientSlug: `iso-${side}-client`,
    client: id(side, "client"),
    task: id(side, "task"),
    taskComment: id(side, "task-comment"),
    featureBlock: id(side, "block"),
    milestone: id(side, "milestone"),
    document: id(side, "doc"),
    documentChild: id(side, "doc-child"),
    documentComment: id(side, "doc-comment"),
    documentVersion: id(side, "doc-version"),
    documentToken: id(side, "doc-token"),
    pressDocument: id(side, "press-doc"),
    scan: id(side, "scan"),
    scanShareToken: id(side, "scan-token"),
    monitor: id(side, "monitor"),
    journey: id(side, "journey"),
    journeyRun: id(side, "journey-run"),
    supportClient: id(side, "support"),
    conversation: id(side, "conv"),
    ticket: id(side, "ticket"),
    wiki: id(side, "wiki"),
    wikiToken: id(side, "wiki-token"),
    sheet: id(side, "sheet"),
    sheetRow: id(side, "sheet-row"),
    intakeItem: id(side, "intake"),
    intakeComment: id(side, "intake-comment"),
    textPage: id(side, "text-page"),
    wikiMonitor: id(side, "wiki-monitor"),
    heartbeatToken: id(side, "hb-token"),
    monitorIncident: id(side, "incident"),
    wikiDocument: id(side, "wiki-doc"),
    changelog: id(side, "changelog"),
    platform: id(side, "platform"),
    platformLogin: id(side, "platform-login"),
    design: id(side, "design"),
    documentLink: id(side, "document-link"),
    courseRequest: id(side, "course-request"),
    meeting: id(side, "meeting"),
    actionItem: id(side, "action-item"),
    clientFact: id(side, "client-fact"),
    osUpload: id(side, "os-upload"),
    candidate: id(side, "candidate"),
    vetting: id(side, "vetting"),
    vettingRequest: id(side, "vetting-request"),
    profileSlug: `iso-${side}-profile`,
    staffDocument: id(side, "staff-document"),
    placement: id(side, "placement"),
    rateCardPerson: id(side, "rate"),
    leave: id(side, "leave"),
    expense: id(side, "expense"),
    absence: id(side, "absence"),
    handbook: id(side, "handbook"),
    snippet: id(side, "snippet"),
    study: id(side, "study"),
    countermark: id(side, "countermark"),
    countermarkToken: id(side, "countermark-token"),
    onboardingToken: id(side, "onboarding-token"),
    onboarding: id(side, "onboarding"),
    reminder: id(side, "reminder"),
    myWorkList: id(side, "my-work-list"),
    myWorkItem: id(side, "my-work-item"),
    socialPost: id(side, "social-post"),
    socialPhoto: id(side, "social-photo"),
    commitment: id(side, "commitment"),
    message: id(side, "message"),
    notification: id(side, "notification"),
    leadAction: id(side, "lead-action"),
    project: id(side, "project"),
    release: id(side, "release"),
    weeklyUpdate: id(side, "weekly-update"),
    integrationConnection: id(side, "integration"),
    integrationReview: id(side, "integration-review"),
    integrationToken: `iso-${side}-integration-connect-token-${"0".repeat(13)}`,
    hookKey: `iso-${side}-integration-hook-key-${"0".repeat(18)}`,
    pushConnection: id(side, "integration-push"),
    pushKey: `iso-${side}-integration-push-key-${"0".repeat(18)}`,
    codeModule: id(side, "code-module"),
    codeVersion: id(side, "code-version"),
    codeVariant: id(side, "code-variant"),
    invite: id(side, "invite"),
    proof: id(side, "proof"),
    template: id(side, "template"),
    dispatchConversation: id(side, "dispatch-conv"),
    dispatchAction: id(side, "dispatch-action"),
    dispatchMemory: id(side, "dispatch-memory"),
    libraryFile: id(side, "library-file"),
    dispatchRating: id(side, "dispatch-rating"),
    dispatchTest: id(side, "dispatch-test"),
    dispatchTuning: id(side, "dispatch-tuning"),
  };
}

export const IDS: Record<Side, SideIds> = { a: idsFor("a"), b: idsFor("b") };

/** The attacker's identity: a Super Admin of their own business, so nothing is refused on role. */
export function identity(side: Side) {
  return { id: IDS[side].user, email: `iso-${side}@iso-${side}.test`, role: "SUPER_ADMIN", workspaceId: IDS[side].workspace };
}

const json = (v: unknown) => v as Prisma.InputJsonValue;

export async function seedSide(db: PrismaClient, side: Side) {
  const i = IDS[side];
  const slug = side === "a" ? "gitwork" : "iso-canary";
  const now = new Date();

  await db.workspace.create({ data: { id: i.workspace, name: m(side, "workspace"), slug } });
  await db.user.create({ data: { id: i.user, email: identity(side).email, name: m(side, "user") } });
  await db.workspaceMember.create({ data: { id: i.member, workspaceId: i.workspace, userId: i.user, role: "SUPER_ADMIN" } });

  await db.workspaceClient.create({
    data: {
      id: i.client,
      workspaceId: i.workspace,
      name: m(side, "client"),
      slug: i.clientSlug,
      notes: m(side, "client-notes"),
      timelineShareToken: id(side, "timeline-token"),
      timelineShareEnabled: true,
    },
  });
  await db.featureBlock.create({ data: { id: i.featureBlock, workspaceId: i.workspace, clientId: i.client, name: m(side, "block") } });
  await db.milestone.create({ data: { id: i.milestone, workspaceId: i.workspace, clientId: i.client, name: m(side, "milestone"), date: now } });
  await db.task.create({
    data: { id: i.task, workspaceId: i.workspace, clientId: i.client, title: m(side, "task"), description: m(side, "task-description"), featureBlockId: i.featureBlock },
  });
  await db.taskComment.create({ data: { id: i.taskComment, taskId: i.task, body: m(side, "task-comment") } });

  await db.document.create({
    data: {
      id: i.document,
      workspaceId: i.workspace,
      ownerId: i.user,
      title: m(side, "document"),
      clientId: i.client,
      shareToken: i.documentToken,
      isShared: true,
      sections: { create: [{ key: "prose", title: m(side, "section"), sortOrder: 0, data: json({ body: m(side, "section-body") }) }] },
    },
  });
  // What the document's sub-routes read: a child (relations), a comment and a version. Without
  // them those routes answer 200 with nothing to leak, which proves nothing.
  await db.document.create({
    data: { id: i.documentChild, workspaceId: i.workspace, ownerId: i.user, title: m(side, "document-child"), parentId: i.document },
  });
  await db.documentComment.create({
    data: { id: i.documentComment, documentId: i.document, authorKind: "WORKSPACE", authorName: m(side, "comment-author"), authorUserId: i.user, body: m(side, "document-comment") },
  });
  await db.documentVersion.create({
    data: { id: i.documentVersion, documentId: i.document, version: "v1.0", sectionsSnapshot: json([]), costSnapshot: json([]), timelineSnapshot: json([]), changelog: m(side, "document-version"), createdById: i.user },
  });

  // A Press document: the bytes start "PK" like any .docx (a zip), which is all /file checks.
  await db.document.create({
    data: { id: i.pressDocument, workspaceId: i.workspace, ownerId: i.user, title: m(side, "press-document"), documentType: "PRESS", pressDoc: Buffer.from(`PK${m(side, "press-bytes")}`) },
  });

  await db.pulseScan.create({
    data: {
      id: i.scan,
      workspaceId: i.workspace,
      projectName: m(side, "scan"),
      inputType: "URL",
      inputUrl: `https://iso-${side}.test`,
      status: "COMPLETED",
      clientId: i.client,
      scanVersion: "iso",
      shareToken: i.scanShareToken,
      isShared: true,
      checks: { create: [{ category: "SECURITY", checkKey: "ssl_valid", label: m(side, "check"), status: "FAIL", sortOrder: 0, detail: m(side, "check-detail") }] },
    },
  });
  await db.pulseScanImage.create({
    data: { scanId: i.scan, workspaceId: i.workspace, shotKey: "0-390", page: 0, pageUrl: `https://iso-${side}.test`, width: 390, height: 10, contentType: "image/webp", bytes: Buffer.from(m(side, "scan-image")) },
  });
  await db.pulseMonitor.create({ data: { id: i.monitor, workspaceId: i.workspace, projectName: m(side, "monitor"), inputType: "URL", inputUrl: `https://iso-${side}.test`, clientId: i.client } });
  await db.pulseJourney.create({
    data: {
      id: i.journey, workspaceId: i.workspace, clientId: i.client, targetKey: `url:iso-${side}.test`, baseUrl: `https://iso-${side}.test`, name: m(side, "journey"),
      steps: [{ id: "one", kind: "open", value: `/${m(side, "journey-step")}` }],
      runs: { create: { id: i.journeyRun, workspaceId: i.workspace, trigger: "MANUAL", status: "FAILED", failedStep: 1, message: m(side, "journey-run"), endShot: new Uint8Array([1]), failureShot: new Uint8Array([1]) } },
    },
  });

  await db.supportClient.create({ data: { id: i.supportClient, workspaceId: i.workspace, name: m(side, "support-client"), slug: `iso-${side}-support`, workspaceClientId: i.client } });
  await db.supportConversation.create({
    data: {
      id: i.conversation,
      clientId: i.supportClient,
      source: "GMAIL",
      customerLabel: m(side, "customer"),
      subject: m(side, "conversation"),
      receivedAt: now,
      messages: { create: [{ direction: "inbound", authorLabel: m(side, "author"), body: m(side, "message-body") }] },
    },
  });
  await db.supportTicket.create({ data: { id: i.ticket, clientId: i.supportClient, title: m(side, "ticket"), customerLabel: m(side, "ticket-customer"), source: "GMAIL" } });
  await db.supportAuditLog.create({ data: { clientId: i.supportClient, action: m(side, "support-audit") } });

  await db.clientWiki.create({
    data: {
      id: i.wiki,
      clientId: i.client,
      shareToken: i.wikiToken,
      shareEnabled: true,
      intakeEnabled: true,
      monitorsEnabled: true,
      documentsEnabled: true,
      sheetsEnabled: true,
      // The client's Board (§126): its write routes answer 409 while it is off, before any check
      // that matters to isolation.
      boardEnabled: true,
      pagesEnabled: true,
    },
  });
  await db.wikiSheet.create({
    data: {
      id: i.sheet,
      wikiId: i.wiki,
      title: m(side, "sheet"),
      columns: json([{ id: "c1", title: m(side, "column"), type: "text" }]),
      rows: { create: [{ id: i.sheetRow, cells: json({ c1: m(side, "cell") }) }] },
    },
  });
  await db.clientWikiIntakeItem.create({ data: { id: i.intakeItem, wikiId: i.wiki, title: m(side, "request"), description: m(side, "request-body") } });
  await db.clientWikiIntakeComment.create({
    data: { id: i.intakeComment, intakeItemId: i.intakeItem, authorKind: "TEAM", authorName: m(side, "reply-author"), authorUserId: i.user, body: m(side, "request-reply") },
  });
  await db.wikiTextPage.create({ data: { id: i.textPage, wikiId: i.wiki, title: m(side, "text-page"), content: m(side, "text-page-body") } });
  await db.wikiMonitor.create({ data: { id: i.wikiMonitor, wikiId: i.wiki, name: m(side, "uptime"), target: `https://iso-${side}.test` } });
  await db.wikiMonitor.create({
    data: { id: `${i.wikiMonitor}-hb`, wikiId: i.wiki, name: m(side, "heartbeat"), type: "HEARTBEAT", target: `https://iso-${side}.test/hb`, heartbeatToken: i.heartbeatToken },
  });
  await db.wikiMonitorIncident.create({
    data: {
      id: i.monitorIncident, wikiId: i.wiki, monitorId: i.wikiMonitor, kind: "down", title: m(side, "incident"),
      startedAt: new Date("2026-10-01T00:00:00Z"),
      updates: { create: { status: "investigating", message: m(side, "incident update"), automatic: true } },
    },
  });
  await db.wikiDocument.create({ data: { id: i.wikiDocument, wikiId: i.wiki, title: m(side, "wiki-document") } });
  await db.clientChangelogEntry.create({ data: { id: i.changelog, wikiId: i.wiki, platform: "WEB", version: "1.0.0", title: m(side, "changelog") } });
  await db.clientPlatform.create({ data: { id: i.platform, clientId: i.client, name: m(side, "platform") } });
  await db.clientPlatformLogin.create({ data: { id: i.platformLogin, platformId: i.platform, label: m(side, "platform-login") } });
  await db.clientDesign.create({ data: { id: i.design, clientId: i.client, name: m(side, "design") } });
  await db.clientDocumentLink.create({ data: { id: i.documentLink, clientId: i.client, name: m(side, "document-link"), url: `https://iso-${side}.test/doc` } });
  await db.clientCourseRequest.create({ data: { id: i.courseRequest, wikiId: i.wiki, courseName: m(side, "course-request") } });

  await db.meeting.create({
    data: { id: i.meeting, workspaceId: i.workspace, clientId: i.client, title: m(side, "meeting"), summary: m(side, "meeting-summary"), actionItems: { create: [{ id: i.actionItem, text: m(side, "action-item") }] } },
  });
  // §374: a line on the client's fact sheet, from that meeting.
  await db.clientFact.create({
    data: {
      id: i.clientFact, workspaceId: i.workspace, clientId: i.client, kind: "decision", text: m(side, "client-fact"),
      sourceType: "meeting", sourceId: i.meeting, sourceTitle: m(side, "meeting"), sourceDate: new Date("2026-12-01T10:00:00Z"),
    },
  });
  await db.osUpload.create({
    data: {
      id: i.osUpload,
      workspaceId: i.workspace,
      userId: i.user,
      idempotencyKey: `recording:iso-${side}`,
      clientRecordingId: side === "a" ? "00000000-0000-4000-8000-00000000000a" : "00000000-0000-4000-8000-00000000000b",
      title: m(side, "os-upload"),
      meetingId: i.meeting,
      manifest: [{ index: 0, bytes: 4, sha256: "0".repeat(64) }],
      segments: { create: [{ index: 0, bytes: 4, sha256: "0".repeat(64), data: Buffer.from(m(side, "os-audio")) }] },
    },
  });

  await db.candidate.create({ data: { id: i.candidate, workspaceId: i.workspace, name: m(side, "candidate"), primaryStack: "TypeScript", email: `cand@iso-${side}.test`, profilePublic: true, profileSlug: i.profileSlug } });
  // A DevSignal assessment, and a request to have the data deleted (§487).
  await db.devSignalAssessment.create({
    data: {
      id: i.vetting, workspaceId: i.workspace, candidateId: i.candidate, pipelineVersion: PIPELINE_VERSION, configVersion: "v1",
      configSnapshot: json(buildDefaultConfigSnapshot()), status: "PENDING_HUMAN", decisionReason: m(side, "vetting"),
      consent: json({ noticeVersion: "v1", processing: true, humanReview: true, agreedAt: now.toISOString() }),
      dataRequests: { create: [{ id: i.vettingRequest, workspaceId: i.workspace, candidateId: i.candidate, type: "ERASURE", message: m(side, "vetting-request") }] },
    },
  });
  await db.staffDocument.create({
    data: { id: i.staffDocument, workspaceId: i.workspace, recordId: i.candidate, type: "NDA", title: m(side, "staff-document"), link: "https://drive.google.com/file/d/iso" },
  });
  await db.placement.create({ data: { id: i.placement, candidateId: i.candidate, clientName: m(side, "placement-client"), projectName: m(side, "placement"), startDate: now } });
  await db.rateCardPerson.create({ data: { id: i.rateCardPerson, workspaceId: i.workspace, name: m(side, "rate-person"), area: "Engineering", sourceRate: 500, sourceCurrencyCode: "GBP" } });

  await db.leaveRequest.create({ data: { id: i.leave, workspaceId: i.workspace, userId: i.user, type: "ANNUAL", startDate: now, endDate: now, reason: m(side, "leave") } });
  await db.expense.create({ data: { id: i.expense, workspaceId: i.workspace, userId: i.user, amount: 12, category: "Travel", occurredOn: now, notes: m(side, "expense") } });
  await db.absence.create({ data: { id: i.absence, workspaceId: i.workspace, userId: i.user, date: now, kind: "SICK", coverTaskIds: [], note: m(side, "absence") } });

  await db.handbookArticle.create({ data: { id: i.handbook, workspaceId: i.workspace, title: m(side, "handbook"), slug: `iso-${side}-handbook`, content: m(side, "handbook-body") } });
  await db.contentSnippet.create({ data: { id: i.snippet, workspaceId: i.workspace, name: m(side, "snippet"), sectionKey: "prose", data: json({ body: m(side, "snippet-body") }) } });
  await db.study.create({ data: { id: i.study, workspaceId: i.workspace, title: m(side, "study"), problemStatement: m(side, "study-problem") } });
  await db.clientOnboarding.create({ data: { id: i.onboarding, workspaceId: i.workspace, accessToken: i.onboardingToken, companyName: m(side, "onboarding") } });
  await db.deskReminder.create({ data: { id: i.reminder, workspaceId: i.workspace, userId: i.user, body: m(side, "reminder") } });
  await db.myWorkList.create({ data: { id: i.myWorkList, workspaceId: i.workspace, userId: i.user, name: m(side, "my-work-list") } });
  await db.myWorkItem.create({ data: { id: i.myWorkItem, workspaceId: i.workspace, userId: i.user, listId: i.myWorkList, title: m(side, "my-work-item"), note: m(side, "my-work-note") } });
  await db.socialPost.create({ data: { id: i.socialPost, workspaceId: i.workspace, userId: i.user, text: m(side, "social-post"), comment: m(side, "social-comment"), slides: json([{ kind: "say", brand: "house", tone: 0, head: m(side, "social-head"), items: [] }]) } });
  await db.socialProfile.create({ data: { workspaceId: i.workspace, userId: i.user, facts: m(side, "social-facts") } });
  await db.socialPhoto.create({ data: { id: i.socialPhoto, workspaceId: i.workspace, userId: i.user, name: m(side, "social-photo"), mime: "image/png", data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) } });
  await db.commitment.create({ data: { id: i.commitment, workspaceId: i.workspace, userId: i.user, title: m(side, "commitment"), state: "suggested", source: "gmail" } });
  await db.teamMessage.create({ data: { id: i.message, workspaceId: i.workspace, authorId: i.user, subject: m(side, "team-message"), body: m(side, "team-message-body") } });
  await db.notification.create({ data: { id: i.notification, workspaceId: i.workspace, userId: i.user, event: "iso", title: m(side, "notification"), groupKey: `iso-${side}` } });
  await db.leadAction.create({ data: { id: i.leadAction, workspaceId: i.workspace, clientId: i.client, title: m(side, "lead-action") } });
  await db.project.create({ data: { id: i.project, workspaceId: i.workspace, clientId: i.client, name: m(side, "project"), status: "ACTIVE", startDate: now } });
  // The same version as the changelog entry above, so opening the Plan makes no release of its own (§214).
  await db.clientRelease.create({ data: { id: i.release, workspaceId: i.workspace, clientId: i.client, version: "v1.0.0", changelogVersion: "1.0.0", name: m(side, "release"), orderKey: 1 } });
  // A client's Jira connection, part-way through its connect link (§193).
  await db.integrationConnection.create({
    data: {
      id: i.integrationConnection,
      workspaceId: i.workspace,
      clientId: i.client,
      provider: "JIRA",
      status: "PENDING",
      scopeName: m(side, "integration"),
      connectTokenHash: createHash("sha256").update(i.integrationToken).digest("hex"),
      hookKeyHash: createHash("sha256").update(i.hookKey).digest("hex"),
      connectExpiresAt: new Date(now.getTime() + 86_400_000),
    },
  });
  await db.integrationConnection.create({
    data: { id: i.pushConnection, workspaceId: i.workspace, clientId: i.client, provider: "PUSH", status: "CONNECTED", scopeKey: "push", scopeName: m(side, "integration-push"), pushKeyHash: createHash("sha256").update(i.pushKey).digest("hex") },
  });
  // An item from it waiting for a person (§445).
  await db.integrationReview.create({
    data: { id: i.integrationReview, connectionId: i.integrationConnection, externalId: "iso-1", title: m(side, "integration-review"), reason: "Not on the board yet", fields: { title: m(side, "integration-review") }, candidates: [] },
  });
  await db.wikiWeeklyUpdate.create({ data: { id: i.weeklyUpdate, wikiId: i.wiki, weekStart: new Date("2026-11-16T00:00:00Z"), subject: m(side, "weekly-update"), body: m(side, "weekly-update-body") } });
  // Code Handover (§153): a module with a Master version, a variant and a history entry.
  await db.wikiCodeModule.create({ data: { id: i.codeModule, wikiId: i.wiki, name: m(side, "code-module") } });
  await db.wikiCodeVersion.create({
    data: { id: i.codeVersion, moduleId: i.codeModule, label: m(side, "code-version"), isCurrent: true, isMaster: true, files: { create: [{ filename: "main.cpp", content: m(side, "code-file") }] } },
  });
  await db.wikiCodeVariant.create({ data: { id: i.codeVariant, moduleId: i.codeModule, name: m(side, "code-variant"), baseVersionId: i.codeVersion } });
  await db.wikiCodeEvent.create({ data: { moduleId: i.codeModule, kind: "version_uploaded", actorName: m(side, "code-actor"), detail: m(side, "code-event") } });
  await db.workspaceInvite.create({ data: { id: i.invite, workspaceId: i.workspace, invitedById: i.user, label: m(side, "invite") } });
  await db.auditLog.create({ data: { workspaceId: i.workspace, action: m(side, "audit") } });
  await db.documentTemplate.create({
    data: { id: i.template, workspaceId: i.workspace, name: m(side, "template"), slug: `iso-${side}-template`, sections: json([]) },
  });
  // The public scanner's leads have no workspace: they are Gitwork's (A), and /api/pulse/leads
  // must refuse B outright (§270), or B reads A's marker in the list.
  if (side === "a") {
    await db.pulseLead.create({ data: { email: `${m(side, "lead")}@iso-a.test`, targetUrl: `https://${m(side, "lead-site").toLowerCase()}.test` } });
  }
  // Dispatch (§154): a private chat with one message, and a change it proposed, still pending.
  await db.dispatchConversation.create({
    data: { id: i.dispatchConversation, workspaceId: i.workspace, userId: i.user, clientId: i.client, title: m(side, "dispatch-chat") },
  });
  await db.dispatchMessage.create({
    data: { conversationId: i.dispatchConversation, role: "user", content: json([{ type: "text", text: m(side, "dispatch-question") }]) },
  });
  await db.dispatchAction.create({
    data: {
      id: i.dispatchAction,
      workspaceId: i.workspace,
      conversationId: i.dispatchConversation,
      userId: i.user,
      clientId: i.client,
      kind: "comment",
      payload: json({ taskId: i.task, body: m(side, "dispatch-comment"), card: { title: m(side, "dispatch-card"), lines: [] } }),
    },
  });
  // Dispatch memory (§173): a note only its owner may read or delete.
  await db.dispatchMemory.create({
    data: { id: i.dispatchMemory, workspaceId: i.workspace, userId: i.user, text: m(side, "dispatch-memory") },
  });
  // Dispatch's library (§245): an uploaded file and one passage of it, Super Admins' to manage.
  await db.libraryFile.create({
    data: {
      id: i.libraryFile,
      workspaceId: i.workspace,
      title: m(side, "library-title"),
      fileName: `iso-${side}-notes.txt`,
      kind: "text",
      mimeType: "text/plain",
      sizeBytes: 32,
      file: Buffer.from(m(side, "library-bytes")),
      text: m(side, "library-text"),
      charCount: 32,
      status: "ready",
      uploadedById: i.user,
    },
  });
  await db.libraryPassage.create({ data: { fileId: i.libraryFile, workspaceId: i.workspace, position: 0, text: m(side, "library-passage") } });
  // A rated Dispatch answer (§304): a copy shared with that business's Super Admins only.
  await db.dispatchAnswerRating.create({
    data: {
      id: i.dispatchRating,
      workspaceId: i.workspace,
      userId: i.user,
      conversationId: i.dispatchConversation,
      turn: 0,
      clientId: i.client,
      rating: "down",
      comment: m(side, "rating-comment"),
      question: m(side, "rating-question"),
      answer: m(side, "rating-answer"),
      used: json({ tools: [], library: [i.libraryFile] }),
    },
  });
  // Tune Dispatch (§305): a business's draft and its test questions are its own.
  await db.dispatchTuningVersion.create({
    data: { id: i.dispatchTuning, workspaceId: i.workspace, status: "draft", version: 0, config: json({ rules: { custom: [m(side, "tuning-rule")] } }) },
  });
  await db.dispatchTestQuestion.create({ data: { id: i.dispatchTest, workspaceId: i.workspace, question: m(side, "test-question"), clientId: i.client, mustInclude: [] } });
  // §307: keyed by the approved answer's id, so a leak would show this marker in the reply.
  await db.dispatchApprovedUse.create({ data: { workspaceId: i.workspace, approvedId: m(side, "approved-use") } });
}

/** Everything a write could change, read back as one string. A difference means a route wrote. */
export async function snapshotSide(db: PrismaClient, side: Side): Promise<string> {
  const i = IDS[side];
  const ws = { workspaceId: i.workspace };
  const parts = await Promise.all([
    db.workspace.findUnique({ where: { id: i.workspace } }),
    db.workspaceMember.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.workspaceClient.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.task.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.taskComment.findMany({ where: { taskId: i.task }, orderBy: { id: "asc" } }),
    db.featureBlock.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.milestone.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.document.findMany({
      where: ws,
      orderBy: { id: "asc" },
      include: {
        sections: { orderBy: { id: "asc" } },
        comments: { orderBy: { id: "asc" } },
        versions: { orderBy: { id: "asc" } },
        signatureRequests: { orderBy: { id: "asc" } },
      },
    }),
    db.pulseScan.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.pulseMonitor.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.pulseJourney.findMany({ where: ws, orderBy: { id: "asc" }, include: { runs: { orderBy: { id: "asc" } } } }),
    db.supportClient.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.supportConversation.findMany({ where: { clientId: i.supportClient }, orderBy: { id: "asc" } }),
    db.supportTicket.findMany({ where: { clientId: i.supportClient }, orderBy: { id: "asc" } }),
    db.clientWiki.findMany({ where: { clientId: i.client } }),
    db.wikiSheet.findMany({ where: { wikiId: i.wiki }, orderBy: { id: "asc" }, include: { rows: { orderBy: { id: "asc" } } } }),
    db.clientWikiIntakeItem.findMany({ where: { wikiId: i.wiki }, orderBy: { id: "asc" } }),
    db.wikiMonitor.findMany({ where: { wikiId: i.wiki }, orderBy: { id: "asc" } }),
    db.wikiMonitorIncident.findMany({ where: { wikiId: i.wiki }, orderBy: { id: "asc" }, include: { updates: { orderBy: { id: "asc" } } } }),
    db.wikiDocument.findMany({ where: { wikiId: i.wiki }, orderBy: { id: "asc" } }),
    db.clientChangelogEntry.findMany({ where: { wikiId: i.wiki }, orderBy: { id: "asc" } }),
    db.clientPlatform.findMany({ where: { clientId: i.client }, orderBy: { id: "asc" }, include: { logins: { orderBy: { id: "asc" } } } }),
    db.clientDesign.findMany({ where: { clientId: i.client }, orderBy: { id: "asc" } }),
    db.clientDocumentLink.findMany({ where: { clientId: i.client }, orderBy: { id: "asc" } }),
    db.clientCourseRequest.findMany({ where: { wikiId: i.wiki }, orderBy: { id: "asc" } }),
    db.meeting.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.clientFact.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.osUpload.findMany({ where: ws, orderBy: { id: "asc" }, include: { segments: { orderBy: { id: "asc" } } } }),
    db.candidate.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.staffDocument.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.devSignalAssessment.findMany({ where: ws, orderBy: { id: "asc" }, include: { stageResults: { orderBy: { id: "asc" } }, dataRequests: { orderBy: { id: "asc" } }, outcomeLinks: { orderBy: { id: "asc" } } } }),
    db.placement.findMany({ where: { candidateId: i.candidate }, orderBy: { id: "asc" } }),
    db.rateCardPerson.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.leaveRequest.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.expense.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.absence.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.handbookArticle.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.contentSnippet.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.study.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.clientOnboarding.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.deskReminder.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.teamMessage.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.leadAction.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.project.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.clientRelease.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.integrationConnection.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.integrationReview.findMany({ where: { connection: ws }, orderBy: { id: "asc" } }),
    db.wikiWeeklyUpdate.findMany({ where: { wikiId: i.wiki }, orderBy: { id: "asc" } }),
    db.wikiCodeModule.findMany({
      where: { wikiId: i.wiki },
      orderBy: { id: "asc" },
      include: {
        versions: { orderBy: { id: "asc" }, include: { files: { orderBy: { id: "asc" } } } },
        variants: { orderBy: { id: "asc" } },
        events: { orderBy: { id: "asc" } },
      },
    }),
    db.workspaceInvite.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.dispatchConversation.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.dispatchMessage.findMany({ where: { conversationId: i.dispatchConversation }, orderBy: { id: "asc" } }),
    db.dispatchAction.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.dispatchMemory.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.libraryFile.findMany({ where: ws, orderBy: { id: "asc" }, omit: { file: true } }),
    db.libraryPassage.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.dispatchAnswerRating.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.dispatchTuningVersion.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.dispatchTestQuestion.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.dispatchApprovedUse.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.clientWikiIntakeComment.findMany({ where: { intakeItem: { wikiId: i.wiki } }, orderBy: { id: "asc" } }),
    db.wikiTextPage.findMany({ where: { wikiId: i.wiki }, orderBy: { id: "asc" } }),
    db.commitment.findMany({ where: ws, orderBy: { id: "asc" } }),
    db.notification.findMany({ where: { userId: i.user }, orderBy: { id: "asc" } }),
    // Rows anywhere that point INTO this business (§369): another business's meeting moved onto
    // our client, its task assigned to our user, its wiki linked to our client. Nothing of ours
    // changed, but our client page or our people would now show their work.
    db.meeting.findMany({ where: { clientId: i.client, NOT: ws }, orderBy: { id: "asc" } }),
    db.task.findMany({ where: { OR: [{ clientId: i.client }, { assignees: { some: { id: i.user } } }, { assigneeId: i.user }], NOT: ws }, orderBy: { id: "asc" } }),
    db.document.findMany({ where: { clientId: i.client, NOT: ws }, orderBy: { id: "asc" }, omit: { pressDoc: true } }),
    db.clientWikiLink.findMany({ where: { OR: [{ wikiId: i.wiki }, { linkedClientId: i.client }] }, orderBy: { id: "asc" } }),
    db.meetingActionItem.findMany({ where: { taskId: i.task, meeting: { NOT: ws } }, orderBy: { id: "asc" } }),
  ]);
  return JSON.stringify(parts, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
}

/** Empty every table, so a reseed starts from nothing. */
export async function truncateAll(db: PrismaClient) {
  const rows = await db.$queryRawUnsafe<{ tablename: string }[]>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
  );
  if (rows.length === 0) return;
  await db.$executeRawUnsafe(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(", ")} CASCADE`);
}

export async function seedBoth(db: PrismaClient) {
  await truncateAll(db);
  await seedSide(db, "a");
  await seedSide(db, "b");
}
