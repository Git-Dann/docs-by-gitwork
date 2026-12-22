/**
 * Who is a platform admin, as a pure rule on the User row (src/server/platform/admin.ts has the
 * request gates). Its own module so the support view (src/server/support-access/session.ts),
 * which requireAuthedUser imports, can use it without an import cycle.
 */

export const PLATFORM_ADMIN_EMAILS = ["dan@gitwork.co.uk", "harry@gitwork.co.uk"] as const;

export function isPlatformAdminRecord(user: { email: string; isPlatformAdmin: boolean } | null | undefined): boolean {
  if (!user) return false;
  return user.isPlatformAdmin || (PLATFORM_ADMIN_EMAILS as readonly string[]).includes(user.email.trim().toLowerCase());
}
