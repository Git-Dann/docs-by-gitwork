/**
 * Every API handler is accounted for: it asserts authority itself, or it hands the caller to
 * a server function on GATED_CALLEES, or it is listed below with the reason it needs neither.
 *
 * ⚠️ "Hands the caller on" is no longer enough by itself (§435). The rule used to be "resolves
 * the caller and passes it to some server function", which counted the hand-off and never looked
 * at whether the function checked anything: 226 handlers passed that way, and ~20 of them reached
 * a function that only scoped to the workspace. Now the function has to be on GATED_CALLEES, the
 * route has to import it from the file the entry names, and a test below reads that function's
 * own source and fails unless it asserts authority (or calls another listed function that does).
 * So the allow-list can't vouch for a function that doesn't gate.
 *
 * CLAUDE.md §57.6 item 2 has recorded "routes that know who you are and never ask what you may
 * do" since October. §135 fixed 37 writes under /api/clients/[slug]; §42.16 fixed eleven in
 * Care. This is the gate that stops the rest growing back.
 *
 * ⚠️ SCOPING IS NOT AUTHORITY, and keeping them apart is the whole point. `workspaceIdForRequest`
 * answers *whose data*; it never answers *may you*. Fold the two together and
 * /api/retention/purge reads as gated — it resolves a caller, checks a role and returns 403 —
 * while deleting another business's cold archives by id. That is exactly how it hid.
 *
 * ⚠️ The accept-list must EXCLUDE the throughput asserts (assertWithinRateLimit,
 * assertBoardWriteRate, assertValidTurnstileToken, assertScannableUrl …). They match
 * /assert\w+\(/ and assert validity, never authority.
 *
 * ⚠️ Assert per handler, never per file: plenty of route files export more than one, so a
 * file-level grep lets a gated POST vouch for an ungated GET.
 */
import { describe, expect, it } from "vitest";

import { handlers, preamble, readSource, routeFiles, sawFiles } from "@/testing/source";

const API = "src/app/api";

