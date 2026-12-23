import NextAuth from "next-auth";
import { tidyPersonName } from "@/lib/person-name";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { authConfig, SESSION_VERSION } from "./auth.config";
import { prisma } from "@/lib/prisma";
import { DEFAULT_WORKSPACE_SLUG } from "@/server/proposals";
import { autoAcceptMatchingInvite } from "@/server/team";
import { KNOWN_SUPER_ADMIN_EMAILS, recomputeMember } from "@/server/permissions";
import { resolveWorkspaceModules } from "@/lib/workspace-modules";
import { passwordSignInAllowed, verifyPassword } from "@/server/auth/password-login";
import { findActiveMembershipIn, findHomeMembership } from "@/server/auth/home-membership";
import { businessGoogleAllowed, businessGoogleConfigured, provisionBusinessGoogleUser } from "@/server/auth/business-google";
import { DEFAULT_PROVISIONED_ROLE } from "@/types/auth";
import { APP_WEB_SESSION_MS, APP_WEB_SESSION_PROVIDER, appSessionEnded } from "@/lib/app-web-session";
import { redeemWebSessionCode } from "@/server/auth/web-session-code";

/**
 * How often a live session re-checks that its member is still active.
 *
 * Sessions last up to 30 days, and the JWT only changes at sign-in, so without
 * this an archived person's open session would keep its role for weeks. Returning
 * `null` from the jwt callback makes Auth.js clear the session cookie
 * (`@auth/core` lib/actions/session.js), so on the next session read after the
 * window, an archived member is signed out. Five minutes bounds the exposure
 * while costing one indexed lookup per member per five minutes.
 *
 * ⚠️ This is the backstop, not the gate. `requireAuthedUser` re-reads the
 * membership on EVERY request and refuses an archived member immediately; this
 * exists for the routes that never resolve a user at all and rely on "has a valid
 * session" from middleware.
 */
const MEMBER_RECHECK_MS = 5 * 60 * 1000;

/**
 * Refuse a sign-in for anyone who has been removed or archived.
 *
 * ⚠️ "Has a User row but no membership" is refused, not re-provisioned. That
 * state arises when someone is removed from the workspace (the old Remove
 * deleted the membership; the purge job does after the retention window), and
 * their Google account usually still works. Re-provisioning them would hand a
 * former employee a fresh STAFF membership — every module, all clients, rates —
 * the moment they signed in. A genuinely new person has no User row at all and is
 * still auto-provisioned as before. Bringing someone back is an explicit admin
 * action (Restore within the window, Reinstate after it).
 */
async function refusedMembership(email: string): Promise<boolean> {
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!existing) return false; // brand new — auto-provisioned in the jwt callback
  // An active membership in ANY workspace lets them in (src/server/auth/home-membership.ts).
  return !(await findHomeMembership(existing.id));
}

