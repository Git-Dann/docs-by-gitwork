/** The Social planner's shapes (§444), shared by the server, the page and the image drawing. */

import type { SceneKind, PackId } from "@/lib/social/scenes";

/**
 * One image, as the few words it is drawn from. Never a picture: src/components/social/draw.ts
 * turns this into a 1200 × 1500 PNG in the browser whenever one is needed.
 */
export interface SocialArt {
  kind: SceneKind;
  /** "house" or a client's slug: whose colours, type and logo it wears. */
  brand: string;
  /** 0 dark, 1 bright, 2 light. */
  tone: number;
  /** The headline. Words between *stars* take the accent colour. */
  head: string;
  /** The words inside the picture. What each line means depends on `kind`. */
  items: string[];
  /** A SocialPhoto id, for the kinds that use the person's own photo. */
  photo?: string | null;
}

/** Everything about a post that a person can change. A browser draft is exactly this. */
export interface SocialPostFields {
  date: string | null;
  about: string;
  strength: string;
  text: string;
  comment: string;
  check: string;
  carousel: boolean;
  slides: SocialArt[];
}

export interface SocialPostDTO extends SocialPostFields {
  id: string;
  postedAt: string | null;
}

export interface SocialProfileDTO {
  role: string;
  voice: string;
  topics: string[];
  facts: string;
  link: string;
  brands: string[];
  packs: PackId[];
  days: number[];
}

/** The colours one background gives an image. */
export interface SocialTone {
  bg: string;
  ink: string;
  pop: string;
}

/** A brand ready to draw with. Logos are same-origin or data URLs, so a canvas stays exportable. */
export interface SocialBrand {
  slug: string;
  name: string;
  /** Dark, bright, light. */
  tones: [SocialTone, SocialTone, SocialTone];
  /** The headline typeface's family name, or null for the house serif. */
  family: string | null;
  weight: number;
  logos: string[];
}

export interface SocialBrandOption {
  slug: string;
  name: string;
}

export interface SocialPlannerDTO {
  owner: { id: string; name: string };
  /** Where this browser keeps the planner's unsaved drafts: one place per business and person. */
  draftsKey: string;
  /** The caller's own planner, rather than a colleague's. */
  mine: boolean;
  /** Whose planners the caller can open, and how many posts each has waiting. Just themselves, unless they are an admin. */
  people: { id: string; name: string; waiting: number }[];
  /** Someone has saved this person's "Voice and facts" (§471). */
  started: boolean;
  /** Their job title, to start them off. */
  suggestedRole: string;
  /** False until someone has said what the writer may use. */
  hasFacts: boolean;
  profile: SocialProfileDTO;
  /** Picture packs this business has. */
  packs: PackId[];
  brands: SocialBrandOption[];
  photos: { id: string; name: string }[];
  posts: SocialPostDTO[];
}
