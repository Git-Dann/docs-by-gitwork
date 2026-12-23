/**
 * Who may use a client's Requests through their wiki link, and as whom (§430).
 *
 * The same posture as the Board (src/server/wiki-board-access.ts): the token only says WHICH
 * wiki; acting on it needs a client user signed in to that wiki (cookie) or a Foundry user on
 * that client's team (`wikiStaffViewer`). Before §430 the share URL alone let anyone file,
 * edit and delete requests, read and replace screenshots, post replies (whose @mentions reach
 * Slack and email) and list the team's names, while `GET /api/wiki/[token]` already refused
 * anonymous token-only access.
 *
 * Which tokens count:
 *  · a whole-wiki link, while sharing is on;
 *  · a per-section link only if it is for Requests itself (`WIKI_REQUESTS_SECTION`; not a
 *    shareable section today, so in practice none);
 *  · the integrator's `courseIngestToken` only where a route passes `allowIngest`: attaching a
 *    screenshot, which docs/client-intake-api.md and Wiki Settings → API intake document. An
 *    integrator has no wiki sign-in, so that path stays token-only, as it always was.
 */

import type { NextRequest } from "next/server";
import { lookupPublicWikiToken, WIKI_REQUESTS_SECTION } from "@/server/wiki";
import { resolveWikiAccessUser, wikiAccessCookieName, type WikiAccessUser } from "@/server/wiki-access";
import { assertBoardWriteRate, wikiStaffViewer } from "@/server/wiki-board-access";

export type RequestsActor =
  | { kind: "client"; wikiId: string; user: WikiAccessUser }
  | { kind: "team"; wikiId: string; user: { id: string; name: string } }
  | { kind: "integrator"; wikiId: string };

export type RequestsAccess =
  | { ok: true; actor: RequestsActor }
  | { ok: false; status: 401 | 404; error: string };

const NOT_FOUND = { ok: false, status: 404, error: "Invalid wiki token" } as const;

export async function resolveRequestsAccess(
  req: NextRequest,
  token: string,
  opts: { write?: boolean; allowIngest?: boolean } = {},
): Promise<RequestsAccess> {
  // Writes are throttled before any lookup, so a script can't use them to probe tokens.
  if (opts.write) await assertBoardWriteRate(req);

  const found = await lookupPublicWikiToken(token);
  if (!found) return NOT_FOUND;
  if (found.via === "ingest") {
    return opts.allowIngest ? { ok: true, actor: { kind: "integrator", wikiId: found.wikiId } } : NOT_FOUND;
  }
  // A link shared for one page (the Board, Documents…) must not open Requests.
  if (found.onlySection && found.onlySection !== WIKI_REQUESTS_SECTION) return NOT_FOUND;

  const { wikiId } = found;
  const clientUser = await resolveWikiAccessUser(wikiId, req.cookies.get(wikiAccessCookieName(wikiId))?.value);
  if (clientUser) return { ok: true, actor: { kind: "client", wikiId, user: clientUser } };
  const team = await wikiStaffViewer(wikiId);
  if (team) return { ok: true, actor: { kind: "team", wikiId, user: team } };
  return { ok: false, status: 401, error: "Please sign in to your wiki." };
}
