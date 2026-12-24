/**
 * The route that is not like the others: a project where almost every address that changes data
 * asks who is calling, and a few do not. PURE, and only ever a WARN, because the odd one out is
 * often on purpose. Never raised when the project has no clear habit to be an exception to.
 */
import type { Handler, RouteGuards } from "@/server/pulse-map/route-guards";
import type { PulseScanCheckInput } from "@/types/pulse";
import { CATEGORIES } from "./categories";

const BASE = { category: CATEGORIES.AUTHENTICATION, checkKey: "route_auth_outliers", label: "Routes that change data ask who is calling" } as const;

/** Enough protected neighbours to call it a habit, and few enough exceptions to call them exceptions. */
const HABIT = { protected: 8, share: 0.8, exceptions: 12 };
const NOUN = { routes: "routes", actions: "server actions", procedures: "tRPC mutations", functions: "edge functions" } as const;

const isProtected = (h: Handler) => h.guard.kind === "signin" || h.guard.kind === "middleware";
export const isOpenWrite = (h: Handler) => h.writes && h.acts && !h.exempt && h.guard.kind === "none";
const nameOf = (h: Handler) => (h.family === "routes" ? `${h.method ? `${h.method} ` : ""}${h.route.path}` : h.route.path);

export function routeProtectionUnavailable(why: string): PulseScanCheckInput {
  return { ...BASE, status: "INCONCLUSIVE", confidence: "LOW", detail: `Not checked: ${why} Comparing routes with each other needs all of the code.` };
}

export function routeProtectionCheck(found: RouteGuards, whole: boolean): PulseScanCheckInput | null {
  const writes = found.handlers.filter((h) => h.writes && !h.exempt);
  if (writes.length === 0) return null;
  if (!whole) return routeProtectionUnavailable("the repository is too large, so only part of it was read.");

  const said: string[] = [];
  const odd: Handler[] = [];
  let steady = 0;
  for (const family of Object.keys(NOUN) as (keyof typeof NOUN)[]) {
    const mine = writes.filter((h) => h.family === family && (isProtected(h) || isOpenWrite(h)));
    const safe = mine.filter(isProtected);
    const open = mine.filter((h) => !isProtected(h));
    if (safe.length < HABIT.protected || safe.length / mine.length < HABIT.share || open.length > HABIT.exceptions) continue;
    steady += safe.length;
    if (open.length === 0) continue;
    const helpers = new Map<string, number>();
    for (const h of safe) if (h.guard.by) helpers.set(h.guard.by, (helpers.get(h.guard.by) ?? 0) + 1);
    const top = [...helpers].sort((a, b) => b[1] - a[1])[0];
    odd.push(...open);
    said.push(`${safe.length} of the ${mine.length} ${NOUN[family]} that change data ask who is calling${top && top[1] > 1 ? (top[1] === safe.length ? `, with \`${top[0]}\`` : `, most often with \`${top[0]}\``) : ""}. ${open.length === 1 ? "This one does not" : `These ${open.length} do not`}: ${open.slice(0, 6).map((h) => `\`${nameOf(h)}\``).join(", ")}${open.length > 6 ? ` and ${open.length - 6} more` : ""}.`);
  }
  const partly = found.unread > 0 ? ` ${found.unread} file${found.unread === 1 ? "" : "s"} with routes could not be read.` : "";
  if (odd.length > 0) {
    return { ...BASE, status: "WARN", confidence: "MEDIUM", confidenceReason: "Read from the code, following each route into the functions it calls. A check made somewhere else, such as in a database rule or a proxy, would not be seen.",
      detail: `${said.join(" ")} If one is meant to be open to anyone, dismiss this and say why.${partly}`,
      evidence: odd.slice(0, 12).map((h) => `${nameOf(h)}: ${h.route.file}`).join(" · ") };
  }
  const others = writes.filter(isOpenWrite).length;
  if (steady > 0 && others > 0) return { ...BASE, status: "INCONCLUSIVE", confidence: "LOW", detail: `${steady} routes and actions that change data ask who is calling. ${others} more ${others === 1 ? "does" : "do"} not, in a part of the project with no usual way to compare ${others === 1 ? "it" : "them"} with, so Pulse cannot say whether that is a mistake. The Handover tab lists ${others === 1 ? "it" : "them"} first.${partly}` };
  if (steady > 0) return { ...BASE, status: found.unread > 0 ? "INCONCLUSIVE" : "PASS", confidence: "MEDIUM", confidenceReason: "It shows that the caller is asked for, not that each person may do what they ask.",
    detail: `${steady} routes and actions that change data ask who is calling, and none was found that does not.${partly}` };
  return { ...BASE, status: "INCONCLUSIVE", confidence: "LOW", detail: `There is no one way this project checks who is calling, or too few routes to compare, so Pulse cannot say which are missing a check. The Handover tab lists each one with what was found in front of it.${partly}` };
}
