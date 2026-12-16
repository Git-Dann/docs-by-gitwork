/**
 * Settings → Features (§379): a business's Super Admins switch its products on and off.
 *
 * Two layers, and this file owns only the second:
 *   1. the plan: what the business may have at all (`modulesRestricted` + `enabledModules`),
 *      set from the Platform console by Gitwork;
 *   2. the business's own choice: which of those it has switched off (`disabledModules`).
 * A switch here can only narrow the plan, never widen it: a product outside the plan is not
 * offered, and a stored id outside it is ignored by `resolveWorkspaceModules`.
 *
 * Switching a product off hides it from everyone in the business, Super Admins included, and
 * refuses its pages and API (the same gate the plan uses). Nothing is deleted: switch it back
 * on and everything is where it was.
 */

import { prisma } from "@/lib/prisma";
import { WORKSPACE_MODULES, entitledWorkspaceModules } from "@/lib/workspace-modules";

export interface WorkspaceFeature {
  id: string;
  label: string;
  description: string;
  on: boolean;
}

/**
 * Products Settings → Features never offers. MCP has its own switch on Settings → MCP, and Labs
 * holds Settings → Labs itself (and the Platform console's row): switching it off from here
 * would take away the page a Super Admin uses to manage the business.
 */
const NOT_SWITCHABLE = new Set(["labs", "mcp"]);

async function load(workspaceId: string) {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { modulesRestricted: true, enabledModules: true, disabledModules: true },
  });
  if (!ws) throw Object.assign(new Error("Workspace not found"), { status: 404 });
  return ws;
}

export async function listWorkspaceFeatures(workspaceId: string): Promise<WorkspaceFeature[]> {
  const ws = await load(workspaceId);
  const entitled = entitledWorkspaceModules(ws);
  return WORKSPACE_MODULES.filter((m) => !NOT_SWITCHABLE.has(m.id) && (entitled == null || entitled.includes(m.id))).map(
    (m) => ({ id: m.id, label: m.label, description: m.description, on: !ws.disabledModules.includes(m.id) }),
  );
}

/** Store which products are off. Unknown, unswitchable and outside-the-plan ids are dropped. */
export async function setDisabledFeatures(
  workspaceId: string,
  disabled: readonly string[],
): Promise<{ before: string[]; after: string[]; features: WorkspaceFeature[] }> {
  const ws = await load(workspaceId);
  const offered = new Set((await listWorkspaceFeatures(workspaceId)).map((f) => f.id));
  const after = [...new Set(disabled)].filter((id) => offered.has(id)).sort();
  await prisma.workspace.update({ where: { id: workspaceId }, data: { disabledModules: after } });
  return { before: ws.disabledModules, after, features: await listWorkspaceFeatures(workspaceId) };
}
