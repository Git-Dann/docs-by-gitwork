/**
 * Foundry OS push (§232): UnifiedPush to the phone, so a processed meeting or an agent waiting
 * for approval reaches the person with the app closed and without Google's push service
 * (GrapheneOS has none).
 *
 * UnifiedPush 3 speaks WebPush: the phone's distributor (ntfy, a self-hosted one, …) hands the
 * app an endpoint URL plus a P-256 key and auth secret. Foundry encrypts with RFC 8291
 * (aes128gcm) via `web-push`, signing with the existing VAPID keys when they are set, so the
 * distributor relays bytes it cannot read.
 *
 * The endpoint is a URL the client chose, so every send goes through `fetchScannableUrl`: https
 * only, public addresses only, DNS pinned, no redirects followed. A 404/410 marks the
 * subscription dead. Payloads carry a type, an id and a short title: never transcript text.
 */
import webpush from "web-push";
import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { fetchScannableUrl, assertScannableUrl } from "@/server/pulse-lite/url-guard";
import type { OsActor } from "@/server/os/auth";
import { OsIngestError } from "@/server/os/ingest";

const MAX_PER_USER = 5;
const B64URL = /^[A-Za-z0-9_-]+$/;

export type OsPushPayload =
  | { type: "meeting_ready"; id: string; title: string }
  | { type: "approval_needed"; id: string; title: string };

function vapid() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  if (!publicKey || !privateKey) return null;
  return { subject: process.env.VAPID_SUBJECT?.trim() || "https://foundry.gitwork.co.uk", publicKey, privateKey };
}

/** What the phone needs before registering: the VAPID key, or null if Foundry has none. */
export function pushConfig() {
  return { vapidPublicKey: vapid()?.publicKey ?? null };
}

export async function registerPush(actor: OsActor, b: { endpoint: string; p256dh: string; auth: string }) {
  if (!B64URL.test(b.p256dh) || !B64URL.test(b.auth)) throw new OsIngestError("Keys must be base64url.", 400);
  if (!b.endpoint.startsWith("https://")) throw new OsIngestError("Push addresses must use https.", 400);
  try {
    await assertScannableUrl(b.endpoint);
  } catch {
    throw new OsIngestError("That push address isn't reachable from Foundry.", 400);
  }
  const where = { userId_endpoint: { userId: actor.userId, endpoint: b.endpoint } };
  await prisma.osPushSubscription.upsert({
    where,
    create: { userId: actor.userId, workspaceId: actor.workspaceId, endpoint: b.endpoint, p256dh: b.p256dh, auth: b.auth },
    update: { workspaceId: actor.workspaceId, p256dh: b.p256dh, auth: b.auth, failedAt: null },
  });
  // Keep the newest few: a phone re-registers when its distributor changes.
  const extra = await prisma.osPushSubscription.findMany({
    where: { userId: actor.userId },
    orderBy: { createdAt: "desc" },
    skip: MAX_PER_USER,
    select: { id: true },
  });
  if (extra.length) await prisma.osPushSubscription.deleteMany({ where: { id: { in: extra.map((e) => e.id) } } });
  return { ok: true };
}

export async function unregisterPush(actor: OsActor, endpoint: string) {
  const r = await prisma.osPushSubscription.deleteMany({ where: { userId: actor.userId, endpoint } });
  return { removed: r.count };
}

/** Best effort: never throws, so it can't break the work that triggered it. */
export async function pushToOsUser(userId: string, workspaceId: string, payload: OsPushPayload): Promise<number> {
  // Only to someone still an active member of the business (§430): a leaver's phone used to keep
  // getting "meeting ready" and approval pushes, titles included.
  const member = await prisma.workspaceMember
    .findFirst({ where: { userId, workspaceId, ...ACTIVE_MEMBER }, select: { userId: true } })
    .catch(() => null);
  if (!member) return 0;
  const subs = await prisma.osPushSubscription
    .findMany({ where: { userId, workspaceId, failedAt: null }, select: { id: true, endpoint: true, p256dh: true, auth: true } })
    .catch(() => []);
  const keys = vapid();
  let sent = 0;
  for (const s of subs) {
    if (!s.endpoint.startsWith("https://")) continue;
    try {
      const req = webpush.generateRequestDetails(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 24, urgency: "normal", contentEncoding: "aes128gcm", ...(keys ? { vapidDetails: keys } : {}) },
      );
      const res = await fetchScannableUrl(
        req.endpoint,
        { method: req.method, headers: req.headers as Record<string, string>, body: req.body as unknown as BodyInit },
        {},
        { followRedirects: false },
      );
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 404 || res.status === 410) {
        await prisma.osPushSubscription.update({ where: { id: s.id }, data: { failedAt: new Date() } });
      } else if (res.ok) {
        sent += 1;
        await prisma.osPushSubscription.update({ where: { id: s.id }, data: { lastUsedAt: new Date() } });
      }
    } catch (e) {
      console.warn("[os-push] send failed", e instanceof Error ? e.message : "unknown");
    }
  }
  return sent;
}
