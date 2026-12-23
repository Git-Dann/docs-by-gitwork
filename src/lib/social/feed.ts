/** What someone scrolling sees of a post before they press "more" (§451). LinkedIn doesn't publish
 *  the rule: about three lines, or 210 characters, whichever comes first. Blank lines count. */

export const FEED_CUT = 210;
const FEED_LINES = 3;

export function feedOpening(text: string): { text: string; cut: boolean } {
  const whole = text.trim();
  let s = whole.split("\n").slice(0, FEED_LINES).join("\n");
  if (s.length > FEED_CUT) {
    s = s.slice(0, FEED_CUT);
    const space = s.lastIndexOf(" ");
    if (space > FEED_CUT / 2) s = s.slice(0, space);
  }
  s = s.trimEnd();
  return { text: s, cut: s.length < whole.length };
}
