/**
 * A repository is a stranger's input, and the readers in this folder are regular expressions. A
 * run of thousands of spaces, blank lines or word characters (a file pasted in as base64) makes
 * them try every split of it, so a 400 KB blank file held a scan for over a minute. Nothing these
 * readers want is that long, so a long run is cut short before anything reads it. PURE. Line
 * numbers move only in a file that has one.
 */
const LONG_SPACE = /(?<!\s)\s{400,}/g;
const LONG_WORD = /(?<![\w$])[\w$]{1000,}/g;

export const squash = (text: string): string =>
  text.replace(LONG_SPACE, (run) => (run.includes("\n") ? "\n\n" : " ")).replace(LONG_WORD, (run) => run.slice(0, 100));

export function squashAll(files: ReadonlyMap<string, string>): Map<string, string> {
  return new Map([...files].map(([path, text]) => [path, squash(text)]));
}
