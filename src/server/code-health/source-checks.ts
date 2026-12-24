import { squash } from "@/lib/pulse-map/squash";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { AGENT_FILE, agentConfigCheck, hiddenCharactersCheck } from "@/server/pulse-checks/hidden-instructions";
import { routeProtectionCheck, routeProtectionUnavailable } from "@/server/pulse-checks/route-protection";
import { DOC_FILE, staleDocsCheck } from "@/server/pulse-checks/stale-docs";
import { swallowedErrorsCheck } from "@/server/pulse-checks/swallowed-errors";
import type { CheckoutFiles } from "@/server/pulse-map/from-checkout";
import type { RouteGuards } from "@/server/pulse-map/route-guards";
import type { PulseScanCheckInput } from "@/types/pulse";

const MAX_FILE = 400_000;
const MAX_EXTRA = 600;

/** The instructions and documents, which the product map has no use for. Never through a link. */
async function readExtra(dir: string, paths: readonly string[]): Promise<Map<string, string>> {
  const wanted = paths.filter((p) => (AGENT_FILE.test(p) || DOC_FILE.test(p)) && !/(?:^|\/)node_modules\//.test(p)).slice(0, MAX_EXTRA);
  const out = new Map<string, string>();
  for (const path of wanted) {
    const at = join(dir, path);
    const st = await lstat(at).catch(() => null);
    if (!st?.isFile() || st.size > MAX_FILE) continue;
    const text = await readFile(at, "utf8").catch(() => null);
    if (text !== null) out.set(path, squash(text));
  }
  return out;
}

/** Does the code do what it says, asked of the whole checkout. */
export async function sourceChecks(dir: string, paths: readonly string[], read: CheckoutFiles, guards: RouteGuards | null): Promise<PulseScanCheckInput[]> {
  const whole = !read.partRead;
  const extra = await readExtra(dir, paths);
  const docs = new Map([...extra].filter(([p]) => DOC_FILE.test(p)));
  const manifests = new Map([...read.files].filter(([p]) => /(?:^|\/)package\.json$/.test(p)));
  const part = <T,>(name: string, make: () => T | null): T | null => {
    try { return make(); } catch (e) { console.warn(`[code-health] ${name} failed: ${(e as Error).message.slice(0, 200)}`); return null; }
  };
  return [
    guards ? part("route protection", () => routeProtectionCheck(guards, whole)) : whole ? null : routeProtectionUnavailable("the repository is too large, so only part of it was read."),
    part("swallowed errors", () => swallowedErrorsCheck(read.files, whole)),
    part("hidden characters", () => hiddenCharactersCheck(new Map([...read.files, ...extra]), whole)),
    part("agent settings", () => agentConfigCheck(extra)),
    part("stale documents", () => staleDocsCheck(docs, paths, manifests)),
  ].filter((c): c is PulseScanCheckInput => c !== null);
}
