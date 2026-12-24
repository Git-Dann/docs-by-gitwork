/**
 * Ready-made fixes: the actual file, header or DNS record for one product, written from what its
 * scan measured. No model is involved, so the same scan always gives the same kit.
 *
 * Three rules, all tested:
 *  - a fix is offered only while a finding it closes is open;
 *  - a value the scan did not see is written REPLACE_ME, never guessed, and the fix says so;
 *  - fixes that touch the same file are written into it together (`kitFiles`).
 */

import { detectStoreTarget } from "@/lib/pulse-store-url";
import { CODE_GENERATORS } from "./code";
import { DNS_GENERATORS } from "./dns";
import { PAGE_GENERATORS, renderHead } from "./page";
import { renderConfig } from "./render-config";
import { STACKS, detectStacks, offeredStacks, type StackId } from "./stacks";
import { PLACEHOLDER, type ConfigPart, type DnsRecord, type EditPart, type FilePart, type FixFile, type Generator, type HeadPart, type KitContext, type KitScan, type Part, type ReadyFix } from "./types";
import { WEB_GENERATORS } from "./web";

export { STACKS, type StackId } from "./stacks";
export { PLACEHOLDER, type DnsRecord, type FixFile, type KitScan, type ReadyFix } from "./types";

/** In the order to do them: what leaks or can be impersonated first, polish last. */
const GENERATORS: Generator[] = [...CODE_GENERATORS.slice(0, 2), ...WEB_GENERATORS, ...DNS_GENERATORS, ...CODE_GENERATORS.slice(2), ...PAGE_GENERATORS];

const isOpen = (status: string) => status === "FAIL" || status === "WARN";

export interface FixKit {
  fixes: ReadyFix[];
  /** Every stack someone can switch to, what the scan detected first. */
  stacks: StackId[];
  detected: StackId[];
  stack: StackId;
  /** False for a scan from before fixes were collected: only the simplest can be written. */
  complete: boolean;
  scan: KitScan;
  parts: Map<string, Part[]>;
}

