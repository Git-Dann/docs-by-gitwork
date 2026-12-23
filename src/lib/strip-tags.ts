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

/**
 * Visible text of an HTML page, for counting words (§430). `<script>` and `<style>` go with their
 * contents (end tags matched as browsers do: `</script >`, `</script\t\nbar>`), an element left
 * unclosed takes the rest of the page with it, the other tags come out, and any `<` still left is
 * dropped, so no tag can survive in any form. Plain text only; never a way to make HTML safe.
 */
export function htmlToPlainText(html: string, replacement = " "): string {
  let out = html;
  let prev: string;
  do {
    prev = out;
    out = out
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi, replacement)
      .replace(/<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi, replacement);
  } while (out !== prev);
  out = out.replace(/<(?:script|style)\b[\s\S]*$/i, replacement);
  return stripTags(out, replacement).replace(/</g, replacement);
}
