/**
 * What a client's copy of the wiki may CONTAIN, as opposed to what it draws.
 *
 * The share page is a client component, so everything in the DTO reaches the browser, shown or
 * not. This empties the parts no page the client was given draws: a section that is off, or, on a
 * link to one page, every other page (the gap `scopeBoardToSection` noted and left open).
 *
 * ⚠️ A new wiki section needs a line here as well as in `clientVisibleSections`.
 */
import type { WikiDTO } from "@/lib/api";
import { clientVisibleSections, wikiPageSection } from "@/lib/wiki-client-visibility";

/** `onlySection` is a one-page link's page; null is the whole wiki. */
export function scopeWikiForClient(wiki: WikiDTO, onlySection: string | null): WikiDTO {
  const shown = new Set<string>(onlySection ? [onlySection] : clientVisibleSections(wiki));
  /** Whether any of these pages is on the client's copy. */
  const on = (...sections: string[]) => sections.some((s) => shown.has(s));

  return {
    ...wiki,
    // The links to the wiki's other pages, and on a one-page link the whole wiki's own link. They
    // are what makes a page shared, so sending them undid sharing only one.
    pageShares: {},
    shareToken: onlySection ? null : wiki.shareToken,

    pages: wiki.pages.filter((p) => {
      const section = wikiPageSection(p.type);
      return section !== null && shown.has(section);
    }),
    changelog: on("changelog") ? wiki.changelog : [],
    courseRequests: on("course-requests") ? wiki.courseRequests : [],
    intakeItems: on("intake") && wiki.intakeEnabled ? wiki.intakeItems : [],
    // The Dashboard's delivery and round-up cards read these too, so the whole wiki keeps them.
    blockers: on("intake", "delivery", "roundup", "dashboard") ? wiki.blockers : [],
    timeline: on("timeline", "delivery", "roundup", "dashboard") ? wiki.timeline : { blocks: [], milestones: [], unassigned: [] },
    contact: on("dashboard") ? wiki.contact : null,
    standups: on("dashboard") ? wiki.standups : { today: { ...wiki.standups.today, devs: [] }, history: [] },

    monitors: on("monitors") ? wiki.monitors : { enabled: false, monitors: [], incidents: [] },
    documents: on("documents") ? wiki.documents : { enabled: false, documents: [] },
    drive: on("documents") ? wiki.drive : { enabled: false, linked: false, reader: null },
    // Requests opens with how much of the Launchpad is left to do.
    launchpad: on("launchpad", "intake") && wiki.launchpad?.enabled ? wiki.launchpad : null,
    insights: on("insights") ? wiki.insights : { enabled: false, boards: [] },
    costs: on("costs") ? wiki.costs : { ...wiki.costs, enabled: false, items: [], notes: null },
    estimates: on("estimates") ? wiki.estimates : { enabled: false, estimates: [] },
    comparisons: on("comparisons") ? wiki.comparisons : { enabled: false, comparisons: [] },
    freePages: on("pages") ? wiki.freePages : { enabled: false, pages: [] },
    updates: on("updates") ? wiki.updates : { enabled: false, published: 0, latest: null },
    support: on("support")
      ? wiki.support
      : { enabled: false, linked: false, current: null, previous: null, daysAllowance: null, daysUsed: null },
    metrics: on("metrics")
      ? wiki.metrics
      : { ...wiki.metrics, enabled: false, source: null, metrics: [], historyPeriods: [], monthToDate: null },
    meetings: on("meetings") ? wiki.meetings : { enabled: false, meetings: [] },
    clientPlatforms: on("platforms") ? wiki.clientPlatforms : { enabled: false, platforms: [] },
    codeHandover: on("code-handover") ? wiki.codeHandover : { ...wiki.codeHandover, enabled: false, modules: [] },
  };
}