/** Answers WHO the caller is. Never, on its own, what they may do. */
const IDENTITY =
  /\b(requireAuthedUser|requireAuthedUserOrDefault|getRequestUser|getEffectiveUserOrNull|requestActor|resolveMcpActor|commitmentsUser|getUserGoogleAuth)\s*\(|\bawait auth\(\)/;

/** Answers WHAT they may do. */
const AUTHORITY =
  /\b(assertCan|assertAtLeast\w+|assertSuperAdmin\w*|assertInternal|assertCanApprove\w+|assertCanPublish\w+|requireTeamAdmin|requirePlatformAdmin\w*|requireSupport\w+|requireDocumentInWorkspace|requireRowOf\w+|assertClient\w+|requireClientIdForSlug|requireWorkspaceClientInWorkspace|requireScanAccess|assertPulseScanAccess|assertMonitorWriter|resolveInternal\w+|resolveBoardWriter|resolveLaunchpadWriter|resolveCourseRequestAccess|resolveChangelogApprover|resolveWikiAccessUser|resolveWikiDriveAccess|requireForgeImporter|requireIntegrationAdmin|assertEntryInWiki|assertCron|assertMcpEnabled|can[A-Z]\w+|profileAccess)\s*\(/;

/**
 * Narrows to a workspace or a client. Necessary, never sufficient — listed only so the
 * failure message can tell "scoped but ungated" from "nothing at all".
 */
const SCOPE = /\b(workspaceIdForRequest|requestWorkspaceId|clientIdForSlug|docsWorkspaceId)\s*\(/;

/**
 * `isAtLeast(user.role, "ADMIN")` IS authority — but only on a user the request just read
 * from the database. On `session.user.role` it is the role the token was minted with, which
 * is §88's defect and is what let a demoted Super Admin keep /api/roles/permissions.
 *
 * ⚠️ So this is deliberately anchored on `user.` / `actor.`, never on `session.`, and it only
 * counts when the handler also resolves an identity. A regex that accepted plain `isAtLeast(`
 * would have called every one of those routes gated.
 */
const ROLE_ON_DB_USER = /\b(isAtLeast|isSuperAdmin)\s*\(\s*(user|actor|caller)[.)]/;

/** Calls that are plumbing, not a server module reached with the caller's authority. */
const PLUMBING =
  /^(apiOk|apiError|fromError|NextResponse|Response|JSON|Number|String|Boolean|Array|Object|Date|Math|console|parse\w*|safeParse|trim|slice|split|replace|toLowerCase|toUpperCase|toISOString|toLocaleDateString|test|map|filter|join|push|includes|startsWith|endsWith|get|set|has|from|keys|values|entries|stringify|now|error|warn|log|json|text|formData|headers|searchParams|Uint8Array|Buffer|URL|URLSearchParams|redirect|Promise|all|allSettled|catch|then|toString|concat|find|some|every|sort|reduce|forEach|match|encodeURIComponent|decodeURIComponent|isFinite|round|after|revalidateTag|revalidatePath|cookies|clientIpFrom|assert\w+|require\w+|resolve\w+|get[A-Z]\w*Auth|auth|commitmentsUser|workspaceIdForRequest|requestWorkspaceId|requestActor|getEffectiveUserOrNull|getRequestUser|ensureBaseRecords|isPlatformAdminUserId)$/;

/** The caller, or something derived from them, reached this call. */
const CARRIES_CALLER =
  /\buser\b|\bactor\b|\bworkspaceId\b|\bwsId\b|\bcaller\b|requireAuthedUser|commitmentsUser|getEffectiveUserOrNull|getRequestUser|requestActor/;

type Handler = { key: string; file: string; method: string; body: string; src: string };

function allHandlers(): Handler[] {
  const out: Handler[] = [];
  for (const f of routeFiles(API)) {
    const rel = f.slice(f.indexOf(API) + API.length + 1);
    const src = readSource(f);
    // A guard can live at module scope (a local `resolveClientId` helper above the exports).
    const pre = preamble(src);
    for (const h of handlers(src)) {
      const body = AUTHORITY.test(pre) || IDENTITY.test(pre) ? `${h.body}\n${pre}` : h.body;
      out.push({ key: `${h.method} ${rel}`, file: rel, method: h.method, body, src });
    }
  }
  return out;
}

function unscopedCalls(body: string): string[] {
  const bare: string[] = [];
  const re = /\bawait\s+([a-z][A-Za-z0-9_]*)\s*\(([^)]{0,160})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const [, fn, args] = m;
    if (PLUMBING.test(fn)) continue;
    if (!CARRIES_CALLER.test(args)) bare.push(fn);
  }
  return [...new Set(bare)];
}


/**
 * Server functions verified to assert authority themselves: a permission, a role read from the
 * database, or a client-scope check. Workspace scoping alone never qualifies (see the header).
 *
 * The key is the function's name; when two files export the same name, the second gets a
 * `@tag` suffix (`updateDocument@hr`), and the route's import decides which one it called.
 * Non-exported helpers are listed too when they are the link that carries the check, so the
 * source test below can follow a chain (`listAccessLog` → `loadRecord` → `accessFor`).
 *
 * ⚠️ Each `why` names the check and what it refuses — never what the function does.
 */
const GATED_CALLEES: Record<string, { file: string; why: string }> = {
  journeyScope: {
    file: "src/server/pulse-journeys/store.ts",
    why: "the scan rule: everyone's journeys if you see every client, else your clients' or your own. Every store read takes the scope and answers not found outside it",
  },
  "deleteAbsence": { file: "src/server/absences.ts", why: "Starts with assertCanApproveBackstage(): only a Backstage approver of the caller's own workspace marks, ends or deletes someone's absence." },
  "endAbsenceCover": { file: "src/server/absences.ts", why: "Starts with assertCanApproveBackstage(): only a Backstage approver of the caller's own workspace marks, ends or deletes someone's absence." },
  "markAbsence": { file: "src/server/absences.ts", why: "Starts with assertCanApproveBackstage(): only a Backstage approver of the caller's own workspace marks, ends or deletes someone's absence." },
  "approveLeaveRequest": { file: "src/server/backstage.ts", why: "canApproveBackstage() decides the reach: a member reaches only their own leave; anyone else's, or the team's, needs approver rights (ForbiddenError otherwise)." },
  "attachReceipt": { file: "src/server/backstage.ts", why: "canManageExpenses() decides the reach: a member touches only their own expenses; anyone else's, and review, needs the expenses permission (ForbiddenError otherwise)." },
  "cancelLeaveRequest": { file: "src/server/backstage.ts", why: "canApproveBackstage() decides the reach: a member reaches only their own leave; anyone else's, or the team's, needs approver rights (ForbiddenError otherwise)." },
  "createExpense": { file: "src/server/backstage.ts", why: "canManageExpenses() decides the reach: a member touches only their own expenses; anyone else's, and review, needs the expenses permission (ForbiddenError otherwise)." },
  "createLeaveRequest": { file: "src/server/backstage.ts", why: "canApproveBackstage() decides the reach: a member reaches only their own leave; anyone else's, or the team's, needs approver rights (ForbiddenError otherwise)." },
  "deleteExpense": { file: "src/server/backstage.ts", why: "canManageExpenses() decides the reach: a member touches only their own expenses; anyone else's, and review, needs the expenses permission (ForbiddenError otherwise)." },
  "getExpense": { file: "src/server/backstage.ts", why: "canManageExpenses() decides the reach: a member touches only their own expenses; anyone else's, and review, needs the expenses permission (ForbiddenError otherwise)." },
  "getLeaveAllowance": { file: "src/server/backstage.ts", why: "canApproveBackstage() decides the reach: a member reaches only their own leave; anyone else's, or the team's, needs approver rights (ForbiddenError otherwise)." },
  "getLeaveRequest": { file: "src/server/backstage.ts", why: "canApproveBackstage() decides the reach: a member reaches only their own leave; anyone else's, or the team's, needs approver rights (ForbiddenError otherwise)." },
  "getReceiptBytes": { file: "src/server/backstage.ts", why: "canManageExpenses() decides the reach: a member touches only their own expenses; anyone else's, and review, needs the expenses permission (ForbiddenError otherwise)." },
  "listExpenses": { file: "src/server/backstage.ts", why: "canManageExpenses() decides the reach: a member touches only their own expenses; anyone else's, and review, needs the expenses permission (ForbiddenError otherwise)." },
  "listLeaveRequests": { file: "src/server/backstage.ts", why: "canApproveBackstage() decides the reach: a member reaches only their own leave; anyone else's, or the team's, needs approver rights (ForbiddenError otherwise)." },
  "rejectLeaveRequest": { file: "src/server/backstage.ts", why: "canApproveBackstage() decides the reach: a member reaches only their own leave; anyone else's, or the team's, needs approver rights (ForbiddenError otherwise)." },
  "reviewExpense": { file: "src/server/backstage.ts", why: "canManageExpenses() decides the reach: a member touches only their own expenses; anyone else's, and review, needs the expenses permission (ForbiddenError otherwise)." },
  "setBackstageApprover": { file: "src/server/backstage.ts", why: "Throws unless an isAtLeast/isSuperAdmin check on the caller's database-read role says Admin or above, before any member row is read." },
  "setLeaveAllowanceDays": { file: "src/server/backstage.ts", why: "canSetLeaveAllowance(): only an approver or HR who looks after that person may change their allowance, else ForbiddenError." },
  "updateExpense": { file: "src/server/backstage.ts", why: "canManageExpenses() decides the reach: a member touches only their own expenses; anyone else's, and review, needs the expenses permission (ForbiddenError otherwise)." },
  "updateLeaveRequest": { file: "src/server/backstage.ts", why: "canApproveBackstage() decides the reach: a member reaches only their own leave; anyone else's, or the team's, needs approver rights (ForbiddenError otherwise)." },
  "getBoardColumns": { file: "src/server/board-columns.ts", why: "Goes through loadClient(), which runs assertClientInScope: only someone who can work on that client reads or rewrites its columns." },
  "loadClient": { file: "src/server/board-columns.ts", why: "assertClientInScope on the client named by slug, so a developer off that client is refused before its board is read." },
  "setBoardColumns": { file: "src/server/board-columns.ts", why: "Goes through loadClient(), which runs assertClientInScope: only someone who can work on that client reads or rewrites its columns." },
  "listAssignmentsForMember": { file: "src/server/client-assignments.ts", why: "Throws unless an isAtLeast/isSuperAdmin check on the caller's database-read role says Admin: only an Admin reads or sets who is on which client." },
  "setAssignments": { file: "src/server/client-assignments.ts", why: "Throws unless an isAtLeast/isSuperAdmin check on the caller's database-read role says Admin: only an Admin reads or sets who is on which client." },
  "loadClientSummaryBoard": { file: "src/server/client-summary.ts", why: "Drops every client the caller is not assigned to unless canSeeAllClients, and blanks money without canViewClientFinancials() (§430)." },
  "dismissActiveBroadcast": { file: "src/server/desk.ts", why: "assertAtLeastAdmin(): only an Admin posts or takes down the banner every member of the business sees." },
  "getMyDeskSlack": { file: "src/server/desk.ts", why: "canSeeAllClients() decides whether the caller sees every client's channels or only those of the clients they are assigned to." },
  "getMyMentions": { file: "src/server/desk.ts", why: "canSeeAllClients() decides whether the caller sees every client's channels or only those of the clients they are assigned to." },
  "postBroadcast": { file: "src/server/desk.ts", why: "assertAtLeastAdmin(): only an Admin posts or takes down the banner every member of the business sees." },
  "assertAssistantAvailable": { file: "src/server/dispatch/assistant/access-gate.ts", why: "assistantAvailable() is the Dispatch switch for this person; the assert form throws DispatchAccessError when it says no." },
  "assistantAvailable": { file: "src/server/dispatch/assistant/access-gate.ts", why: "canUseDispatch() is the Dispatch switch for this person; the assert form throws DispatchAccessError when it says no." },
  "decideAction": { file: "src/server/dispatch/assistant/actions.ts", why: "Reaches the action only through execute(), which builds the caller's Dispatch scope and refuses anyone Dispatch is off for." },
  "execute": { file: "src/server/dispatch/assistant/actions.ts", why: "Reaches the action only through openScope(), which builds the caller's Dispatch scope and refuses anyone Dispatch is off for." },
  "getDispatchBrief": { file: "src/server/dispatch/assistant/brief.ts", why: "Builds the brief inside openScope(), which refuses anyone Dispatch is off for and limits clients to the caller's own." },
  "draftReadiness": { file: "src/server/dispatch/assistant/draft.ts", why: "assistantAvailable() refuses anyone Dispatch is off for before a draft is read or an AI call is made." },
  "draftTaskField": { file: "src/server/dispatch/assistant/draft.ts", why: "assertAssistantAvailable() refuses anyone Dispatch is off for before a draft is read or an AI call is made." },
  "openScope": { file: "src/server/dispatch/assistant/scope.ts", why: "Refuses with DispatchAccessError unless canUseDispatch(); every tool then re-checks the client against the scope it builds." },
  "loadDocumentForViewer": { file: "src/server/documents-load.ts", why: "documentForViewerWhere (workspace + visibility), then allowedDocTypesForUser (a developer never opens an admin type), then canViewCosts() blanks costs (§430)." },
  "updateDocument": { file: "src/server/documents.ts", why: "assertCan(actor, canManageDocs) before the write, then only a document the actor can see (§279)." },
  "deleteDocument": { file: "src/server/documents/delete.ts", why: "assertCan(user, canManageDocs), then canManageDocumentAccess: only the owner or an admin deletes a document (§279)." },
  "createFeatureBlock": { file: "src/server/feature-blocks.ts", why: "assertClientInScope() on the block's client: only someone who can work on that client reads or changes its categories." },
  "deleteFeatureBlock": { file: "src/server/feature-blocks.ts", why: "assertClientInScope() on the block's client: only someone who can work on that client reads or changes its categories." },
  "listFeatureBlocks": { file: "src/server/feature-blocks.ts", why: "assertClientInScope() on the block's client: only someone who can work on that client reads or changes its categories." },
  "updateFeatureBlock": { file: "src/server/feature-blocks.ts", why: "assertClientInScope() on the block's client: only someone who can work on that client reads or changes its categories." },
  "createAutomationOnboardingLink": { file: "src/server/foundry-automation.ts", why: "assertCan(), which throws for anyone without the Docs or Portal permission the workflow writes through." },
  "draftProposalFromMeeting": { file: "src/server/foundry-automation.ts", why: "assertCan(), which throws for anyone without the Docs or Portal permission the workflow writes through." },
  "getFoundryAutomation": { file: "src/server/foundry-automation.ts", why: "assertCan(), which throws for anyone without the Docs or Portal permission the workflow writes through." },
  "previewProjectPlanFromProposal": { file: "src/server/foundry-automation.ts", why: "resolveProjectPlanSource(), which throws for anyone without the Docs or Portal permission the workflow writes through." },
  "previewProposalDraftFromMeeting": { file: "src/server/foundry-automation.ts", why: "assertCan(), which throws for anyone without the Docs or Portal permission the workflow writes through." },
  "resolveProjectPlanSource": { file: "src/server/foundry-automation.ts", why: "assertCan(), which throws for anyone without the Docs or Portal permission the workflow writes through." },
  "seedProjectPlanFromProposal": { file: "src/server/foundry-automation.ts", why: "previewProjectPlanFromProposal(), which throws for anyone without the Docs or Portal permission the workflow writes through." },
  "updateAutomationNudge": { file: "src/server/foundry-automation.ts", why: "assertCan(), which throws for anyone without the Docs or Portal permission the workflow writes through." },
  "globalSearch": { file: "src/server/global-search.ts", why: "canSeeAllClients() narrows every client hit to the caller's assigned clients, and other sources are gated by their own can* checks." },
  "setGuidelineOverrides": { file: "src/server/guidelines.ts", why: "assertAtLeastAdmin() before the workspace's guideline overrides are rewritten; reading them is member-wide." },
  "addHandoverItem": { file: "src/server/handover.ts", why: "assertAtLeastAdmin() on entry: Code Handover is Admin-and-above work, so a member gets 403 before any handover row is read." },
  "createHandover": { file: "src/server/handover.ts", why: "assertAtLeastAdmin() on entry: Code Handover is Admin-and-above work, so a member gets 403 before any handover row is read." },
  "deleteHandover": { file: "src/server/handover.ts", why: "assertAtLeastAdmin() on entry: Code Handover is Admin-and-above work, so a member gets 403 before any handover row is read." },
  "deleteHandoverItem": { file: "src/server/handover.ts", why: "assertAtLeastAdmin() on entry: Code Handover is Admin-and-above work, so a member gets 403 before any handover row is read." },
  "getHandover": { file: "src/server/handover.ts", why: "assertAtLeastAdmin() on entry: Code Handover is Admin-and-above work, so a member gets 403 before any handover row is read." },
  "listHandovers": { file: "src/server/handover.ts", why: "assertAtLeastAdmin() on entry: Code Handover is Admin-and-above work, so a member gets 403 before any handover row is read." },
  "updateHandover": { file: "src/server/handover.ts", why: "assertAtLeastAdmin() on entry: Code Handover is Admin-and-above work, so a member gets 403 before any handover row is read." },
  "updateHandoverItem": { file: "src/server/handover.ts", why: "assertAtLeastAdmin() on entry: Code Handover is Admin-and-above work, so a member gets 403 before any handover row is read." },
  "getMyHelpThread": { file: "src/server/help/requests.ts", why: "Goes through requestForCaller(), which limits the caller to their own requests unless they are an Admin of the business." },
  "listMyHelpRequests": { file: "src/server/help/requests.ts", why: "Goes through seesAll(), which limits the caller to their own requests unless they are an Admin of the business." },
  "replyAsBusiness": { file: "src/server/help/requests.ts", why: "Goes through requestForCaller(), which limits the caller to their own requests unless they are an Admin of the business." },
  "requestForCaller": { file: "src/server/help/requests.ts", why: "Goes through seesAll(), which limits the caller to their own requests unless they are an Admin of the business." },
  "seesAll": { file: "src/server/help/requests.ts", why: "an isAtLeast/isSuperAdmin check on the caller's database-read role: an Admin sees the business's help requests, anyone else only their own." },
  "getHrOverview": { file: "src/server/hr/activity.ts", why: "canManageHr(): staff activity and the HR overview answer only someone with Staff or HR rights." },
  "getStaffActivity": { file: "src/server/hr/activity.ts", why: "canViewStaff(): staff activity and the HR overview answer only someone with Staff or HR rights." },
  "addDocumentFile": { file: "src/server/hr/documents.ts", why: "canUploadType(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "addDocumentLink": { file: "src/server/hr/documents.ts", why: "context(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "context": { file: "src/server/hr/documents.ts", why: "canViewStaff(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "deleteDocument@hr": { file: "src/server/hr/documents.ts", why: "loadDocument(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "getDocumentSettings": { file: "src/server/hr/documents.ts", why: "canManageHr(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "listDocuments": { file: "src/server/hr/documents.ts", why: "canSeeDocument(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "loadDocument": { file: "src/server/hr/documents.ts", why: "canSeeDocument(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "openDocument": { file: "src/server/hr/documents.ts", why: "loadDocument(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "replaceDocumentFile": { file: "src/server/hr/documents.ts", why: "loadDocument(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "requestDocument": { file: "src/server/hr/documents.ts", why: "context(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "retryDriveCopy": { file: "src/server/hr/documents.ts", why: "loadDocument(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "updateDocument@hr": { file: "src/server/hr/documents.ts", why: "loadDocument(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "updateDocumentSettings": { file: "src/server/hr/documents.ts", why: "canManageHr(): an HR document is reached only by HR, or by its own person for the types they may see or upload." },
  "accessFor": { file: "src/server/hr/profile.ts", why: "profileAccess() works out what this caller may see of this record (directory, employment, sensitive) from their own permissions." },
  "deleteRecord": { file: "src/server/hr/profile.ts", why: "loadRecord() decides what the caller may see of a staff record before any field is returned or changed." },
  "getSensitive": { file: "src/server/hr/profile.ts", why: "loadRecord() decides what the caller may see of a staff record before any field is returned or changed." },
  "getStaffProfile": { file: "src/server/hr/profile.ts", why: "canEditPublicPage() decides what the caller may see of a staff record before any field is returned or changed." },
  "listAccessLog": { file: "src/server/hr/profile.ts", why: "loadRecord() decides what the caller may see of a staff record before any field is returned or changed." },
  "loadRecord": { file: "src/server/hr/profile.ts", why: "Loads the record and its access through accessFor(); callers then refuse when the access they need is false." },
  "mergeRecords": { file: "src/server/hr/profile.ts", why: "canMergeRecords() decides what the caller may see of a staff record before any field is returned or changed." },
  "setRecordArchived": { file: "src/server/hr/profile.ts", why: "loadRecord() decides what the caller may see of a staff record before any field is returned or changed." },
  "updateEmployment": { file: "src/server/hr/profile.ts", why: "loadRecord() decides what the caller may see of a staff record before any field is returned or changed." },
  "updateSensitive": { file: "src/server/hr/profile.ts", why: "loadRecord() decides what the caller may see of a staff record before any field is returned or changed." },
  "listConnectionsForWorkspace": { file: "src/server/mcp/admin.ts", why: "assertSuperAdmin(): MCP connections and the MCP switch are Super Admin settings, refused before anything is read." },
  "revokeConnectionByAdmin": { file: "src/server/mcp/admin.ts", why: "assertSuperAdmin(): MCP connections and the MCP switch are Super Admin settings, refused before anything is read." },
  "setMcpEnabled": { file: "src/server/mcp/admin.ts", why: "assertSuperAdmin(): MCP connections and the MCP switch are Super Admin settings, refused before anything is read." },
  "createMilestone": { file: "src/server/milestones.ts", why: "assertClientInScope() on the milestone's client: only someone who can work on that client reads or changes its milestones." },
  "deleteMilestone": { file: "src/server/milestones.ts", why: "assertClientInScope() on the milestone's client: only someone who can work on that client reads or changes its milestones." },
  "listMilestones": { file: "src/server/milestones.ts", why: "assertClientInScope() on the milestone's client: only someone who can work on that client reads or changes its milestones." },
  "updateMilestone": { file: "src/server/milestones.ts", why: "assertClientInScope() on the milestone's client: only someone who can work on that client reads or changes its milestones." },
  "loadNeedsYou": { file: "src/server/needs-you.ts", why: "canSeeAllClients() decides whether the inbox covers every client or only the caller's assigned ones; the rest is the caller's own." },
  "editableRecord": { file: "src/server/public-profile.ts", why: "canEditPublicPage(): only someone who may edit that person's public page reads or saves it." },
  "getPublicProfileForRecord": { file: "src/server/public-profile.ts", why: "editableRecord(): only someone who may edit that person's public page reads or saves it." },
  "savePublicProfileForRecord": { file: "src/server/public-profile.ts", why: "editableRecord(): only someone who may edit that person's public page reads or saves it." },
  "createRelease": { file: "src/server/releases.ts", why: "assertClientInScope() on the release's client: only someone who can work on that client reads or changes its releases." },
  "deleteRelease": { file: "src/server/releases.ts", why: "Loads the release through findOwnRelease(), which runs assertClientInScope on its client before any change." },
  "findOwnRelease": { file: "src/server/releases.ts", why: "assertClientInScope() on the release's client: only someone who can work on that client reads or changes its releases." },
  "getReleasesUseChangelog": { file: "src/server/releases.ts", why: "assertClientInScope() on the release's client: only someone who can work on that client reads or changes its releases." },
  "listReleases": { file: "src/server/releases.ts", why: "assertClientInScope() on the release's client: only someone who can work on that client reads or changes its releases." },
  "setReleasesUseChangelog": { file: "src/server/releases.ts", why: "assertClientInScope() on the release's client: only someone who can work on that client reads or changes its releases." },
  "updateRelease": { file: "src/server/releases.ts", why: "Loads the release through findOwnRelease(), which runs assertClientInScope on its client before any change." },
  "getPurgeAttention": { file: "src/server/retention/purge.ts", why: "canReviewPurges() or an empty answer: only someone who may review purges learns what is waiting to be deleted." },
  "broadcastUpdate": { file: "src/server/slack-updates.ts", why: "assertCanPublishTaskRollup() before anything is posted to a client's Slack channel." },
  "pushProjectUpdate": { file: "src/server/slack-updates.ts", why: "assertClientInScope() before anything is posted to a client's Slack channel." },
  "assertStudio": { file: "src/server/studio-brand.ts", why: "Throws unless canUseStudio(): the Studio module permission, granted per person." },
  "saveStudioFilesToDrive": { file: "src/server/studio-drive.ts", why: "canUseStudio(): Studio is a module permission, refused before anything is sent to Drive." },
  "createStudioTemplate": { file: "src/server/studio-templates.ts", why: "assertStudio(): every Studio template call checks the Studio permission first." },
  "deleteStudioTemplate": { file: "src/server/studio-templates.ts", why: "assertStudio(): every Studio template call checks the Studio permission first." },
  "listStudioTemplates": { file: "src/server/studio-templates.ts", why: "assertStudio(): every Studio template call checks the Studio permission first." },
  "renameStudioTemplate": { file: "src/server/studio-templates.ts", why: "assertStudio(): every Studio template call checks the Studio permission first." },
  "assertBusinessSuperAdmin": { file: "src/server/support-access/grants.ts", why: "Refuses support itself, anyone previewing, and anyone but a Super Admin (an isAtLeast/isSuperAdmin check on the caller's database-read role), and never Gitwork." },
  "grantSupportAccess": { file: "src/server/support-access/grants.ts", why: "assertBusinessSuperAdmin(): only a Super Admin of the business, never support or a preview, gives or takes back support access." },
  "revokeSupportAccess": { file: "src/server/support-access/grants.ts", why: "assertBusinessSuperAdmin(): only a Super Admin of the business, never support or a preview, gives or takes back support access." },
  "getMyDay": { file: "src/server/tasks-standup.ts", why: "Reads tasks only through listTasks(), which runs assertClientInScope, and posts only the caller's own day." },
  "getRollupRoster": { file: "src/server/tasks-standup.ts", why: "assertCanPublishTaskRollup(): only a lead who may publish roll-ups previews or posts them." },
  "previewDailyUpdates": { file: "src/server/tasks-standup.ts", why: "assertCanPublishTaskRollup(): only a lead who may publish roll-ups previews or posts them." },
  "publishDailyUpdates": { file: "src/server/tasks-standup.ts", why: "assertCanPublishTaskRollup(): only a lead who may publish roll-ups previews or posts them." },
  "publishRollup": { file: "src/server/tasks-standup.ts", why: "assertCanPublishTaskRollup(): only a lead who may publish roll-ups previews or posts them." },
  "pushDailyUpdate": { file: "src/server/tasks-standup.ts", why: "Reads tasks only through listTasks(), which runs assertClientInScope, and posts only the caller's own day." },
  "addTaskAttachment": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "cardFor": { file: "src/server/integrations/cards.ts", why: "Finds the task in the caller's own workspace, then assertClientAccess(): a developer reaches only cards on clients they are assigned to." },
  "cardIntegration": { file: "src/server/integrations/cards.ts", why: "Starts with cardFor(), which runs assertClientAccess() on the card's client before any link or connection is read." },
  "addTaskComment": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "batchCreateTasks": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "batchDeleteTasks": { file: "src/server/tasks.ts", why: "loadTasksInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "batchUpdateTasks": { file: "src/server/tasks.ts", why: "loadTasksInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "clientScopeWhere": { file: "src/server/tasks.ts", why: "canSeeAllClients(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "createTask": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "deleteTask": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "deleteTaskAttachment": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "getClientTaskSummary": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "getTask": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "getTaskAttachmentBytes": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "getTaskAttention": { file: "src/server/tasks.ts", why: "clientScopeWhere(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "getWorkspaceTaskCounts": { file: "src/server/tasks.ts", why: "clientScopeWhere(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "listCardLinks": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "listTaskComments": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "listTasks": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "loadTasksInScope": { file: "src/server/tasks.ts", why: "canSeeAllClients(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "moveTask": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "updateTask": { file: "src/server/tasks.ts", why: "assertClientInScope(): a developer reaches only tasks on clients they are assigned to, refused before any row is read." },
  "listSentTeamMessages": { file: "src/server/team-messages.ts", why: "assertAtLeastAdmin(): only an Admin sends a team message or reads the sent list with its receipts." },
  "sendTeamMessage": { file: "src/server/team-messages.ts", why: "assertAtLeastAdmin(): only an Admin sends a team message or reads the sent list with its receipts." },
  "listTaskFeedbackForTeam": { file: "src/server/wiki-board.ts", why: "assertClientInScope() on the task's client before the client's feedback is read or answered." },
  "replyToTaskFeedback": { file: "src/server/wiki-board.ts", why: "assertClientInScope() on the task's client before the client's feedback is read or answered." },
};

/** Strip the `@tag` that disambiguates two functions with one name. */
const calleeName = (key: string): string => key.split("@")[0];

/** `@/server/x` → `src/server/x`, and the files that path can mean. */
function moduleFiles(spec: string): string[] {
  if (!spec.startsWith("@/")) return [];
  const base = `src/${spec.slice(2)}`;
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`];
}

/** Local name → the file it was imported from, for every named import in a route. */
function importsOf(src: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of src.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    for (const part of m[1].split(",")) {
      const [orig, local] = part.replace(/^\s*type\s+/, "").split(/\s+as\s+/).map((x) => x.trim());
      if (orig) out.set(local || orig, moduleFiles(m[2]));
    }
  }
  return out;
}

/** The GATED_CALLEES entries this handler really calls, imported from the file each one names. */
function gatedCallsOf(h: Handler): string[] {
  const imported = importsOf(h.src);
  return Object.entries(GATED_CALLEES)
    .filter(([key, { file }]) => {
      const name = calleeName(key);
      return new RegExp(`\\b${name}\\s*\\(`).test(h.body) && (imported.get(name) ?? []).includes(file);
    })
    .map(([key]) => key);
}

/**
 * The source of one top-level function, from its declaration to the next top-level line.
 * Not a parser: the bodies here close with `}` at column 0, which is what Prettier writes.
 */
function functionSource(file: string, name: string): string | null {
  const lines = readSource(file).split("\n");
  const decl = new RegExp(`^(export )?(async )?function ${name}\\b|^(export )?const ${name}\\s*=`);
  const start = lines.findIndex((l) => decl.test(l));
  if (start === -1) return null;
  let end = start + 1;
  while (end < lines.length && !/^(export |\}|function |async function |const )/.test(lines[end])) end++;
  return lines.slice(start, end + 1).join("\n");
}

/**
 * Families whose credential is in the URL or the signature, not in a session.
 *
 * ⚠️ A family entry is only honoured when `src/middleware.ts` really treats that prefix as
 * public. The claim and the policy are checked against each other below, so "this family is
 * public" can never be an assertion made only here — which is how `/api/support/discord/channels`
 * sat in an exemption list for months describing its job instead of its safety (§42.16).
 */
const PUBLIC_FAMILIES: Array<{ prefix: string; api: string; why: string; proof: RegExp }> = [
  {
    prefix: "wiki/",
    api: "/api/wiki",
    why: "A client's wiki share link. The token in the URL is the credential, and a write additionally needs a wiki sign-in or this client's own team (resolveBoardWriter / resolveLaunchpadWriter / verifyWikiAccessCookie).",
    proof: /resolvePublicWiki|resolveWikiAccessUser|resolveWikiDriveAccess|resolveLaunchpadWriter|resolveBoardWriter|resolveCourseRequestAccess|resolveChangelogApprover|resolveWikiIdByPublicToken|verifyWikiAccessCookie|ByToken\(|\btoken\b|\bkey\b/,
  },
  {
    prefix: "os/",
    api: "/api/os",
    why: "The Foundry OS phone (§230). withOsActor → validateOsBearer accepts only an \"os\"-scoped token from the first-party client, resolves its McpConnection's workspace, and re-checks the person with resolveMcpActor (mcp.connect) on every call. Every lookup is then by that user and workspace. The transcription worker's routes (withOsWorker) need OS_WORKER_SECRET, and agent-host routes (withAgentHost) a per-host token that only ever sees its own sessions.",
    proof: /withOsActor\(|withOsWorker\(|withAgentHost\(/,
  },
  {
    prefix: "vet/",
    api: "/api/vet",
    why: "A candidate's vetting link. The token identifies the session and is the only credential a candidate has; every handler passes it into the domain call that loads their row.",
    proof: /\btoken\b/,
  },
  {
    prefix: "docs/",
    api: "/api/docs",
    why: "A document share link. resolveSharedDocId resolves the token to one document, and nothing else about the workspace is reachable from it.",
    proof: /resolveSharedDoc|\btoken\b/,
  },
  {
    prefix: "onboarding/",
    api: "/api/onboarding",
    why: "A client onboarding link. getOnboardingByTokenPublic resolves the token to the one session it was minted for.",
    proof: /getOnboardingByTokenPublic|\btoken\b/,
  },
  {
    prefix: "sign/",
    api: "/api/sign",
    why: "An e-signature link. findSignerByToken resolves the token to one signer on one document.",
    proof: /findSignerByToken|\btoken\b/,
  },
  {
    prefix: "report/",
    api: "/api/report",
    why: "A shared Pulse report. The scan is looked up by shareToken AND isShared, so unsharing revokes the link rather than leaving it resolvable.",
    proof: /shareToken/,
  },
  {
    prefix: "badge/",
    api: "/api/badge",
    why: "A public badge image. It is keyed on the same share token as the report it links to and shows strictly less, so it can never outlive the thing it attests.",
    proof: /ByToken|loadBadgeScan|\btoken\b/,
  },
  {
    prefix: "u/",
    api: "/api/u",
    why: "A public profile page. Served only while the person has published it — publicAvatarUserId returns nothing for a profile that is off or archived.",
    proof: /publicAvatarUserId|profileSlug|\bslug\b/,
  },
  // ⚠️ NOT a blanket "public/" family. Middleware lists four specific sub-paths, so a new
  // route under src/app/api/public/ is NOT public to it — it is session-gated like anything
  // else, and claiming the whole folder here would have said otherwise. The cross-check below
  // is what caught that.
  {
    prefix: "public/pulse/",
    api: "/api/public/pulse",
    why: "The anonymous Pulse embed. Email is required up front, then a honeypot, Turnstile, one lifetime scan per email, the SSRF guard and a Postgres rate limiter — in that order (§18).",
    proof: /getPulseEmbedWorkspaceConfig|honeypotTripped|assertWithinRateLimit|assertScannableUrl|PulseEmbedDisabled|renderPulseReportPdf|\btoken\b/,
  },
  {
    prefix: "public/wiki-items/",
    api: "/api/public/wiki-items",
    why: "The client intake API. The per-client token in the URL both authenticates and names the client, so there is no way to express 'write to a different client's wiki' (§40.1).",
    proof: /resolvePresentedIntakeToken|wikiIntakeTokenState|\btoken\b/,
  },
  {
    prefix: "public/course-requests/",
    api: "/api/public/course-requests",
    why: "Big Wedge's own course-request feed, on the same per-client intake token as the wiki-items API above.",
    proof: /courseIngestToken|ingestCourseRequestsByToken|\btoken\b/,
  },
  {
    prefix: "public/heartbeat/",
    api: "/api/public/heartbeat",
    why: "A heartbeat monitor's ping URL. The URL IS the credential, and forPublic strips it from the client's copy of the wiki so a share link never carries it (§106).",
    proof: /\btoken\b/,
  },
  {
    prefix: "public/privacy-request/",
    api: "/api/public/privacy-request",
    why: "Anyone's data-protection request (§425). It only adds a row to the platform admins' queue and reads nothing back: the answer is the same for every valid request. Rate limited per IP, with a honeypot and Turnstile.",
    proof: /assertWithinRateLimit|assertValidTurnstileToken/,
  },
  {
    prefix: "apply/",
    api: "/api/apply",
    why: "Gitwork's own careers page. The access cookie gates the content and there is no workspace data behind it.",
    proof: /isAccessCookieValid|assertWithinRateLimit/,
  },
  {
    prefix: "auth/",
    api: "/api/auth",
    why: "Sign-in itself. By definition there is no caller to authorise yet; each path proves possession of something instead — a Google ID token, a password, a single-use reset or invite token — and is rate limited.",
    proof: /verifyGoogleIdToken|verifyPassword|requestPasswordReset|completePasswordReset|acceptInviteWithPassword|assertWithinRateLimit|findHomeMembership/,
  },
  // ⚠️ Not a blanket "webhooks/" family either — middleware lists github and slack, and NOT
  // docuseal, which therefore gets its own verdict below rather than a free pass from a
  // neighbouring folder.
  {
    prefix: "webhooks/github/",
    api: "/api/webhooks/github",
    why: "Inbound from GitHub. The HMAC over the raw body is the credential and is verified before anything is read or written.",
    proof: /verifyGithubSignature|verifySignature|resolveSigningSecret/,
  },
  {
    prefix: "webhooks/slack/",
    api: "/api/webhooks/slack",
    why: "Inbound from Slack. verifySlackSignature checks the HMAC over the raw bytes first, which is the only auth this path has (§36).",
    proof: /verifySlackSignature/,
  },
  {
    prefix: "webhooks/stripe/",
    api: "/api/webhooks/stripe",
    why: "Inbound from Stripe. verifyStripeSignature checks the HMAC over the raw body, with a five-minute tolerance, before anything is parsed, and the event can never touch a complimentary workspace (§272).",
    proof: /verifyStripeSignature/,
  },
  {
    prefix: "signup/",
    api: "/api/signup",
    why: "Public sign-up (§272). A 404 unless SIGNUP_ENABLED and both Stripe secrets are set; rate limited per IP, with a honeypot and Turnstile. It only creates a business once a single-use emailed token is presented with the password chosen at the start. Sign up with Google (§424) creates one only from a single-use state matching this browser's cookie and a Google ID token carrying our nonce and a verified email.",
    proof: /signupEnabled|assertWithinRateLimit|completeSignup|finishGoogleSignup/,
  },
  {
    prefix: "integration-push/",
    api: "/api/integration-push",
    why: "An address an automation sends work to (§448). Its key is 32 random bytes, stored only as a hash, and reaches one live connection on one client: it adds and changes that connection's own items and reads nothing. Suspended businesses are refused, and it's rate limited.",
    proof: /connectionForPush/,
  },
  {
    prefix: "integration-hook/",
    api: "/api/integration-hook",
    why: "A client's tool saying something changed (§480). The address carries 32 random bytes, stored only as a hash, for one live connection (Jira's one shared address is held to its signature instead); tools that sign are checked. All a call can do is have us read those items from the tool with the connection's own key. It's told nothing back, and a suspended business's are dropped.",
    proof: /receiveHook|hookInUse/,
  },
  {
    prefix: "integration-connect/",
    api: "/api/integration-connect",
    why: "A client's connect link for their own tool (§193). The token is stored only as a hash, resolves to the one connection it was minted for, expires after 14 days and is spent once a project is chosen.",
    proof: /\btoken\b/,
  },
  {
    prefix: "integrations/jira/callback/",
    api: "/api/integrations/jira/callback",
    why: "Atlassian's OAuth redirect back (§193). It acts only when the one-use, 15-minute state (stored hashed) belongs to the same connection as the connect-link cookie this browser was given when the approval started.",
    proof: /completeJiraApproval/,
  },
  {
    prefix: "support/webhook/",
    api: "/api/support/webhook",
    why: "A Care channel's inbound hook. The token in the URL resolves the one connection it belongs to; no API key is required and none would help.",
    proof: /\btoken\b/,
  },
];

/** One verdict for several handlers that are safe for the same reason. Keys stay per handler. */
function each(keys: string[], why: string): Record<string, string> {
  return Object.fromEntries(keys.map((k) => [k, why]));
}

/**
 * The rest, one by one. ⚠️ Each line says why the handler is safe WITHOUT a gate — never what
 * it does. An exemption that describes the job is how /api/support/discord/channels sat
 * ungated for months with a note beside it (§42.16).
 */
const VERDICTS: Record<string, string> = {
  // --- Authorised by middleware alone: no session, but no workspace data either. ---
  "GET health/route.ts":
    "Liveness. Returns a commit sha and, with ?deep=1, whether Postgres answers. No workspace data and nothing to scope — deploy/health-check.sh polls it before a release is kept (§143).",
  "GET proof/health/route.ts":
    "The same, for the Proof worker. A status word and nothing read from the database.",
  "GET fx/usd-gbp/route.ts":
    "One public ECB rate from Frankfurter, cached. Nothing about the workspace reaches it and nothing identifies the caller.",
  "GET push/public-key/route.ts":
    "The VAPID PUBLIC key. It is published by definition — a browser needs it to subscribe, and it authorises nothing on its own.",
  "GET og-preview/route.ts":
    "Renders a share-card image from the query string alone. It reads no row, so there is nothing a caller could be scoped to.",
  "GET internal/resolve-host/route.ts":
    "Resolves a hostname for the custom-domain setup check. It takes a name and returns DNS, reading nothing from the database.",
  "GET studio/webfont/route.ts":
    "Serves a client's brand web-font as same-origin CSS (woff2 inlined) so Studio exports embed the real typeface. It requireAuthedUser()s (Studio is internal) but authorises nothing further — it reads no workspace row, only public Google-font bytes, and is SSRF-guarded: the family name is a letters/digits/space allow-list and it only ever fetches fonts.googleapis.com + fonts.gstatic.com.",
  "GET studio/image-proxy/route.ts":
    "Streams a client's remote brand logo back same-origin so html-to-image can composite it into an export without tainting the canvas. requireAuthedUser()d; authorises nothing further and reads no workspace row. The fetch goes through the shared SSRF guard (fetchScannableUrl) with a size cap; raster bytes are magic-byte sniffed and SVG is sanitised (script/onEvent/foreignObject/javascript: stripped), so only a real public image comes back.",
  "POST csp-report/route.ts":
    "Where browsers post Content-Security-Policy violation reports (§438). A browser sends them with no credentials, so nothing could be checked; it reads no workspace data, writes nothing but one trimmed log line, and limits each address in memory.",
  "POST monitor-probe/route.ts":
    "The second check location (§107). Authorised by MONITOR_PROBE_SECRET, not a session — it 404s without the secret and reads no database at all.",
  "GET study/personas/route.ts":
    "The eight built-in research personas, a static in-code catalogue. §26 kept this one open deliberately when every other Study route was closed to admins.",
  "POST portal/login/route.ts":
    "A client user signing in to their own wiki. There is no caller to authorise yet; it proves a password and is rate limited.",
  "POST oauth/revoke/route.ts":
    "Revokes a token by presenting it. Possession of the token is the only credential that could apply, and revoking is the safe direction.",
  "GET mcp/route.ts":
    "The MCP transport. validateMcpBearer resolves the bearer to an McpConnection and the workspace it was approved in, which is the gate (§88).",
  "DELETE me/mcp/connections/[id]/route.ts":
    "Disconnecting your own Claude (§467). Any signed-in person may, whatever their role, because Connect Claude can be granted to anyone; revokeOwnConnection refuses a row that isn't the caller's, and someone viewing as another person is refused.",
  "GET integrations/gmail/callback/route.ts":
    "Google's OAuth redirect back to us. It carries Google's own code and the state we minted; there is no Foundry caller on the hop by design.",
  "GET integrations/google/callback/route.ts":
    "Google's redirect back after Connect Google (§273). It requires the signed-in user, refuses Gitwork's members, and consumeOAuthState binds the one-use state to that user and this browser's cookie; the token is saved only on the caller's own User row.",

  // --- A credential that is not a session. ---
  "POST webhooks/docuseal/route.ts":
    "Inbound from DocuSeal, with an HMAC over the raw body when DOCUSEAL_WEBHOOK_SECRET is set. ⚠️ Unlike github and slack it is NOT in PUBLIC_API_PATHS, so middleware also requires a credential — see the note in the PR, because that means either DocuSeal sends one or these deliveries are being refused.",
  "GET golf/clubs/route.ts":
    "An export endpoint Big Wedge's own developers call with the workspace API key, which middleware verifies. A user-permission gate would refuse the integration it exists for.",
  "GET golf/clubs/openapi/route.ts":
    "The OpenAPI document for the endpoint above. It describes the shape and returns no data.",
  "GET agents/status/route.ts":
    "An ephemeral in-memory agent-state beacon, scoped to the caller's workspace and never persisted. Reading it tells you which of your own sessions is busy.",
  "POST agents/status/route.ts":
    "The write half of the same beacon. In-memory, workspace-scoped, dropped on restart — there is no stored state for a permission to protect.",

  // --- The caller travels inside a scope object. ---
  "POST dispatch/chat/route.ts":
    "runTurn is handed the scope openScope built from the signed-in caller after assertAssistantAvailable, and every tool it runs re-checks assertClientInScope against scope.user, so the caller is carried even though the argument isn't named user.",

  // --- The caller's own account, for the iOS app (§431). ---
  "GET me/route.ts":
    "The signed-in person's own profile and their own business's public identity (name, colour, logos), every read keyed on user.id, their own membership and user.workspaceId from requireAuthedUser. It takes no id from the request, so the only person it can describe is the one asking.",

  // --- The iOS app opening a wiki page signed in (§442). ---
  "POST me/web-session/route.ts":
    "Issues a one-minute, single-use code for the caller themselves: user.id and user.workspaceId from requireAuthedUser, never an id from the request. Refused unless the caller came with the app's own token (getRequestUser), so an API key can't become a browser session, and the page must be a client's wiki.",
  "GET auth/web-session/route.ts":
    "A sign-in route: there is no caller yet, the code is the credential. redeemWebSessionCode uses it up in one conditional write and re-reads the ACTIVE membership it was issued for. A link followed from another site, or a browser already signed in, starts no session.",

  // --- Billing (§272): the caller and the authority both live one call down. ---
  "GET billing/route.ts":
    "requireWebBillingUser is requireAuthedUser with the iOS app refused, and getBillingOverview's requireBillingManager admits only a Super Admin of the caller's own business, 404 for a complimentary one (Gitwork included).",
  "POST billing/checkout/route.ts":
    "The same two checks as GET billing: a signed-in web Super Admin of their own non-complimentary business. The Checkout session names only that workspace.",
  "POST billing/portal/route.ts":
    "The same two checks as GET billing. The portal session is for the caller's own business's Stripe customer and nobody else's.",
  "POST billing/cancel/route.ts":
    "The same two checks as GET billing (§422): setOwnerCancellation's requireBillingManager admits only a Super Admin of the caller's own billed business, and it changes only that business's own subscription.",
  "POST billing/licence/route.ts":
    "requireWebBillingUser, then an explicit isSuperAdmin check on the caller (§422). redeemForWorkspace acts only on user.workspaceId, refuses Gitwork and complimentary workspaces with a 404, and is rate-limited per business and per person.",

  // --- Any member may read their own workspace's own settings. ---
  "GET workspace/branding/route.ts":
    "The workspace's own logo and colours, scoped to the caller's workspace. ⚠️ Deliberately NOT gated: the document cover renders it, including on a client's share link, so a session gate here would break the page the client sees.",
  "GET workspace/defaults/route.ts":
    "The workspace's document defaults (preparedBy, confidentiality). Scoped to the caller's workspace, and every member writing a document needs them.",
  "GET workspace/pulse-embed/route.ts":
    "Reads the embed's own configuration for the caller's workspace. The PATCH beside it is Admin-gated; reading which checks the public widget shows is not a secret.",
  "GET codeclear/tech-stacks/route.ts":
    "A global technology-name catalogue (React, Swift). No workspaceId on the model, no customer data in it, and the POST beside it is Admin-gated.",

  // --- The caller's own rows, and nobody else's (§435). ---
  // ⚠️ These need no permission because every query is keyed on the caller's own id (or their
  // own membership), so the only person they can reach is the one asking. A handler that ever
  // takes another person's id from the request does not belong here.
  ...each(
    [
      "GET account/route.ts",
      "PATCH account/route.ts",
      "POST account/password/route.ts",
      "POST account/terms/route.ts",
      "GET account/workspaces/route.ts",
      "PATCH account/crm-mailbox/route.ts",
      "PUT account/dashboard/route.ts",
    ],
    "The signed-in person's own account: their profile, password, terms acceptance, their own memberships, mailbox switch and dashboard layout, each read or written by their own user or membership id. No route here takes another person's id.",
  ),
  ...each(
    ["GET account/privacy/export/route.ts", "GET account/privacy/requests/route.ts", "POST account/privacy/requests/route.ts"],
    "A person's data rights over their own data (§425): the export is built from user.id, the list is listOwnPrivacyRequests(user.id), and a deletion request is for the caller's own account. Anyone may exercise their own rights.",
  ),
  ...each(
    [
      "GET notifications/route.ts",
      "GET notifications/unread-count/route.ts",
      "POST notifications/read/route.ts",
      "GET notifications/preferences/route.ts",
      "PATCH notifications/preferences/route.ts",
      "POST notifications/test-push/route.ts",
      "POST push/subscribe/route.ts",
      "DELETE push/subscribe/route.ts",
      "POST devices/register/route.ts",
      "DELETE devices/me/route.ts",
    ],
    "The caller's own bell, preferences and push devices. notifications.ts's ownScope() is workspaceId + userId on every query, preferences and devices are keyed on the caller's user id, and the test push goes only to their own devices.",
  ),
  ...each(
    [
      "GET messages/[id]/route.ts",
      "DELETE messages/[id]/route.ts",
      "POST messages/[id]/read/route.ts",
      "DELETE messages/[id]/read/route.ts",
      "POST messages/[id]/dismiss/route.ts",
      "POST messages/read-all/route.ts",
    ],
    "A team message the caller wrote or was sent: getTeamMessage matches authorId or a recipient row for user.id, read/unread/dismiss touch only the caller's recipient row, and delete is authorId = user.id. Sending is the Admin-gated part.",
  ),
  ...each(
    [
      "GET my-work/route.ts",
      "POST my-work/items/route.ts",
      "PATCH my-work/items/[id]/route.ts",
      "DELETE my-work/items/[id]/route.ts",
      "POST my-work/items/from-commitment/route.ts",
      "POST my-work/lists/route.ts",
      "PATCH my-work/lists/[id]/route.ts",
      "DELETE my-work/lists/[id]/route.ts",
    ],
    "My work is private to its owner (§282): every query in my-work.ts is scoped to userId + workspaceId, and a test fails if any other file reads its tables. There is no one else's list to reach.",
  ),
  ...each(
    [
      "GET recordings/route.ts",
      "GET recordings/[id]/route.ts",
      "GET recordings/[id]/audio/route.ts",
      "PATCH recordings/[id]/route.ts",
      "DELETE recordings/[id]/route.ts",
      "POST recordings/[id]/summary/route.ts",
      "PATCH recordings/actions/[id]/route.ts",
      "POST recordings/[id]/ask/route.ts",
      "POST recordings/uploads/route.ts",
      "DELETE recordings/uploads/[uploadId]/route.ts",
      "PUT recordings/uploads/[uploadId]/segments/[index]/route.ts",
      "POST recordings/uploads/[uploadId]/complete/route.ts",
      "POST recordings/uploads/[uploadId]/transcript/route.ts",
    ],
    "A person's own phone recordings (§449). asRecorder() refuses a guest and a view-as preview, then every lookup is ownOsMeetings(): the caller's user and workspace, so anyone else's id is a 404, Super Admins included. The one exception is the audio of a recording filed under a client, which playableRecording() gives to anyone who passes assertClientAccess (§485). Filing one goes through assertClientAccess. Uploads (§491) take the same actor to ownUpload(), scoped the same way.",
  ),
  ...each(
    [
      "GET social/route.ts",
      "POST social/posts/route.ts",
      "PATCH social/posts/[id]/route.ts",
      "DELETE social/posts/[id]/route.ts",
      "PUT social/profile/route.ts",
      "POST social/photos/route.ts",
      "GET social/photos/[id]/route.ts",
      "DELETE social/photos/[id]/route.ts",
      "GET social/brands/[slug]/route.ts",
      "POST social/generate/route.ts",
      "POST social/change/route.ts",
    ],
    "A person's own Social planner (§444). These DO take another person's id (`for`), and plannerOwner() in social.ts decides it for every one of them: your own, or for an Admin a colleague's in the same business; anyone else gets a 404 and a guest a 403. generate and change have a daily limit per person unless they hold ai.generate (§471), and brands only serves clients the caller can see or that planner already uses. src/server/__tests__/social.test.ts holds it.",
  ),
  ...each(
    [
      "GET backstage/commitments/route.ts",
      "POST backstage/commitments/route.ts",
      "PATCH backstage/commitments/[id]/route.ts",
      "DELETE backstage/commitments/[id]/route.ts",
      "GET backstage/commitments/lists/route.ts",
      "POST backstage/commitments/lists/route.ts",
      "PATCH backstage/commitments/lists/[id]/route.ts",
      "DELETE backstage/commitments/lists/[id]/route.ts",
      "POST backstage/commitments/reorder/route.ts",
      "GET backstage/commitments/settings/route.ts",
      "PUT backstage/commitments/settings/route.ts",
      "POST backstage/commitments/sync/route.ts",
    ],
    "The caller's own commitments and Mac to-dos (§115, §370): commitments.ts's mine() is userId + workspaceId on every row, the Mac to-dos are My work's, and sync reads only the caller's own Slack, client-scoped by canSeeAllClients.",
  ),
  ...each(
    [
      "GET desk/reminders/route.ts",
      "POST desk/reminders/route.ts",
      "PATCH desk/reminders/[id]/route.ts",
      "DELETE desk/reminders/[id]/route.ts",
      "GET desk/action-items/route.ts",
      "GET desk/lead-actions/route.ts",
      "POST hq/needs-you/state/route.ts",
      "GET tasks/broadcast/route.ts",
      "GET tasks/push-prefs/route.ts",
      "PATCH tasks/push-prefs/route.ts",
      "DELETE tasks/standup/route.ts",
      "GET me/achievements/route.ts",
    ],
    "The caller's own Desk and HQ state: reminders, meeting actions assigned to them, leads they own, Needs-you snoozes, their own Slack posts and prefs, their own stand-up and achievements. Every query is keyed on user.id or user.membershipId.",
  ),
  ...each(
    [
      "GET staff/me/route.ts",
      "POST staff/me/route.ts",
      "GET staff/me/developer/route.ts",
      "PATCH staff/me/developer/route.ts",
      "GET staff/me/public-profile/route.ts",
      "PATCH staff/me/public-profile/route.ts",
    ],
    "The caller's own Staff record, developer details and public profile, all looked up by user.membershipId. Reaching anyone else's goes through staff/[id], which is gated by profileAccess.",
  ),
  ...each(
    ["DELETE dispatch/conversations/[id]/route.ts"],
    "deleteOwnConversation calls getOwnConversation first, which matches userId and workspaceId, so only the caller's own chat goes. Left open when Dispatch is off so a person can always delete what they said to it.",
  ),
  ...each(
    [
      "GET backstage/calendar/events/route.ts",
      "GET backstage/mail/inbox/route.ts",
      "GET integrations/calendar/route.ts",
      "GET integrations/gmail/route.ts",
      "GET integrations/gmail/connect/route.ts",
      "POST integrations/gmail/disconnect/route.ts",
      "GET integrations/google/connect/route.ts",
      "POST integrations/google/disconnect/route.ts",
    ],
    "The caller's own Google account: calendar and mail are read with the caller's own refresh token, and connect/disconnect write only the caller's own User row (§273). Nothing of anyone else's is reachable through a token they don't hold.",
  ),
  ...each(
    ["GET help/session/route.ts", "POST help/session/route.ts", "DELETE help/session/route.ts"],
    "The caller's own support-view session (§420): the cookie is HMAC-signed for user.id, resolveSupportView checks the grant is live, and the handlers only record or end that one session. A forged or someone else's token resolves to nothing.",
  ),

  // --- Any member may read their own workspace's own settings (§435). ---
  "GET guidelines/route.ts":
    "The workspace's brand-guideline overrides, which /guidelines renders for every member. Scoped to user.workspaceId; the PUT beside it is Admin-gated by setGuidelineOverrides.",
  "GET backstage/availability-settings/route.ts":
    "Which Slack channel the availability digest posts to, scoped to the caller's workspace. A channel name is not a secret; the PATCH beside it is Admin-gated.",
  "GET settings/seasonal-theme/route.ts":
    "Whether the workspace's seasonal theme is on, which every member's shell needs to draw. The PUT beside it is Admin-gated.",
  "GET desk/broadcast/route.ts":
    "The banner an Admin posted for the whole business, scoped to the caller's workspace. Everyone is meant to see it; posting and dismissing it are Admin-gated.",
  "GET desk/holidays/route.ts":
    "Upcoming public holidays from a static calendar in code. It reads nothing from the database, so there is nothing to gate.",
  "GET avatars/[id]/route.ts":
    "A person's avatar image by their unguessable user id, for any signed-in session. It serves only a sniffed raster image (or a redirect to their photo URL), nothing else about the user, and the same picture is shown on client wikis and public profiles.",

  // --- A signed link is the credential. ---
  "GET workspace-export/[token]/route.ts":
    "A business waiting to be deleted downloads its own export (§420). The token is HMAC-signed with AUTH_SECRET for this purpose only, names one business and when its deletion was asked for, and stops working when it is restored, asked again, or its day passes. Its people can't sign in, because it is suspended.",
};

describe("every API handler is accounted for", () => {
  const hs = sawFiles(allHandlers(), 800, "API handlers");

  it("asserts authority, hands the caller on, or has a verdict", () => {
    const unaccounted: string[] = [];
    for (const h of hs) {
      if (AUTHORITY.test(h.body)) continue;
      if (IDENTITY.test(h.body) && ROLE_ON_DB_USER.test(h.body)) continue;
      if (VERDICTS[h.key] || VERDICTS[h.file]) continue;
      const fam = PUBLIC_FAMILIES.find((f) => h.file.startsWith(f.prefix));
      if (fam && fam.proof.test(h.body)) continue;
      // ⚠️ Handing the caller on counts only when it is handed to a function that is known to
      // check it. "Some server function got the user" was the old rule, and it waved through
      // ~20 handlers whose function only scoped to the workspace (§435).
      const bare = unscopedCalls(h.body);
      if (IDENTITY.test(h.body) && bare.length === 0 && gatedCallsOf(h).length > 0) continue;
      const why = IDENTITY.test(h.body)
        ? bare.length > 0
          ? `calls ${bare.join(", ")} without the caller`
          : "hands the caller on, but to nothing on GATED_CALLEES"
        : SCOPE.test(h.body)
          ? "scoped to a workspace but never gated"
          : "no identity, no authority";
      unaccounted.push(`${h.key}  — ${why}`);
    }
    expect(unaccounted, `handlers with no gate and no verdict:\n${unaccounted.join("\n")}`).toEqual([]);
  });

  it("every GATED_CALLEES entry really asserts authority in its own source", () => {
    const names = new Set(Object.keys(GATED_CALLEES).map(calleeName));
    const lying: string[] = [];
    for (const [key, { file, why }] of Object.entries(GATED_CALLEES)) {
      expect(why.length, `${key}: "${why}" is too short to be an argument`).toBeGreaterThan(40);
      const src = functionSource(file, calleeName(key));
      if (!src) {
        lying.push(`${key} — no function ${calleeName(key)} in ${file}`);
        continue;
      }
      // The declaration line is left out, so a function can't vouch for itself by its own name.
      const body = src.slice(src.indexOf("\n") + 1);
      if (AUTHORITY.test(body) || ROLE_ON_DB_USER.test(body)) continue;
      const chained = [...names].some((n) => n !== calleeName(key) && new RegExp(`\\b${n}\\s*\\(`).test(body));
      if (chained) continue;
      lying.push(`${key} — ${file} asserts nothing and calls no other listed function`);
    }
    expect(lying, `GATED_CALLEES entries that do not gate:\n${lying.join("\n")}`).toEqual([]);
  });

  it("every GATED_CALLEES entry is still called by a handler, or links a chain", () => {
    const hs2 = allHandlers();
    const used = new Set(hs2.flatMap((h) => gatedCallsOf(h)));
    const chained = new Set<string>();
    for (const [key, { file }] of Object.entries(GATED_CALLEES)) {
      const body = functionSource(file, calleeName(key)) ?? "";
      for (const n of Object.keys(GATED_CALLEES)) {
        if (n !== key && new RegExp(`\\b${calleeName(n)}\\s*\\(`).test(body)) chained.add(n);
      }
    }
    const stale = Object.keys(GATED_CALLEES).filter((k) => !used.has(k) && !chained.has(k));
    expect(stale, `GATED_CALLEES entries nothing reaches any more:\n${stale.join("\n")}`).toEqual([]);
  });

  it("every public family is one middleware really treats as public", () => {
    const middleware = readSource("src/middleware.ts");
    const block = /const PUBLIC_API_PATHS[\s\S]*?\n\]/.exec(middleware);
    expect(block, "PUBLIC_API_PATHS is gone from middleware.ts").not.toBeNull();
    for (const f of PUBLIC_FAMILIES) {
      expect(block![0], `${f.prefix} is claimed public here but middleware does not list ${f.api}`).toContain(
        `"${f.api}"`,
      );
    }
  });

  it("every family still matches at least one route, and every reason is an argument", () => {
    const files = new Set(allHandlers().map((h) => h.file));
    for (const f of PUBLIC_FAMILIES) {
      expect([...files].some((x) => x.startsWith(f.prefix)), `${f.prefix} matches no route`).toBe(true);
      expect(f.why.length, `${f.prefix}: the reason is too short to be an argument`).toBeGreaterThan(60);
    }
  });

  it("every verdict names a handler that still exists, with a reason", () => {
    const keys = new Set(allHandlers().map((h) => h.key));
    const files = new Set(allHandlers().map((h) => h.file));
    for (const [k, why] of Object.entries(VERDICTS)) {
      expect(keys.has(k) || files.has(k), `the verdict names "${k}", which is not a handler`).toBe(true);
      expect(why.length, `${k}: "${why}" is too short to be an argument`).toBeGreaterThan(40);
    }
  });
});
