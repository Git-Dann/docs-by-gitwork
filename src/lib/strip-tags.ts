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
 * `<script>` and `<style>` elements out, contents and all, repeated until none are left (§430).
 * The end tag is matched as `</script` followed by anything up to `>`, so `</script >` and
 * `</script\t\nbar>` close the element as browsers do. A pass can join two halves into a new
 * opening tag, hence the loop. For plain text only; never a way to make HTML safe.
 */
export function stripScriptsAndStyles(input: string): string {
  let out = input;
  let prev: string;
  do {
    prev = out;
    out = out
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi, "")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi, "");
  } while (out !== prev);
  return out;
}
