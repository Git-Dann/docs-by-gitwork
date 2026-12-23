/**
 * The words of a headline that take the accent colour (§451). They are stored as *stars* round a
 * run of words, which the drawing code and the writer both use. People never see the stars: they
 * type plain words and tap the ones to colour, and this turns one into the other.
 */

export interface HeadWord {
  word: string;
  on: boolean;
}

/** The words in order, and whether each is coloured. Spacing is one space, as the drawing has it. */
export function headWords(head: string): HeadWord[] {
  let on = false;
  const out: HeadWord[] = [];
  for (const raw of head.split(/\s+/).filter(Boolean)) {
    // Coloured if any letter of it falls between stars: "*done*?" is a coloured word.
    let any = false;
    let word = "";
    for (const ch of raw) {
      if (ch === "*") on = !on;
      else {
        word += ch;
        any ||= on;
      }
    }
    if (word) out.push({ word, on: any });
  }
  return out;
}

export function headFrom(words: readonly HeadWord[]): string {
  return words.map((w, i) => `${w.on && !words[i - 1]?.on ? "*" : ""}${w.word}${w.on && !words[i + 1]?.on ? "*" : ""}`).join(" ");
}

export function toggleWord(head: string, at: number): string {
  return headFrom(headWords(head).map((w, i) => (i === at ? { ...w, on: !w.on } : w)));
}

/**
 * The headline after someone retypes it without stars: words that are still there keep their
 * colour, matched from both ends so that a change in the middle doesn't move the colour along.
 * A trailing space is kept, or the next word could never be typed.
 */
export function retype(head: string, plain: string): string {
  const before = headWords(head);
  const next = plain.replace(/\*/g, "").split(/\s+/).filter(Boolean);
  let a = 0;
  while (a < next.length && a < before.length && before[a].word === next[a]) a++;
  let b = 0;
  while (b < next.length - a && b < before.length - a && before[before.length - 1 - b].word === next[next.length - 1 - b]) b++;
  const swapped = next.length === before.length;
  const words = next.map((word, i) => ({
    word,
    on: i < a ? before[i].on : i >= next.length - b ? before[before.length - (next.length - i)].on : swapped ? before[i].on : false,
  }));
  return headFrom(words) + (/\s$/.test(plain) && words.length ? " " : "");
}
