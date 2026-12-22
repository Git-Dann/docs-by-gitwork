/**
 * Tags out of a piece of text, repeated until none are left (§430).
 *
 * A single `replace(/<[^>]+>/g, "")` can leave a tag behind when tags are nested or split
 * (`<scr<b>ipt>` becomes `<script>`). Every caller here wants plain text, not safe HTML, and none
 * renders the result as HTML, but text that still holds a tag is the wrong answer either way.
 * `[^<>]` takes the innermost tag first, so each pass removes at least one and the loop ends.
 */
export function stripTags(input: string, replacement = ""): string {
  let out = input;
  let prev: string;
  do {
    prev = out;
    out = out.replace(/<[^<>]*>/g, replacement);
  } while (out !== prev);
  return out;
}
