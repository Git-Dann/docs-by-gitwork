/** A free-text page in a client's wiki (CLAUDE.md §180). `content` is Markdown. */
export interface WikiTextPage {
  id: string;
  title: string;
  content: string;
  /** The team's own page: never on the client's copy. */
  teamOnly: boolean;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  /** Sent back on save: a save made from an older version is refused rather than overwriting. */
  updatedAt: string;
}

/** The Pages section of a wiki: on or off, and its pages in order. The client's copy has no team-only page. */
export interface WikiTextPagesSection {
  enabled: boolean;
  pages: WikiTextPage[];
}
