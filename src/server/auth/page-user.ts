import { headers } from "next/headers";
import { getEffectiveUserOrNull, type EffectiveUser } from "@/server/auth/effective-user";

/**
 * Who is looking at a server-rendered page, or null when nobody is signed in (CLAUDE.md §466).
 *
 * ⚠️ On a PAGE, null means show nothing. It does not mean what it means in an API route, where the
 * middleware has already checked a key and null is that trusted caller. A page can be rendered for
 * a link preview with nobody signed in, so load nothing until this returns someone.
 */
export async function pageUser(): Promise<EffectiveUser | null> {
  return getEffectiveUserOrNull(new Request("http://foundry.local", { headers: await headers() }));
}
