/**
 * A wiki link's preview, read for the crawler that asked (CLAUDE.md §240). The same resolve the
 * page uses, so a link previews only what it would show the client: a one-page share is that one
 * page, a whole-wiki link the sections `clientVisibleSections` lets through.
 */
import { resolvePublicWiki } from "@/server/wiki";
import { clientVisibleSections } from "@/lib/wiki-client-visibility";
import { buildWikiSharePreview, type WikiSharePreview } from "@/lib/wiki-share-preview";

export async function loadWikiSharePreview(
  token: string,
  section: string | null,
  now = new Date(),
): Promise<WikiSharePreview | null> {
  const resolved = await resolvePublicWiki(token, { courseRequests: false, code: false });
  if (!resolved) return null;
  const { wiki, onlySection } = resolved;
  return buildWikiSharePreview({
    clientName: wiki.clientName,
    visible: onlySection ? [onlySection] : clientVisibleSections(wiki),
    section: onlySection ?? section,
    releases: wiki.board.releases ?? [],
    changelog: wiki.changelog,
    requests: wiki.intakeItems,
    now,
  });
}
