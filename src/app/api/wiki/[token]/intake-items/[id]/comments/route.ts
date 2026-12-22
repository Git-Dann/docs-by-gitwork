import { NextRequest, after } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { addWikiIntakeCommentByToken } from "@/server/wiki";
import { resolveRequestsAccess } from "@/server/wiki-requests-access";
import { resolveRequestedBy } from "@/server/wiki-intake-attribution";
import { notifyIntakeMentions, resolveMentions } from "@/server/wiki-intake-mentions";
import { emailRaiserOnTeamReply, notifyTeamMentionsOnRequest } from "@/server/wiki-intake-reply-notify";
import { notifyClientMentionsOnRequest } from "@/server/push/client-notifications";
import { readReplyInput } from "@/server/wiki-reply-image-upload";

/**
 * Post a reply from the shared wiki. JSON `{ body, mentionIds }`, or multipart with a
 * `file` screenshot (then `body` may be empty). Mention ids are re-checked against this
 * wiki's PUBLIC directory, so a client can only page the people they can see.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string; id: string }> }) {
  try {
    const { token, id } = await params;
    const input = await readReplyInput(req);
    if (!input.ok) return input.response;
    const { body, mentionIds, image } = input;

    // Same identity resolution as the sibling intake-items route: a signed-in client
    // wiki user, or a member of this client's team previewing it. Nobody else (§430):
    // a reply's @mentions reach Slack and email, so the bare share URL must not post one.
    const access = await resolveRequestsAccess(req, token, { write: true });
    if (!access.ok) return apiError(access.error, access.status);
    const { actor } = access;
    const wikiId = actor.wikiId;
    const clientUser = actor.kind === "client" ? actor.user : null;

    const authorName =
      resolveRequestedBy({
        clientUserName: clientUser?.displayName,
        staffName: actor.kind === "team" ? actor.user.name : null,
      }) ?? "Client wiki";
    const authorKind: "TEAM" | "CLIENT" = actor.kind === "team" ? "TEAM" : "CLIENT";
    const staffUserId = actor.kind === "team" ? actor.user.id : null;

    // A Gitwork user previewing the page picks from the same public list the client
    // sees — what can be mentioned here never depends on who is looking.
    const mentions = await resolveMentions(wikiId, "public", mentionIds ?? []);
    const comment = await addWikiIntakeCommentByToken(token, id, {
      authorKind,
      authorName,
      body,
      mentions,
      // Stamped so the author can edit or delete their own reply later.
      authorWikiUserId: clientUser?.id ?? null,
      authorUserId: staffUserId,
      image,
    });
    if (!comment) return apiError("Invalid wiki token or request", 404);
    after(async () => {
      await Promise.allSettled([
        mentions.length > 0
          ? notifyIntakeMentions({ wikiId, itemId: id, author: authorName, body: comment.body, mentions })
          : Promise.resolve(),
        notifyTeamMentionsOnRequest({
          wikiId,
          itemId: id,
          authorUserId: staffUserId,
          authorName,
          body: comment.body,
          mentions,
        }),
        // A client @mentioning a colleague must not ring their own phone, so the
        // author's wiki user id is passed; on this route the author may BE a client.
        notifyClientMentionsOnRequest({
          wikiId,
          itemId: id,
          authorName,
          authorWikiUserId: clientUser?.id ?? null,
          body: comment.body,
          mentions,
        }),
        // Only a Gitwork reply emails the client. A client replying on their own
        // request has nobody to tell by email — they wrote it.
        authorKind === "TEAM"
          ? emailRaiserOnTeamReply({ wikiId, itemId: id, authorName, body: comment.body })
          : Promise.resolve(),
      ]);
    });
    return apiOk(comment, { status: 201 });
  } catch (err) {
    return fromError(err);
  }
}
