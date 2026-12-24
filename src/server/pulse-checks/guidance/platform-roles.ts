import type { GuidanceTable } from "./types";

/** Roles and permissions: who may do what, read from the source and from the scanned page. */
export const PLATFORM_ROLES_GUIDANCE: GuidanceTable = {
  // ── Read from the source ─────────────────────────────────────────────────
  "roles_depth_server_authorization": {
    problem: "No clear server-side permission check was found on admin routes",
    why: "Hiding an admin button does not protect the action behind it. Anyone who works out the address could call it directly and delete or export customer data.",
    fix: "Check the signed-in person's role inside every admin route or server action before doing anything, for example `await requireRole(session, \"admin\")`, and return 403 when it fails. Middleware alone is not enough, because one new route can miss its pattern. Test each admin endpoint with an ordinary user's session: every one should answer 403.",
    effort: "M",
  },
  "roles_depth_default_deny": {
    problem: "The permission rules may allow anything they do not recognise",
    why: "When a new feature or role is added and nobody writes a rule for it, everyone may be able to use it. Mistakes should lock people out, not let them in.",
    fix: "Make the permission function end in a refusal: return `true` only for a listed role and action, and `false` for everything else. Change any `defaultEffect: \"allow\"` or final `return true` to deny, then add the grants people need. Add a test that an unknown role and an unknown action are both refused.",
    effort: "M",
  },
  "roles_depth_tenant_query_scope": {
    problem: "Some database queries may not be limited to one customer's data",
    why: "If a query forgets to filter by customer, one company can see another's records. For a business product that is usually the most damaging kind of leak.",
    fix: "Take the workspace or tenant ID from the session, never from the request, and add it to every query: `where: { id, workspaceId: session.workspaceId }`. Put it in one shared data helper so it cannot be forgotten, and add Postgres row level security as a second barrier. Test with two workspaces: each must get 404 for the other's record IDs.",
    effort: "L",
  },
  "roles_depth_object_ownership": {
    problem: "Records may be opened by ID without checking who owns them",
    why: "If changing a number in the address shows someone else's order or document, any customer can read the others' data. This is one of the most common serious faults in web apps.",
    fix: "Add the owner to the lookup itself: `findFirst({ where: { id: params.id, ownerId: session.user.id } })`, and return 404 when nothing matches. Do the same on updates and deletes. Test it with two accounts: sign in as one and request the other's IDs on every route that takes an ID. Records meant to be public need no check.",
    effort: "M",
  },
  "roles_depth_role_change_audit": {
    problem: "Changes to people's roles do not appear to be recorded",
    why: "If someone is quietly made an administrator, you need to know who did it and when. Without a record there is nothing to investigate.",
    fix: "Write an audit row in the same transaction as the role change: who made it, whose role changed, the old and new role, and the time. Keep the table append-only for the app's database user, and show it to workspace owners. Emailing owners when a new administrator is added is a useful extra.",
    effort: "S",
  },
  "roles_depth_impersonation_control": {
    problem: "Signing in as a customer has no visible limits or record",
    why: "Support staff who can act as any customer can see and change everything they own. Without a reason, a time limit and a record, misuse would go unseen.",
    fix: "Restrict impersonation to a named support role, require a reason, end it after about 30 minutes, and log its start, end and every change made during it. Show a banner throughout, and block password, payout and deletion actions. Keep the real staff member's ID in the session beside the customer's.",
    effort: "M",
  },
  "roles_depth_service_account_scope": {
    problem: "API tokens appear to have no limits on what they can do",
    why: "If every token can do everything, one leaked from a customer's script gives away their whole account. A limited token does limited damage.",
    fix: "Add a `scopes` list to each token, such as `[\"invoices:read\"]`, let people choose it when creating the token, and check it at the start of every API route. Default to read only. Test that a read-only token gets 403 on a write. If this token is one you use to call another service, narrow it in that service's settings.",
    effort: "M",
  },
  "roles_depth_permission_contract_tests": {
    problem: "No tests were found that check who is refused access",
    why: "Permission faults rarely show up in everyday use, because everything works for the person testing. A small change can open customer data to everyone without anyone noticing.",
    fix: "For each protected route, add one test for an allowed role and one for a refused role expecting 403, plus one using another customer's record ID expecting 404. Run them in CI. A table of roles, actions and expected answers keeps the set short and easy to extend.",
    effort: "M",
  },
  // ── No-code and prompt-built apps ────────────────────────────────────────
  "builder_client_side_authorization": {
    problem: "The browser decides who is an administrator",
    why: "Anyone can change what their own browser believes. If the server does not check as well, a visitor could reach admin data or actions.",
    fix: "Keep the check in the interface for tidiness, and add the real one where the data lives. With Supabase, turn on row level security for every table and write policies that look up the role in a table users cannot edit. Do the same inside each Edge Function or API route. Then call an admin endpoint with an ordinary account: it must be refused.",
    effort: "M",
  },
  "glide_client_side_visibility": {
    problem: "This Glide app may send private rows to people who should not see them",
    why: "Glide's visibility conditions hide rows on screen after they have already reached the device. Someone looking at the network traffic could read other people's data.",
    fix: "In the Glide Data Editor, add a Row Owner column holding the owner's email to every table with private data, so rows are filtered before they are sent. Use the Roles feature for shared access. Then open the app as a test user with the browser's network tab open and confirm only their rows arrive. If nothing in the app is private, no change is needed.",
    effort: "M",
  },
  // ── Read from the scanned page ───────────────────────────────────────────
  "rbac_signals": {
    problem: "The page does not mention different roles for team members",
    why: "Businesses want to give staff only the access their job needs. If they cannot tell that you offer it, some will rule you out. This scan cannot see inside the product.",
    fix: "If roles exist, name them on the pricing or security page. If not, start with three, owner, admin and member, stored on the membership record rather than on the user, and check them on the server for every action.",
    effort: "L",
  },
  "admin_role_separation": {
    problem: "The page does not describe separate admin and member access",
    why: "If everyone in a team has full access, any one of them can delete data or change billing by accident. Buyers like to see that this is separated.",
    fix: "Limit billing, member management, data export and deletion to admins, checked on the server, and leave day-to-day work to members. Say what each can do in your help pages. If you already separate them, one sentence on the site is enough.",
    effort: "M",
  },
  "team_management_ui": {
    problem: "The page does not mention managing a team",
    why: "If people cannot see how to add colleagues, they share one login. You then lose track of who did what, and lose paid seats.",
    fix: "Offer a Members screen where an admin can invite, change roles and remove people, and mention it on the pricing page with how seats are charged. For a product used by one person at a time, leave this out.",
    effort: "L",
  },
  "invite_workflow": {
    problem: "The page does not mention inviting other people",
    why: "Without invitations, colleagues share a password or sign up to a separate, empty account. Invitations normally sit behind sign-in, so this scan could not confirm either way.",
    fix: "Let an admin enter an email and a role, then send a single-use link tied to that address and lasting about 7 days. Create the membership only when the link is accepted, and handle people who already have an account. Clerk Organizations and WorkOS provide this ready-made.",
    effort: "M",
  },
  "permission_matrix_docs": {
    problem: "The page does not set out what each role can do",
    why: "An admin choosing a role for a colleague has to guess, and people who guess tend to give too much access.",
    fix: "Publish a short help page with roles across the top and actions down the side, and link to it beside the role picker in the product. Generate it from the permission list in your code if you can, so the two cannot drift apart.",
    effort: "S",
  },
  "data_scope_isolation": {
    problem: "The page does not say how customers' data is kept apart",
    why: "Larger buyers ask this before signing. The page being silent does not mean there is a fault, but a clear answer saves weeks of back and forth.",
    fix: "Describe on your security page how each customer's data is separated, for example a tenant ID on every row enforced by Postgres row level security, and how you test it. Only write what is true today. Before publishing, check it yourself with two test workspaces.",
    effort: "S",
  },
  "audit_trail_present": {
    problem: "The page does not mention an activity or audit log",
    why: "When something is deleted or changed by mistake, customers need to know who did it. Security teams at larger companies usually ask for this record.",
    fix: "Record sign-ins, role changes, exports, deletions and settings changes with who, what, when and from where, in an append-only table. Show it to admins with a filter and a CSV export, and mention it on the pricing or security page.",
    effort: "L",
  },
  "api_scope_documentation": {
    problem: "The page does not list the permissions API keys can have",
    why: "Developers who cannot see the choices ask for full access, which puts more customer data at risk than needed. If you have no public API, ignore this.",
    fix: "Add a table to the API docs listing each scope, what it allows and which endpoints need it, for example `orders:read`. Name the required scope on every endpoint page, and return it in the 403 message when one is missing.",
    effort: "S",
  },
  "least_privilege_api_tokens": {
    problem: "The page does not mention limiting what an API key can do",
    why: "A key that can do everything is a bigger loss if it leaks. The setting usually sits behind sign-in, so this scan could not see it.",
    fix: "Let people pick read or write per area when creating a key, make read only the default, and offer an expiry date. If you have this already, describe it in the API docs. Test that a key without permission for an endpoint gets 403.",
    effort: "M",
  },
  "role_hierarchy": {
    problem: "The page does not name a set of user roles",
    why: "Customers with managers and staff want to know who can approve, edit or only look. This is a description gap, not proof that roles are missing.",
    fix: "Name your roles where people compare plans, for example \"Owner, Admin, Member and Viewer\", with one line on each. In the product, make sure nobody can grant a role higher than their own.",
    effort: "S",
  },
  "access_revocation_ui": {
    problem: "The page does not mention removing someone's access",
    why: "When a person leaves a company, their access must end that day. If it is unclear how, former staff can keep reading customer data.",
    fix: "Give admins a \"Remove\" action that ends the person's sessions, cancels their API keys and moves their work to a colleague. Test it: remove a signed-in test user and confirm their next click is refused. Then describe it in your help pages.",
    effort: "M",
  },
  "ip_allowlisting": {
    problem: "The page does not mention limiting access to office networks",
    why: "Nice to have: some large or regulated customers only allow sign-in from their own network. Most smaller customers never ask.",
    fix: "If enterprise buyers request it, let a workspace admin enter allowed IP ranges in CIDR form, such as `203.0.113.0/24`, and check them on every request to that workspace, including API calls. Refuse a change that would lock out the admin making it.",
    effort: "M",
  },
  "sso_scim_provisioning": {
    problem: "The page does not mention adding and removing users automatically",
    why: "Big companies want accounts created and closed from their own staff directory, using a standard called SCIM. It is a requirement for some enterprise deals and unnecessary for small customers.",
    fix: "When enterprise sales need it, add SCIM 2.0 through your sign-in provider or a service such as WorkOS rather than building it. Make sure a removal ends sessions straight away. Test against a free Okta or Microsoft Entra developer tenant.",
    effort: "L",
  },
  "mfa_admin_enforced": {
    problem: "The page does not say admins must use a second sign-in step",
    why: "Admin accounts can reach everything, so they are the ones attackers want. One stolen admin password should not be enough.",
    fix: "Require an authenticator app or passkey for every admin, checked on the server. In Supabase, test the `aal2` claim in your row level security policies; in Auth0 use an Action that asks admins for it. Let workspace owners require it for their whole team, then mention it on the security page.",
    effort: "M",
  },
  "guest_anonymous_mode": {
    problem: "The page does not mention guest or view-only access",
    why: "Nice to have: customers often want to show work to a client or accountant without paying for a full seat or giving edit access.",
    fix: "If sharing suits your product, add a guest role limited to named items, or a share link with a long random token, an expiry date and a way to switch it off. Mark shared pages `noindex`, and check that guests cannot open anything next to the shared item.",
    effort: "M",
  },
  "read_only_role": {
    problem: "The page does not mention a role that can look but not change",
    why: "Managers, accountants and auditors often only need to see things. Without a viewer role they get edit access, and accidents follow.",
    fix: "Add a Viewer role that is refused on every create, update and delete on the server, not only in the interface. Test it by calling each write endpoint as a viewer and expecting 403. Mention the role on the pricing page.",
    effort: "M",
  },
  "data_export_permission": {
    problem: "The page does not say who is allowed to export data",
    why: "An export puts the whole customer list in one file. If anyone on the team can take one, a leaver or a stolen login can walk away with everything.",
    fix: "Put exports behind their own permission, given to owners and admins by default, and check it on the server. Record who exported what and when, and email the owner for large exports. Use download links that expire within an hour.",
    effort: "M",
  },
  "permission_inheritance": {
    problem: "The page does not mention giving access to groups",
    why: "Nice to have: in larger teams, setting access person by person is slow and gets out of date. Small teams rarely need groups.",
    fix: "Once customers have dozens of users, let admins create groups, give each group a role, and add people to groups. Work out a person's access as the sum of their groups and check it on the server, so leaving a group ends the access at once.",
    effort: "L",
  },
  "invite_expiry": {
    problem: "The page does not say that invitations expire",
    why: "An invitation that never expires is a standing way in. If the email is forwarded, or its inbox is taken over later, a stranger can join the team.",
    fix: "Store `expiresAt` with each invitation, about 7 days ahead, and refuse it afterwards with a clear message and a way to ask for a new one. Make each link single use and tie it to the invited email address. Say in the email when it runs out.",
    effort: "S",
  },
  "invite_revocation": {
    problem: "The page does not mention cancelling an invitation",
    why: "People mistype addresses. If an invitation sent to the wrong person cannot be withdrawn, that person can still join and see the team's data.",
    fix: "List pending invitations on the Members screen with \"Resend\" and \"Cancel\", limited to admins. Cancelling should delete or mark the token on the server, and the old link should then show \"This invitation is no longer valid\". Test it by opening a cancelled link.",
    effort: "S",
  },
  "ownership_transfer": {
    problem: "The page does not mention handing a workspace to a new owner",
    why: "When the person who signed up leaves the company, nobody may be able to change billing or members. Your support team then has to decide who to believe.",
    fix: "Let the owner transfer ownership to an existing admin from settings, asking for their password or second factor first and for the new owner to accept. Change both roles in one database transaction, and email both people. Keep a written support process for owners who have already gone.",
    effort: "M",
  },
  "last_admin_protection": {
    problem: "The page does not show that the last admin is protected",
    why: "If the only admin can remove or demote themselves, the whole team is stuck with a workspace nobody can manage.",
    fix: "On the server, refuse to remove, demote or delete the final owner or admin. Count the remaining ones inside the same transaction and lock those rows, so two admins leaving at once cannot both succeed. Explain why and offer to transfer ownership instead.",
    effort: "S",
  },
  "custom_roles": {
    problem: "The page does not mention custom roles",
    why: "Nice to have: larger customers sometimes need a role your fixed list lacks, and choose one with too much access instead. Most products do well with three or four fixed roles.",
    fix: "Check for named permissions such as `billing:edit` in your code rather than role names, so custom roles become a list of permissions stored per workspace. Offer them on your top plan when customers ask, and stop anyone creating a role with more access than their own.",
    effort: "L",
  },
};
