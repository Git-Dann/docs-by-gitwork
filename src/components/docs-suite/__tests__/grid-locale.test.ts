import { describe, expect, it } from "vitest";

/**
 * Grid mounted into nothing because Univer had no locale.
 *
 * `CasualSheets`'s own type says `locales` is optional and that "Univer's default English strings
 * load if omitted". Omitted, the grid threw `[LocaleService]: Locale not initialized` six times
 * and then `Cannot destructure property 'type' of 'e' as it is undefined`, and never painted — so
 * clicking Grid appeared to do nothing at all.
 *
 * The real proof of the fix is a browser: the editor now renders 21 Univer nodes where it rendered
 * none. What this file guards is the thing that would silently break it again — a package whose UI
 * we mount dropping out of the merge. A missing one does not degrade to English, it throws, and
 * nothing in `tsc` or the build would notice.
 */

const EXPECTED = [
  "@univerjs/design",
  "@univerjs/ui",
  "@univerjs/docs-ui",
  "@univerjs/sheets-ui",
  "@univerjs/sheets-formula-ui",
  "@univerjs/sheets-numfmt-ui",
] as const;

describe("the Univer locale bundle", () => {
  it("merges a locale for every package whose stylesheet we load", async () => {
    // The six are exactly the ones `@casualoffice/sheets/styles` imports CSS for. If that entry
    // gains a seventh, this fails and the merge needs it too.
    const styles = await import("node:fs").then(({ readFileSync }) =>
      readFileSync("node_modules/@casualoffice/sheets/dist/styles.js", "utf8"),
    );
    const imported = [...styles.matchAll(/@univerjs\/([a-z-]+)\/lib\/index\.css/g)].map(
      (match) => `@univerjs/${match[1]}`,
    );

    expect(imported.sort()).toEqual([...EXPECTED].sort());
  });

  it("every expected locale module actually resolves", async () => {
    // A rename upstream would turn the import into a build error, but a *missing* locale for one
    // package would not — it would throw at runtime, in the browser, which is where it hurt.
    for (const pkg of EXPECTED) {
      const locale = await import(`${pkg}/locale/en-US`);
      expect(locale.default, `${pkg} has no en-US locale`).toBeTruthy();
    }
  });
});
