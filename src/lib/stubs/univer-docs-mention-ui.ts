/**
 * Stub for `@univerjs/docs-mention-ui`, which DOES NOT EXIST on npm.
 *
 * `@casualoffice/sheets@0.20.0` lists it as a peer dependency and dynamically imports it inside
 * its lazy comment-group loader. Every other Univer peer it names resolves at ^0.25.0; this one
 * returns a hard 404 for every version, so it appears to be a package that was renamed or never
 * published. Without something here, Grid cannot build at all.
 *
 * The import is dynamic and grouped with Univer's side-effect facade imports, so an empty module
 * satisfies the graph. What is lost is narrow and worth stating plainly: **@-mention autocomplete
 * inside spreadsheet comments**. Comments themselves still work.
 *
 * Remove this and the alias in `next.config.ts` if the package appears, or if a later
 * `@casualoffice/sheets` drops the reference.
 */

export {};
