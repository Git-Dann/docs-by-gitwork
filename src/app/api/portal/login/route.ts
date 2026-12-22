import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import {
  isGitworkTeamLogin,
  loginPortalUser,
  wikiAccessCookieOptions,
} from "@/server/wiki-access";
import { z } from "zod";
import { isGitworkStaffEmail } from "@/lib/staff-email";
import { assertWithinRateLimit, clientIpFrom } from "@/server/rate-limit";

// A password guess per attempt: cap by address and by account, like the mobile sign-in.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_IP = 30;
const MAX_PER_EMAIL = 10;
const TOO_MANY = "Too many sign-in attempts. Please wait a few minutes and try again.";

const bodySchema = z.object({
  email: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(1024),
});

/**
 * Central portal login — POST { email, password }, no token. Authenticates across
 * every client wiki and, on success, sets the access cookie for EACH wiki the user
 * can reach, then returns the list so the client routes them (one → straight in,
 * many → chooser). Public: the email/password is the auth.
 */
export async function POST(req: NextRequest) {
  try {
    const { email, password } = bodySchema.parse(await req.json());
    const ip = clientIpFrom(req.headers) ?? "unknown";
    await assertWithinRateLimit({ bucket: `portal-login:ip:${ip}`, max: MAX_PER_IP, windowMs: WINDOW_MS, message: TOO_MANY });
    await assertWithinRateLimit({
      bucket: `portal-login:email:${email.trim().toLowerCase()}`,
      max: MAX_PER_EMAIL,
      windowMs: WINDOW_MS,
      message: TOO_MANY,
    });
    // A Gitwork TEAM MEMBER never signs in here. The front door (`/` → /portal/login)
    // leads with this CLIENT form, so a team member whose Google session had lapsed —
    // with a password manager that remembered a client login made for testing — was
    // logged into that client's wiki and landed on it every time they came back.
    // Team members belong in the app; staff already see every wiki through it. No client
    // cookie is ever set for a team address.
    //
    // ⚠️ MEMBERSHIP, not the domain, decides who is refused a wiki. This used to refuse
    // anything ending @gitwork.co.uk, which also refused a client wiki account deliberately
    // CREATED on that domain (`claude@gitwork.co.uk`, made to test the client portal). A
    // `ClientWikiUser` that is not a `WorkspaceMember` is not a team member.
    //
    // §430: membership used to be checked BEFORE the password, so `{ staff: true }` told
    // anyone, without a password, which @gitwork.co.uk addresses belong to the team. Now
    // membership is only consulted after a correct password; a failed one on the team
    // domain gets the same "use the team sign-in" answer whether or not the address is a
    // member (the domain is public, the membership is not), and any other failure is the
    // generic 401.
    const wikis = await loginPortalUser(email, password);
    if (wikis.length === 0) {
      if (isGitworkStaffEmail(email)) return apiOk({ staff: true, wikis: [] });
      return apiError("No workspace found for that email and password", 401);
    }
    if (await isGitworkTeamLogin(email)) {
      return apiOk({ staff: true, wikis: [] });
    }

    const res = apiOk({
      wikis: wikis.map((w) => ({ clientName: w.clientName, slug: w.slug, url: w.url })),
    });
    for (const w of wikis) {
      res.cookies.set({ name: w.cookieName, value: w.cookieValue, ...wikiAccessCookieOptions() });
    }
    return res;
  } catch (err) {
    return fromError(err);
  }
}