// The placeholder email created by bootstrap — never a real team member
const BOOTSTRAP_USER_EMAIL = "owner@gitwork.io";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Google({
      // Uses AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET env vars
      // (separate from GOOGLE_CLIENT_ID/SECRET used by the Care Gmail connector)
      clientId: process.env.AUTH_GOOGLE_ID!,
      clientSecret: process.env.AUTH_GOOGLE_SECRET!,
      // Request Gmail + Calendar read access so dashboard widgets work, Drive read access so
      // Scribe can read Google Meet's "Notes by Gemini" docs, plus drive.file (write) so the
      // Docs Google Drive backup can create/update a Google Doc per document. `drive.file` is
      // the least-privilege write scope — the app can only touch files it created (our backup
      // folder + the docs inside it), never the rest of the user's Drive.
      authorization: {
        params: {
          scope:
            "openid email profile " +
            "https://www.googleapis.com/auth/gmail.readonly " +
            "https://www.googleapis.com/auth/calendar.readonly " +
            "https://www.googleapis.com/auth/drive.readonly " +
            "https://www.googleapis.com/auth/drive.file",
          access_type: "offline",
          // Force the consent prompt every sign-in so Google always returns a refresh_token.
          // Without this, Google only returns refresh_token on the *first* consent — which
          // meant the workspace held whichever person signed in first, and personal widgets
          // would cross-pollute as people re-signed in. With per-user tokens, each member
          // gets their own refresh_token captured on each sign-in, so the dashboard always
          // shows their own data.
          prompt: "consent",
        },
      },
    }),
    // Google for people at other businesses (src/server/auth/business-google.ts): a second
    // OAuth client asking only for name and email, so it needs no Gmail/Drive review. Off
    // until AUTH_GOOGLE_BUSINESS_ID / _SECRET are set.
    ...(businessGoogleConfigured()
      ? [
          Google({
            id: "google-business",
            name: "Google (your business)",
            clientId: process.env.AUTH_GOOGLE_BUSINESS_ID!,
            clientSecret: process.env.AUTH_GOOGLE_BUSINESS_SECRET!,
            authorization: { params: { scope: "openid email profile" } },
          }),
        ]
      : []),
    // Email + password: Gitwork's guests, and everyone in other businesses
    // (server/auth/password-login.ts). Gitwork staff stay Google-only. The provider id
    // stays "guest-password" so existing sessions and forms keep working.
    Credentials({
      id: "guest-password",
      name: "Email and password",
      credentials: { email: { type: "text" }, password: { type: "password" } },
      async authorize(raw, request) {
        const email = typeof raw?.email === "string" ? raw.email : "";
        const password = typeof raw?.password === "string" ? raw.password : "";
        // §353: throttled per IP and per email before the password is checked.
        if (!(await passwordSignInAllowed(email, request?.headers))) return null;
        const result = await verifyPassword(email, password);
        // `null` for every failure. NextAuth turns it into one generic error, which is
        // what we want: telling "no such account" apart from "wrong password" is an
        // enumeration oracle.
        if (!result.ok) return null;
        return { id: result.userId, email: result.email, name: result.name };
      },
    }),
    // A single-use code the iOS app got with its own token, to open a wiki page signed in
    // (§442, src/server/auth/web-session-code.ts). The code is the whole credential: it is used
    // up here, and the person must still be an active member of the business it was issued for.
    Credentials({
      id: APP_WEB_SESSION_PROVIDER,
      name: "Foundry app",
      credentials: { code: { type: "text" } },
      async authorize(raw) {
        return redeemWebSessionCode(typeof raw?.code === "string" ? raw.code : "");
      },
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ user, account, profile }) {
      // ⚠️ This callback runs for EVERY provider, so it is written as a positive rule
      // per provider rather than one blanket test. Phrasing it as "not credentials →
      // must be @gitwork.co.uk" would mean any future provider silently defaults to
      // allowed; an unrecognised provider is refused here instead.
      if (account?.provider === "guest-password") {
        // Already authenticated in `authorize`, which only returns a user who may use a password.
        return true;
      }
      if (account?.provider === APP_WEB_SESSION_PROVIDER) {
        // Already authenticated in `authorize`, which only returns the active member a live code names.
        return true;
      }
      if (account?.provider === "google") {
        if (!user.email?.endsWith("@gitwork.co.uk")) return false;
        // A URL (not `false`) so the login page can say what happened, instead of
        // the generic "could not sign in" that reads like a broken Google account.
        if (await refusedMembership(user.email)) return "/login?error=AccessRevoked";
        return true;
      }
      if (account?.provider === "google-business") {
        // Google has verified the address. Who it lets in is decided here, never by Google.
        if (!user.email || (profile as { email_verified?: boolean } | undefined)?.email_verified === false) return false;
        const verdict = await businessGoogleAllowed(user.email);
        if (verdict === "revoked") return "/login?error=AccessRevoked";
        return verdict === "ok";
      }
      return false;
    },
    async jwt({ token, user, account, trigger, session }) {
      if (appSessionEnded(token)) return null;
      // Opened by the iOS app (§442). Kept apart from the sign-in below on purpose: nothing here
      // creates, provisions or promotes anyone. It only carries the membership the code named.
      if (account?.provider === APP_WEB_SESSION_PROVIDER) {
        const membership = user?.id && user.workspaceId ? await findActiveMembershipIn(user.id, user.workspaceId) : null;
        if (!membership) return null;
        token.id = user.id;
        token.name = user.name ?? token.name;
        token.email = user.email ?? token.email;
        token.role = membership.role;
        token.permissions = await recomputeMember(membership.id);
        token.workspaceId = membership.workspaceId;
        token.workspaceModules = resolveWorkspaceModules(membership.workspace);
        token.sessionVersion = SESSION_VERSION;
        token.memberCheckedAt = Date.now();
        token.appSessionEndsAt = Date.now() + APP_WEB_SESSION_MS;
        return token;
      }
      // Subsequent reads of an existing session (no `account`): revalidate that the
      // member is still active, at most every MEMBER_RECHECK_MS. See that constant.
      if (!account) {
        const tokenId = typeof token.id === "string" ? token.id : null;
        // Switching workspace (useSession().update({ workspaceId })): only to one this person
        // is an ACTIVE member of, checked here, never trusted from the client. The recheck
        // below then refreshes role, permissions and modules for the new workspace.
        const wanted = (session as { workspaceId?: unknown } | null | undefined)?.workspaceId;
        if (trigger === "update" && tokenId && typeof wanted === "string") {
          if (await findActiveMembershipIn(tokenId, wanted)) {
            token.workspaceId = wanted;
            token.memberCheckedAt = 0;
          }
        }
        const last = typeof token.memberCheckedAt === "number" ? token.memberCheckedAt : 0;
        if (tokenId && Date.now() - last > MEMBER_RECHECK_MS) {
          const membership = await findHomeMembership(
            tokenId,
            typeof token.workspaceId === "string" ? token.workspaceId : null,
          );
          // null → Auth.js clears the session cookie: signed out on this request.
          if (!membership) return null;
          // Refresh the role and resolved permissions the middleware gates pages on.
          // They used to be fixed at sign-in ("matrix changes apply on their next
          // sign-in"), and sessions last 30 days — so changing someone's role in the
          // Team table left their page access untouched for up to a month. The
          // `permissions` column is the resolved cache that recomputeMember keeps in
          // step on every role, matrix or override change, so this needs no writes.
          token.role = membership.role;
          token.permissions = Array.isArray(membership.permissions)
            ? (membership.permissions as unknown[]).filter((p): p is string => typeof p === "string")
            : [];
          // Which modules the business has, refreshed on the same cadence so switching
          // one off in the Platform console reaches open sessions within five minutes.
          token.workspaceModules = resolveWorkspaceModules(membership.workspace);
          token.workspaceId = membership.workspaceId;
          token.memberCheckedAt = Date.now();
        }
        return token;
      }

      // On first sign-in, look up or create the user in the DB
      if (account && user?.email) {
        // A business Google sign-in gets its membership from its invite or its domain, and
        // never goes near Gitwork's provisioning or first-admin bootstrap below.
        const isBusinessGoogle = account.provider === "google-business";
        if (isBusinessGoogle && !(await provisionBusinessGoogleUser(user.email, user.name ?? null))) return null;
        let dbUser = await prisma.user.findUnique({
          where: { email: user.email },
          include: {
            memberships: {
              where: { workspace: { slug: DEFAULT_WORKSPACE_SLUG } },
              take: 1,
            },
          },
        });

        // A known owner email is always a Super Admin; and the very first real member
        // (no Admin/Super Admin exists yet) bootstraps as Super Admin so the workspace
        // is never left without one who can edit the role matrix.
        const isKnownSuperAdmin = KNOWN_SUPER_ADMIN_EMAILS.includes(user.email);
        // includes-archived: the first-admin bootstrap. Counting archived admins is the
        // fail-SAFE direction — otherwise archiving every admin would make the next sign-in a
        // Super Admin.
        const adminOrAboveCount = await prisma.workspaceMember.count({
          where: {
            workspace: { slug: DEFAULT_WORKSPACE_SLUG },
            role: { in: ["ADMIN", "SUPER_ADMIN"] },
            user: { email: { not: BOOTSTRAP_USER_EMAIL } },
          },
        });
        // ⚠️ NEVER on a password sign-in. Both halves of this are reachable by a guest
        // otherwise: `adminOrAboveCount === 0` promotes whoever signs in first, and a
        // guest whose email happened to be in KNOWN_SUPER_ADMIN_EMAILS would be handed
        // the workspace. Google sign-in is @gitwork.co.uk-only, so the bootstrap can
        // only ever run for someone who already holds a Gitwork account.
        const isPasswordSignIn = account.provider === "guest-password";
        const shouldBeSuperAdmin =
          !isPasswordSignIn && !isBusinessGoogle && (isKnownSuperAdmin || adminOrAboveCount === 0);

        // A password sign-in must never CREATE anything. `authorize` already proved the
        // user exists and is a guest, so reaching this with no row means the account was
        // deleted mid-session — refuse rather than quietly re-provision them,
        // which is what the branch below would otherwise do.
        if (!dbUser && (isPasswordSignIn || isBusinessGoogle)) return token;

        // Auto-provision new Gitwork team members as DEFAULT_PROVISIONED_ROLE
        // (DEVELOPER — the minimal internal role). An Admin raises it in Settings → Team.
        if (!dbUser) {
          dbUser = await prisma.user.create({
            data: {
              email: user.email,
              name: tidyPersonName(user.name) ?? user.email.split("@")[0],
              memberships: {
                create: {
                  role: shouldBeSuperAdmin ? "SUPER_ADMIN" : DEFAULT_PROVISIONED_ROLE,
                  permissions: [],
                  workspace: { connect: { slug: DEFAULT_WORKSPACE_SLUG } },
                },
              },
            },
            include: {
              memberships: {
                where: { workspace: { slug: DEFAULT_WORKSPACE_SLUG } },
                take: 1,
              },
            },
          });
        } else if (
          shouldBeSuperAdmin &&
          dbUser.memberships[0] &&
          dbUser.memberships[0].role !== "SUPER_ADMIN"
        ) {
          // Promote an existing member to Super Admin (known owner, or first-admin bootstrap).
          await prisma.workspaceMember.update({
            where: { id: dbUser.memberships[0].id },
            data: { role: "SUPER_ADMIN" },
          });
          dbUser.memberships[0].role = "SUPER_ADMIN";
        }

        // Port the Google profile avatar across to the matching Candidate
        // row (Code → Developers list) if one exists and hasn't already
        // been set. Idempotent — never overwrites a manually-set avatar,
        // so admins can pin a custom image without it being clobbered on
        // each sign-in.
        if (user.image && user.email) {
          try {
            await prisma.candidate.updateMany({
              where: {
                workspaceId: (await findHomeMembership(dbUser.id))?.workspaceId,
                email: user.email,
                avatarUrl: null,
              },
              data: { avatarUrl: user.image },
            });
          } catch {
            // Non-fatal — sign-in proceeds even if the avatar copy fails.
          }
        }

        // Which workspace this session is for (src/server/auth/home-membership.ts): Gitwork for
        // every Gitwork member, else the person's own. Provisioning and the first-admin bootstrap
        // above stay with Gitwork until businesses have their own sign-up.
        const membership = await findHomeMembership(dbUser.id);
        if (isBusinessGoogle && !membership) return null;
        token.id = dbUser.id;
        // Carry identity from the DB row, not from the provider profile.
        //
        // ⚠️ Google populates token.name/email on its own, so nothing here ever needed
        // to. A CREDENTIALS sign-in does not: the guest arrived with an empty name and
        // email on the session, which showed up as a "?" avatar in the sidebar and two
        // em-dashes on the profile page. Setting both from `dbUser` fixes every surface
        // at once rather than each one falling back on its own, and for a Google account
        // it writes the same values it already had.

        token.name = dbUser.name ?? token.name;
        token.email = dbUser.email ?? token.email;
        token.role = membership?.role ?? DEFAULT_PROVISIONED_ROLE;
        // Resolve + persist the member's effective permissions from the role matrix so
        // the JWT carries the live set (and the cached column stays in sync).
        token.permissions = membership ? await recomputeMember(membership.id) : [];
        token.workspaceId = membership?.workspaceId ?? null;
        token.workspaceModules = membership
          ? resolveWorkspaceModules(
              await prisma.workspace.findUnique({
                where: { id: membership.workspaceId },
                select: { modulesRestricted: true, enabledModules: true, disabledModules: true },
              }),
            )
          : null;
        // Stamp this fresh sign-in with the current SESSION_VERSION. The `authorized`
        // callback rejects tokens with an older value, forcing teammates with stale
        // sessions to sign in again so their per-user Google refresh token gets captured.
        token.sessionVersion = SESSION_VERSION;
        token.memberCheckedAt = Date.now();

        // Persist the Google OAuth refresh token on the *current user* so personal dashboard
        // widgets (Calendar, Gmail, Meeting summary) only ever see the signed-in user's data.
        // Previously this was written to the workspace row, which meant every new sign-in
        // overwrote whoever signed in last — so the dashboard widgets cross-polluted between
        // teammates. Workspace-level token is reserved now for shared org-wide cron sync.
        // Only the MAIN Google client's token: the business client has no Gmail or Drive
        // scope, and storing its token here would break those widgets.
        if (account.refresh_token && account.provider === "google") {
          await prisma.user.update({
            where: { id: dbUser.id },
            data: {
              googleOAuthRefreshToken: account.refresh_token,
              googleOAuthEmail: user.email,
            },
          });
        }

        // If this user signed in directly (not via /invite/[token]) but there's a pending
        // invite labelled with their name, mark it accepted so it doesn't linger in the
        // Team list. Heuristic match — safe enough for an internal tool. Failures are
        // swallowed so a stale invite never blocks sign-in.
        try {
          if (!isBusinessGoogle) await autoAcceptMatchingInvite(dbUser.id, user.name);
        } catch (err) {
          console.error("[auth] autoAcceptMatchingInvite failed", err);
        }
      }

      // Return token directly — authConfig.callbacks.jwt is for credentials provider
      // and would overwrite the role we just set from the database
      return token;
    },
  },
});
