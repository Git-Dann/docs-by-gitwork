import type { NextAuthConfig } from "next-auth";
import { sameOriginRedirect } from "@/lib/safe-redirect";
import { appSessionEnded } from "@/lib/app-web-session";

// Edge-safe config — no Prisma, used by middleware
const REMEMBER_ME_MAX_AGE = 30 * 24 * 60 * 60; // 30 days
const SESSION_MAX_AGE = 8 * 60 * 60;            // 8 hours (no remember me)

// Bump this whenever we need to force every existing session to re-authenticate.
// Tokens without this version (or with an older version) are treated as invalid by the
// `authorized` callback, bouncing the user to /login. After they sign in again, their fresh
// JWT gets stamped with the current version and they're back in.
//
// History:
//   1 — original
//   2 — per-user Google OAuth migration: existing sessions still pointed at a shared
//       workspace token; bumping forces sign-out so each user's personal refresh token
//       gets captured on the next sign-in.
//   3 — Scribe: added the Google Drive (drive.readonly) scope so Scribe can read Google
//       Meet's "Notes by Gemini" docs. Bumping forces re-consent so the scope is granted.
//   4 — Roles & Permissions module: the role ladder gained SUPER_ADMIN/DEVELOPER and
//       permissions are now resolved from the role matrix. Bumping re-issues every JWT
//       with the correct role + resolved permissions (so e.g. the owner's session
//       carries SUPER_ADMIN and can reach the Roles & Permissions matrix immediately).
//   5 — Docs Drive backup: added the Google Drive (drive.file) write scope so the backup
//       cron can create/update a Google Doc per document in Drive. Bumping forces re-consent
//       so the new scope is granted (existing refresh tokens only carry the read scopes).
export const SESSION_VERSION = 5;

export const authConfig = {
  session: { strategy: "jwt" as const, maxAge: REMEMBER_ME_MAX_AGE },
  pages: { signIn: "/login" },
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const isLoggedIn = !!auth?.user;
      const isAppPage = nextUrl.pathname.startsWith("/app");
      if (!isAppPage) return true;
      if (!isLoggedIn) return false;
      // Reject pre-migration sessions so existing JWTs don't leak across users via the
      // workspace-shared Google token path. Returning false here triggers a redirect to
      // /login; the next sign-in stamps the token with the current SESSION_VERSION.
      const tokenVersion = auth?.user?.sessionVersion;
      if (tokenVersion !== SESSION_VERSION) return false;
      return true;
    },
    redirect({ url, baseUrl }) {
      // Honor internal callbackUrls (relative paths or the exact same origin). §430: this was a
      // `startsWith(baseUrl)` prefix check, which `https://<host>.evil.com` and `https://<host>@evil.com` pass.
      return sameOriginRedirect(url, baseUrl);
    },
    jwt({ token, user }) {
      // A session the iOS app opened ends at its own time; reading it must not renew it (§442).
      if (appSessionEnded(token)) return null;
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.permissions = user.permissions;
        token.remember = user.remember ?? false;
        // Shorten expiry when "remember me" is not checked
        if (!user.remember) {
          token.exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE;
        }
      }
      return token;
    },
    session({ session, token }) {
      if (token) {
        session.user.id = token.id as string;
        session.user.role = token.role as string;
        session.user.permissions = token.permissions as string[];
        // null = every module (see src/lib/workspace-modules.ts). A token minted before
        // this field existed has it undefined, which reads the same way.
        session.user.workspaceModules = (token.workspaceModules as string[] | null | undefined) ?? null;
        // Carried, not yet trusted: requests are still scoped by the old lookup and this is
        // only compared against it (src/server/auth/request-workspace.ts).
        session.user.workspaceId = (token.workspaceId as string | null | undefined) ?? null;
        session.user.sessionVersion = token.sessionVersion as number | undefined;
      }
      return session;
    },
  },
  providers: [],
} satisfies NextAuthConfig;
