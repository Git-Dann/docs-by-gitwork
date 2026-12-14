/**
 * A little colour per kind of document (§341): a dot and a faint wash, enough to lift a card off
 * the page and let a row of them be told apart at a glance. Alpha tints of one hue, so the same
 * classes sit right on the light and the dark ground. Literal strings, so Tailwind sees them.
 */

export interface DocTone {
  /** The small dot beside the eyebrow. */
  dot: string;
  /** A faint wash down from the card's top edge. */
  wash: string;
}

const TONES = {
  blue: {
    dot: "bg-blue-500",
    wash: "bg-gradient-to-b from-blue-500/[0.07] to-transparent",
  },
  violet: {
    dot: "bg-violet-500",
    wash: "bg-gradient-to-b from-violet-500/[0.07] to-transparent",
  },
  emerald: {
    dot: "bg-emerald-500",
    wash: "bg-gradient-to-b from-emerald-500/[0.07] to-transparent",
  },
  amber: {
    dot: "bg-amber-500",
    wash: "bg-gradient-to-b from-amber-500/[0.08] to-transparent",
  },
  rose: {
    dot: "bg-rose-500",
    wash: "bg-gradient-to-b from-rose-500/[0.06] to-transparent",
  },
  sky: {
    dot: "bg-sky-500",
    wash: "bg-gradient-to-b from-sky-500/[0.07] to-transparent",
  },
  slate: {
    dot: "bg-slate-400",
    wash: "bg-gradient-to-b from-slate-500/[0.06] to-transparent",
  },
} satisfies Record<string, DocTone>;

export type ToneName = keyof typeof TONES;

const BY_TYPE: Record<string, ToneName> = {
  PRESS: "blue",
  PROPOSAL: "blue",
  DECK: "violet",
  REPORT: "emerald",
  BRIEF: "amber",
  HANDOVER: "sky",
  SOW: "rose",
  CO: "rose",
  SLA: "rose",
  MSA: "rose",
  NDA: "rose",
  DSA: "rose",
};

export function toneFor(documentType: string | null | undefined): DocTone {
  return TONES[BY_TYPE[documentType ?? ""] ?? "slate"];
}

export function tone(name: ToneName): DocTone {
  return TONES[name];
}
