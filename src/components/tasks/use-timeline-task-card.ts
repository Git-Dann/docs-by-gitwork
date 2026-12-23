"use client";

import { useCallback } from "react";
import type { WikiBoardCard, WikiTimelineRelease } from "@/types/wiki-board";

/**
 * The Gantt's `taskCard` over a timeline's cards (§439), shared by the wiki Timeline, RoundUp and
 * the public /timeline share. A task without a card (an older payload, or the cards failed to
 * load) stays plain text.
 */
export function useTimelineTaskCard(
  cards: Record<string, WikiBoardCard> | undefined,
  cardReleases: WikiTimelineRelease[] | undefined,
) {
  return useCallback(
    (taskId: string) => {
      const card = cards?.[taskId];
      if (!card) return null;
      const release = card.release ? ((cardReleases ?? []).find((r) => r.id === card.release!.id) ?? null) : null;
      return { card, release };
    },
    [cards, cardReleases],
  );
}
