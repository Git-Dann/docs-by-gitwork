/**
 * Grid registers its own Univer feature plugins (§229).
 *
 * `@casualoffice/sheets` normally does this through a lazy loader that keeps a MODULE-LEVEL
 * `loaded` set. That set is only ever added to — dispose clears the Univer pointer
 * (`setUniverForLazyLoad(null)`) and not the set — so a SECOND mount of the editor is told every
 * plugin is already registered, registers none on the new Univer instance, and `createUnit` draws
 * no canvas: chrome present, grid blank, no error anywhere. React StrictMode mounts twice in dev,
 * so Grid could not be opened locally at all, and the previous fix for that was to turn
 * StrictMode off for the whole app — a dev-time safety net removed from all of Foundry's code to
 * work around one vendor cache.
 *
 * This replaces that. With `lazyPlugins={false}` the vendor's loader never runs and never caches,
 * and the host registers the same plugins itself on whichever Univer instance it is handed —
 * which is per-instance by construction, so mounting twice is simply mounting twice.
 * `onBeforeCreateUnit` is the package's own documented slot for exactly this: after its built-ins
 * are registered, before the unit is created. Anything registered after `createUnit` misses the
 * unit's plugin-init pass, which is why this cannot be done asynchronously and why the module is
 * loaded up front by the caller.
 *
 * ⚠️ The list below mirrors the vendor's `LOADERS` map and must not drift from it.
 * `grid-plugins.test.ts` parses that map out of the package's source and fails if the two
 * disagree, naming what moved.
 *
 * ONE deliberate omission: the vendor's `threadComment` group also imports
 * `@univerjs/docs-mention-ui`, which **is not published** — 404 on npm at every version (§226).
 * Registering the group without it is what the vendor could not do, and is why Comments works
 * here when it never could through the lazy path.
 */

import type { Univer } from "@univerjs/core";

import { UniverFindReplacePlugin } from "@univerjs/find-replace";
import { UniverSheetsConditionalFormattingPlugin } from "@univerjs/sheets-conditional-formatting";
import { UniverSheetsConditionalFormattingUIPlugin } from "@univerjs/sheets-conditional-formatting-ui";
import { UniverSheetsDataValidationPlugin } from "@univerjs/sheets-data-validation";
import { UniverSheetsDataValidationUIPlugin } from "@univerjs/sheets-data-validation-ui";
import { UniverDrawingPlugin } from "@univerjs/drawing";
import { UniverDrawingUIPlugin } from "@univerjs/drawing-ui";
import { UniverSheetsDrawingPlugin } from "@univerjs/sheets-drawing";
import { UniverSheetsDrawingUIPlugin } from "@univerjs/sheets-drawing-ui";
import { UniverSheetsFilterPlugin } from "@univerjs/sheets-filter";
import { UniverSheetsFilterUIPlugin } from "@univerjs/sheets-filter-ui";
import { UniverSheetsFindReplacePlugin } from "@univerjs/sheets-find-replace";
import { UniverSheetsHyperLinkPlugin } from "@univerjs/sheets-hyper-link";
import { UniverSheetsHyperLinkUIPlugin } from "@univerjs/sheets-hyper-link-ui";
import { UniverSheetsNotePlugin } from "@univerjs/sheets-note";
import { UniverSheetsNoteUIPlugin } from "@univerjs/sheets-note-ui";
import { UniverSheetsSortPlugin } from "@univerjs/sheets-sort";
import { UniverSheetsSortUIPlugin } from "@univerjs/sheets-sort-ui";
import { UniverSheetsTablePlugin } from "@univerjs/sheets-table";
import { UniverSheetsTableUIPlugin } from "@univerjs/sheets-table-ui";
import { UniverSheetsThreadCommentPlugin } from "@univerjs/sheets-thread-comment";
import { UniverSheetsThreadCommentUIPlugin } from "@univerjs/sheets-thread-comment-ui";
import { UniverThreadCommentPlugin } from "@univerjs/thread-comment";
import { UniverThreadCommentUIPlugin } from "@univerjs/thread-comment-ui";

/**
 * Grouped and ordered exactly as the vendor's `LOADERS` map has them — base plugin before its UI
 * plugin, because the UI one resolves services the base one provides.
 */
export const GRID_PLUGIN_GROUPS: Record<string, unknown[]> = {
  cf: [UniverSheetsConditionalFormattingPlugin, UniverSheetsConditionalFormattingUIPlugin],
  dv: [UniverSheetsDataValidationPlugin, UniverSheetsDataValidationUIPlugin],
  hyperlink: [UniverSheetsHyperLinkPlugin, UniverSheetsHyperLinkUIPlugin],
  note: [UniverSheetsNotePlugin, UniverSheetsNoteUIPlugin],
  table: [UniverSheetsTablePlugin, UniverSheetsTableUIPlugin],
  threadComment: [
    UniverThreadCommentPlugin,
    UniverThreadCommentUIPlugin,
    UniverSheetsThreadCommentPlugin,
    UniverSheetsThreadCommentUIPlugin,
    // `UniverDocsMentionUIPlugin` would belong here — the package does not exist. See above.
  ],
  drawing: [
    UniverDrawingPlugin,
    UniverDrawingUIPlugin,
    UniverSheetsDrawingPlugin,
    UniverSheetsDrawingUIPlugin,
  ],
  sort: [UniverSheetsSortPlugin, UniverSheetsSortUIPlugin],
  filter: [UniverSheetsFilterPlugin, UniverSheetsFilterUIPlugin],
  findReplace: [UniverFindReplacePlugin, UniverSheetsFindReplacePlugin],
};

/** Register every feature plugin on THIS Univer instance. No shared state, so it is safe twice. */
export function registerGridPlugins(univer: Univer): void {
  for (const plugins of Object.values(GRID_PLUGIN_GROUPS)) {
    for (const Plugin of plugins) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      univer.registerPlugin(Plugin as any);
    }
  }
}
