/**
 * A workspace's Press body options, loaded (§423): what `setPressBody` / `appendPressBody` need to
 * write new text in the business's own faces and colour. Gitwork: `{}`, so its text is written
 * exactly as before.
 *
 * An unknown workspace reads as Gitwork's (`loadWorkspaceBrand`), so this is `{}` for it too.
 */

import { loadWorkspaceBrand } from "@/server/workspace-identity";
import { pressBodyOptions } from "@/server/documents/press-template";

export async function pressBodyOptionsFor(workspaceId: string | null | undefined): Promise<ReturnType<typeof pressBodyOptions>> {
  if (!workspaceId) return {};
  const { identity, docTheme } = await loadWorkspaceBrand(workspaceId);
  return pressBodyOptions(identity, docTheme);
}

/** The identity and theme a cover is drawn with (§423). Gitwork: its identity and no theme. */
export async function coverBrand(workspaceId: string | null | undefined) {
  const { identity, docTheme } = await loadWorkspaceBrand(workspaceId);
  return { identity, theme: docTheme };
}