function originOf(scan: KitScan): string | null {
  for (const at of [scan.facts?.site?.url, scan.inputUrl]) {
    if (!at) continue;
    try { const u = new URL(/^https?:\/\//i.test(at) ? at : `https://${at}`); if (u.hostname.includes(".")) return u.origin; } catch { /* not an address */ }
  }
  return null;
}

/** Which stack one generator is written for, given the one the person chose. */
function stackFor(g: Generator, chosen: StackId | undefined, detected: StackId[]): { stack: StackId | null; stacks: StackId[] } {
  if (!g.stacks) return { stack: null, stacks: [] };
  const stacks = offeredStacks(detected, g.stacks);
  // A choice this fix cannot be written for falls back to what the scan found. When what was found
  // cannot say it either (compression on Vercel), it is not this product's to set: no fix, rather
  // than an nginx file for someone with no nginx.
  const best = chosen && stacks.includes(chosen) ? chosen
    : stacks.find((s) => detected.includes(s)) ?? (stacks.includes("generic") ? "generic" : detected.length === 0 ? stacks.find((s) => s === "nginx") ?? stacks[0] : null);
  return { stack: best ?? null, stacks };
}

export function renderParts(parts: Part[], stack: StackId, scan: KitScan, detected: StackId[]): FixFile[] {
  const config = parts.filter((p): p is ConfigPart => ["headers", "compression", "hide-server", "html-cache", "cookies"].includes(p.kind));
  const head = parts.filter((p): p is HeadPart => p.kind === "head");
  const edits = parts.filter((p): p is EditPart => p.kind === "edit");
  const files = parts.filter((p): p is FilePart => p.kind === "file").map((p) => p.file);
  const out = [...renderConfig(stack, config, scan.facts), ...(head.length > 0 ? renderHead(stack, head, scan.facts, detected) : []), ...files];
  for (const path of [...new Set(edits.map((e) => e.path))]) {
    const before = scan.facts?.repo?.files.find((f) => f.path === path)?.text;
    if (before === undefined) continue;
    const mine = edits.filter((e) => e.path === path);
    out.push({ path, language: mine[0]!.language, mode: "replace", note: "Your own file, whole, with the change made.", content: mine.reduce((text, e) => e.apply(text), before) });
  }
  return out;
}

export function buildFixKit(scan: KitScan, choice: { stack?: StackId } = {}): FixKit {
  const detected = detectStacks(scan);
  const byKey = new Map(scan.checks.map((c) => [c.checkKey, c]));
  const now = scan.now ?? new Date();
  const fixes: ReadyFix[] = [];
  const parts = new Map<string, Part[]>();
  const offered = new Set<StackId>();

  // A store listing is Apple's or Google's page: only the repository's own files are this product's to change.
  const store = Boolean(scan.inputUrl && detectStoreTarget(scan.inputUrl));
  for (const g of store ? CODE_GENERATORS : GENERATORS) {
    const open = (keys: readonly string[]) => keys.filter((k) => isOpen(byKey.get(k)?.status ?? ""));
    if (open(g.keys).length === 0) continue;
    const { stack, stacks } = stackFor(g, choice.stack, detected);
    if (g.stacks && !stack) continue;
    const ctx: KitContext = { scan, facts: scan.facts, stack: stack ?? detected[0] ?? "generic", detected, open, check: (k) => byKey.get(k), origin: originOf(scan), now };
    const draft = g.build(ctx);
    if (!draft || draft.appliesTo.length === 0) continue;
    const files = renderParts(draft.parts ?? [], ctx.stack, scan, detected);
    if (files.length === 0 && !draft.dns?.length && !draft.steps?.length) continue;
    stacks.forEach((s) => offered.add(s));
    parts.set(g.id, draft.parts ?? []);
    const text = [...files.map((f) => f.content), ...(draft.dns ?? []).map((r) => r.value)].join("\n");
    const mustCheck = [...(draft.mustCheck ?? [])];
    const blank = text.includes(PLACEHOLDER);
    if (blank && !mustCheck.some((m) => m.includes(PLACEHOLDER))) mustCheck.unshift(`Swap every ${PLACEHOLDER} for a real value.`);
    fixes.push({
      id: g.id, title: draft.title, why: draft.why, appliesTo: draft.appliesTo, files,
      parts: draft.parts ?? [], dns: draft.dns ?? [], steps: draft.steps ?? [],
      confidence: blank ? "check first" : draft.confidence,
      mustCheck, verify: draft.verify, caution: draft.caution ?? null, stack, stacks,
    });
  }

  const order = Object.keys(STACKS) as StackId[];
  const stacks = [...offered].sort((a, b) => (detected.indexOf(a) + 1 || 99) - (detected.indexOf(b) + 1 || 99) || order.indexOf(a) - order.indexOf(b));
  const fallback = detected.length > 0 ? stacks[0] : "generic";
  return { fixes, stacks, detected, stack: choice.stack && offered.has(choice.stack) ? choice.stack : fallback ?? "generic", complete: scan.facts !== null, scan, parts };
}

/** Every file of the kit, with fixes that share one written into it together. */
export function kitFiles(kit: FixKit): (FixFile & { fixes: string[] })[] {
  const byStack = new Map<StackId, ReadyFix[]>();
  for (const f of kit.fixes) {
    const s = f.stack ?? kit.stack;
    byStack.set(s, [...(byStack.get(s) ?? []), f]);
  }
  const out: (FixFile & { fixes: string[] })[] = [];
  for (const [stack, fixes] of byStack) {
    for (const file of renderParts(fixes.flatMap((f) => f.parts), stack, kit.scan, kit.detected)) {
      const from = fixes.filter((f) => f.files.some((x) => x.path === file.path)).map((f) => f.title);
      const same = out.find((x) => x.path === file.path);
      // Two different snippets for one file, such as Django's settings: one after the other.
      if (same) { same.content = `${same.content.replace(/\n*$/, "\n")}\n${file.content}`; same.fixes = [...new Set([...same.fixes, ...from])]; }
      else out.push({ ...file, fixes: from });
    }
  }
  return out;
}

export function kitDns(kit: FixKit): (DnsRecord & { fix: string })[] {
  return kit.fixes.flatMap((f) => f.dns.map((r) => ({ ...r, fix: f.title })));
}

/** The fixes for one issue, by the checks it groups. */
export function fixesFor(kit: FixKit | null | undefined, checkKeys: readonly string[]): ReadyFix[] {
  return kit ? kit.fixes.filter((f) => f.appliesTo.some((k) => checkKeys.includes(k))) : [];
}
