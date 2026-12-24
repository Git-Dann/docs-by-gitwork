/**
 * The pictures the Social planner can draw (§444). One list, read by the picker, the writer's
 * prompt, the validators and the drawing code, so a new picture is added here and drawn in
 * src/components/social/draw.ts.
 */

export const PACKS = {
  trade: "Caravan and motorhome pictures",
  launches: "Apps we've launched",
} as const;
export type PackId = keyof typeof PACKS;
export const PACK_IDS = Object.keys(PACKS) as PackId[];

interface Scene {
  label: string;
  /** What the lines under "Words in the picture" are, for the person editing. */
  lines: string | null;
  /**
   * Words to start from when someone picks this picture by hand (§451): each picture means
   * something different by its lines, so the last one's words would come out as nonsense.
   */
  sample: string[];
  /** What it shows and what to put in it, for the writer. Null = the writer never picks it. */
  brief: string | null;
  /** Only offered when this pack is switched on for the person. */
  pack?: PackId;
  /** Built on a photo, so the background colour choice doesn't apply. */
  ownColours?: boolean;
  /** Uses one of the person's own photos. */
  ownPhoto?: boolean;
  /** A page inside a carousel, not a cover. */
  inside?: boolean;
}

const define = <K extends string>(scenes: Record<K, Scene>) => scenes;

export const SCENES = define({
  say: {
    label: "Big statement",
    sample: ["Yes.", "But…", "Say why in the post."],
    lines: "Line 1: the answer. Line 2: the second half. Line 3: a small closing line.",
    brief:
      "the headline as a small question, then a huge two-part answer. head = the question. items = [answer under 11 characters, second answer under 13 characters, one closing line under 32 characters]",
  },
  eighty: {
    label: "Big number, not finished",
    sample: ["80%", "Testing", "Security", "Support"],
    lines: "Line 1: the number. The rest: what's still missing.",
    brief:
      'a huge number that isn\'t finished, over unticked boxes. ONLY for posts about something unfinished. head = a few words, never the number. items = ["80%", then 4 to 6 single words still missing]',
  },
  prompt: {
    label: "Chat with an AI builder",
    sample: ["Build me an app", "Done! It's ready.", "Who can log in", "What happens if it breaks", "Who fixes it"],
    lines: "Line 1: what was asked. Line 2: the reply. The rest: what it left out.",
    brief:
      "a chat with an AI app builder, then a list of what it left out. items = [what was asked, under 26 characters, the cheerful reply, under 26 characters, then 3 or 4 missing things under 27 characters]",
  },
  alerts: {
    label: "3am phone alerts",
    sample: ["03:12", "Day 8", "Payments: I've been charged twice", "Support: Is anyone there?", "Uptime: Your site is down"],
    lines: "Line 1: the time. Line 2: the day. The rest: alerts, as Sender: message.",
    brief:
      'a phone lock screen in the night, full of bad news. items = [a time like "03:12", a day label like "Day 8", then 3 alerts written "Sender: message" with the message under 26 characters]',
  },
  code: {
    label: "Messy code",
    sample: ["// TODO: tidy this up", "const user2 = userFinal || userOld", "if (paid === true) {", "  // do not touch", "  await sendInvoice(user2)", "}"],
    lines: "One line of code per line.",
    brief: "a window of funny, messy code. items = 7 to 9 short lines of code under 38 characters, with 2 or 3 honest // comments",
  },
  photo: {
    label: "My photo, with a headline",
    sample: [],
    lines: null,
    brief: "one of the person's OWN PHOTOS filling the picture, headline over it. For personal opinions and stories. items = []",
    ownColours: true,
    ownPhoto: true,
  },
  portrait: {
    label: "My photo, with a heartbeat line",
    sample: [],
    lines: null,
    brief: null,
    ownColours: true,
    ownPhoto: true,
  },
  note: {
    label: "Empty desk with a note",
    sample: ["Back in 2 weeks.", "Good luck!"],
    lines: "What the sticky note says, up to 4 lines.",
    brief:
      "PHOTO of an empty desk with a caravan forecourt outside and a handwritten sticky note on the laptop. items = 2 or 3 handwritten lines, each under 18 characters",
    pack: "trade",
    ownColours: true,
  },
  desk: {
    label: "Office full of paperwork",
    sample: [],
    lines: null,
    brief: "PHOTO of someone at a desk buried in paperwork, caravans outside. items = []",
    pack: "trade",
    ownColours: true,
  },
  rain: {
    label: "Rain on the window",
    sample: [],
    lines: null,
    brief: "PHOTO of caravans through a rainy window. items = []",
    pack: "trade",
    ownColours: true,
  },
  tracker: {
    label: "Claim tracker on a phone",
    sample: ["Claim submitted", "With the supplier", "Approved", "Repair booked"],
    lines: "The steps, the last one is happening now.",
    brief:
      "a phone showing the steps of a warranty claim, last one current. ONLY for posts about customers following their claim. items = 4 or 5 steps under 20 characters",
    pack: "trade",
    ownColours: true,
  },
  forms: {
    label: "Pile of claim forms",
    sample: ["Water", "Heating", "Windows", "Awning", "Fridge", "Electrics"],
    lines: "What each form is for, up to 10.",
    brief: "a pile of paper claim forms. items = 10 one-word things a form could be for",
    pack: "trade",
  },
  launches: {
    label: "Apps we've launched",
    sample: [],
    lines: null,
    brief: "PHOTO strips of apps we launched. ONLY for posts about launches and crowds. items = []",
    pack: "launches",
    ownColours: true,
  },
  point: {
    label: "A point",
    sample: ["Say it in one sentence."],
    lines: "The sentence under the heading.",
    brief: null,
    inside: true,
  },
  close: {
    label: "Last page",
    sample: ["Tell me in the comments."],
    lines: "The line at the bottom.",
    brief: null,
    inside: true,
  },
});

export type SceneKind = keyof typeof SCENES;
export const SCENE_KINDS = Object.keys(SCENES) as SceneKind[];

export function isSceneKind(v: unknown): v is SceneKind {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(SCENES, v);
}

export function scene(kind: SceneKind): Scene {
  return SCENES[kind];
}

/** The covers someone can pick, given their packs and whether they have added a photo. */
export function coversFor(packs: readonly PackId[], hasPhoto: boolean): SceneKind[] {
  return SCENE_KINDS.filter((k) => {
    const s = scene(k);
    return !s.inside && (!s.pack || packs.includes(s.pack)) && (!s.ownPhoto || hasPhoto);
  });
}

/** The pictures the writer may choose from: the same list, minus the ones with no brief. */
export function writerCovers(packs: readonly PackId[], hasPhoto: boolean): SceneKind[] {
  return coversFor(packs, hasPhoto).filter((k) => scene(k).brief !== null);
}

/** Pages a carousel may have, cover and last page included. LinkedIn allows more; readers don't. */
export const MAX_SLIDES = 10;
export const MAX_ITEMS = 12;
export const MAX_HEAD = 120;
