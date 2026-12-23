/**
 * Is this incoming item already a card on the board? (CLAUDE.md §443). Pure.
 *
 * The comparison is the importer's (src/lib/forge-import/match.ts), whose rules were checked by
 * hand on real pairs. Only one exact title is ever acted on without a person: two cards with the
 * same title, or a near miss, go to review. A card is offered once, so two items never share it.
 */

import { compareTitles, titled, type Titled } from "@/lib/forge-import/match";

export interface BoardCard {
  id: string;
  title: string;
}

export interface MatchCandidate {
  taskId: string;
  title: string;
  score: number;
  why: string;
}

export type BoardMatch = { kind: "link"; taskId: string } | { kind: "review"; reason: string; candidates: MatchCandidate[] } | { kind: "none" };

const MAX_CANDIDATES = 3;

export class BoardMatcher {
  private readonly cards = new Map<string, { card: BoardCard; t: Titled }>();

  constructor(cards: readonly BoardCard[]) {
    for (const card of cards) this.cards.set(card.id, { card, t: titled(card.title) });
  }

  /** This card is spoken for. */
  take(taskId: string): void {
    this.cards.delete(taskId);
  }

  find(title: string): BoardMatch {
    const t = titled(title);
    const exact: MatchCandidate[] = [];
    const near: MatchCandidate[] = [];
    for (const { card, t: other } of this.cards.values()) {
      const m = compareTitles(t, other);
      if (m) (m.kind === "exact" ? exact : near).push({ taskId: card.id, title: card.title, score: m.score, why: m.why });
    }
    if (exact.length === 1) return { kind: "link", taskId: exact[0].taskId };
    if (exact.length > 1) return { kind: "review", reason: `${exact.length} cards already have this title`, candidates: exact.slice(0, MAX_CANDIDATES) };
    if (!near.length) return { kind: "none" };
    near.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    return { kind: "review", reason: "Looks like a card already on the board", candidates: near.slice(0, MAX_CANDIDATES) };
  }
}
