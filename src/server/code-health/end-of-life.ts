import { posix } from "node:path";
import { CATEGORIES } from "@/server/pulse-checks/categories";
import { isExampleOrFixturePath, isVendoredPath } from "@/server/pulse-checks/native-mobile";
import { eolInfo } from "@/server/system/eol";
import { fetchEolCycles, type EolCycle } from "@/server/system/registry";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { LockedPackage } from "./dependencies";

/**
 * The languages and frameworks a project runs on, against the day each stops getting security
 * fixes (endoflife.date, the same reader Settings → System uses for Foundry itself).
 *
 * Only a version the repository pins is read. ">=18" says what is allowed, not what runs, and a
 * test matrix says what a library supports, so neither is evidence of an old version in use.
 */

export interface RuntimePin {
  product: "nodejs" | "python" | "php" | "ruby" | "nextjs" | "django" | "laravel" | "rails";
  version: string;
  path: string;
  /** Only the build says so. What runs on the server may differ. */
  ciOnly: boolean;
}

const NAME: Record<RuntimePin["product"], string> = {
  nodejs: "Node.js", python: "Python", php: "PHP", ruby: "Ruby", nextjs: "Next.js", django: "Django", laravel: "Laravel", rails: "Ruby on Rails",
};
const PRODUCT_OF: Record<string, RuntimePin["product"]> = { node: "nodejs", nodejs: "nodejs", python: "python", php: "php", ruby: "ruby" };
const FRAMEWORK: Record<string, RuntimePin["product"]> = {
  "npm:next": "nextjs", "PyPI:django": "django", "Packagist:laravel/framework": "laravel", "RubyGems:rails": "rails",
};

/** The files `runtimePins` reads. */
export function isPinFile(path: string): boolean {
  if (isVendoredPath(path) || isExampleOrFixturePath(path)) return false;
  return /^(?:\.nvmrc|\.node-version|\.python-version|\.ruby-version|\.tool-versions|runtime\.txt|Gemfile|package\.json|composer\.json|(?:[\w.-]+\.)?Dockerfile(?:\.[\w.-]+)?|Containerfile)$/i.test(posix.basename(path)) ||
    /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$|(?:^|\/)\.gitlab-ci\.ya?ml$|(?:^|\/)\.circleci\/config\.ya?ml$/.test(path);
}

const VERSION = /^v?(\d{1,3}(?:\.\d{1,4}){0,2})$/;

/** Every pinned runtime and framework version, one per product and version. Pure. */
export function runtimePins(files: ReadonlyMap<string, string>, locked: readonly LockedPackage[]): RuntimePin[] {
  const out = new Map<string, RuntimePin>();
  const add = (product: RuntimePin["product"] | undefined, raw: string | undefined, path: string, ciOnly = false) => {
    const v = VERSION.exec(raw?.trim().replace(/^["']|["']$/g, "") ?? "")?.[1];
    if (!product || !v) return;
    const key = `${product}@${v}`;
    const prev = out.get(key);
    if (!prev || (prev.ciOnly && !ciOnly)) out.set(key, { product, version: v, path, ciOnly });
  };
  for (const [path, text] of files) {
    const base = posix.basename(path);
    const first = text.split("\n", 1)[0].trim();
    if (base === ".nvmrc" || base === ".node-version") add("nodejs", first, path);
    else if (base === ".python-version") add("python", first, path);
    else if (base === ".ruby-version") add("ruby", first.replace(/^ruby-/, ""), path);
    else if (base === "runtime.txt") add("python", /^python-(.+)$/.exec(first)?.[1], path);
    else if (base === ".tool-versions") {
      for (const m of text.matchAll(/^(nodejs|node|python|ruby|php)[ \t]+(\S+)/gm)) add(PRODUCT_OF[m[1]], m[2], path);
    } else if (base === "Gemfile") add("ruby", /^ruby[ \t]+["'](\d[\d.]*)["']/m.exec(text)?.[1], path);
    else if (base === "package.json" || base === "composer.json") {
      try {
        const json = JSON.parse(text) as { engines?: { node?: unknown }; volta?: { node?: unknown }; config?: { platform?: { php?: unknown } } };
        // "18", "18.x" and "18.17.0" name one line; ">=18" and "^18 || ^20" do not.
        if (base === "package.json") for (const v of [json.volta?.node, json.engines?.node]) add("nodejs", typeof v === "string" ? v.replace(/(?:\.[x*]){1,2}$/, "").replace(/^[~^=](?=\d+(?:\.\d+){0,2}$)/, "") : undefined, path);
        else add("php", typeof json.config?.platform?.php === "string" ? json.config.platform.php : undefined, path);
      } catch { /* not JSON: nothing pinned */ }
    } else if (/dockerfile|containerfile/i.test(base)) {
      for (const m of text.matchAll(/^FROM[ \t]+(?:--platform=\S+[ \t]+)?(?:[\w.-]+(?::\d+)?\/)*(node|python|php|ruby):v?(\d[\d.]*)/gim)) add(PRODUCT_OF[m[1].toLowerCase()], m[2].replace(/\.$/, ""), path);
    } else {
      for (const m of text.matchAll(/^[ \t-]*(node|python|php|ruby)-version[ \t]*:[ \t]*["']?(\d[\d.]*)(?:\.x)?["']?[ \t]*(?:#.*)?$/gm)) add(PRODUCT_OF[m[1]], m[2], path, true);
    }
  }
  for (const p of locked) if (p.direct !== false) add(FRAMEWORK[`${p.ecosystem}:${p.name.toLowerCase()}`], /^v?\d+(?:\.\d+){0,2}/.exec(p.version)?.[0], "the lockfile");
  return [...out.values()];
}

/** Every line of each pinned product, or null where endoflife.date could not be read. */
export async function eolCyclesFor(pins: readonly RuntimePin[], fetchImpl?: typeof fetch): Promise<Map<string, EolCycle[] | null>> {
  const products = [...new Set(pins.map((p) => p.product))];
  return new Map(await Promise.all(products.map(async (p) => [p, await fetchEolCycles(p, fetchImpl).then((c) => (Array.isArray(c) ? c : null)).catch(() => null)] as const)));
}

const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** The check, from the pins and the published dates. Pure. */
export function endOfLifeCheck(pins: readonly RuntimePin[], cycles: ReadonlyMap<string, EolCycle[] | null>, now: Date): PulseScanCheckInput {
  const base = { category: CATEGORIES.SECURITY, checkKey: "runtime_end_of_life", label: "The language and framework versions still get security fixes" } as const;
  if (pins.length === 0) {
    return { ...base, status: "INCONCLUSIVE", confidence: "LOW", detail: "The repository doesn't pin a version of Node.js, Python, PHP, Ruby, Next.js, Django, Laravel or Rails, so Pulse can't tell which one runs or when its support ends." };
  }
  const read = pins.map((pin) => ({ pin, info: eolInfo(pin.product, pin.version, cycles.get(pin.product) ?? null, now) }));
  const known = read.filter((r) => r.info.status !== "unknown");
  const name = (r: (typeof read)[number]) => `${NAME[r.pin.product]} ${r.info.cycle ?? r.pin.version}`;
  const ended = known.filter((r) => r.info.status === "ended");
  const soon = known.filter((r) => r.info.status === "soon" || r.info.status === "approaching");
  const newest = (r: (typeof read)[number]) => (r.info.newestCycle ? `, newest is ${r.info.newestCycle}` : "");
  if (known.length === 0) {
    return { ...base, status: "INCONCLUSIVE", confidence: "LOW", detail: `Support dates for ${read.map(name).join(", ")} could not be read from endoflife.date this time.` };
  }
  const parts: string[] = [];
  if (ended.length > 0) parts.push(`${ended.map((r) => `${name(r)} stopped getting security fixes${r.info.endsOn ? ` on ${day(r.info.endsOn)}` : ""} (set in ${r.pin.path}${r.pin.ciOnly ? ", used by the build" : ""}${newest(r)})`).join(". ")}.`);
  if (soon.length > 0) parts.push(`${soon.map((r) => `${name(r)} stops getting security fixes on ${day(r.info.endsOn!)} (set in ${r.pin.path}${newest(r)})`).join(". ")}.`);
  const unknown = read.filter((r) => r.info.status === "unknown");
  if (parts.length === 0) parts.push(`${known.map((r) => `${name(r)}${r.info.endsOn ? `, supported until ${day(r.info.endsOn)}` : ""}`).join("; ")}.`);
  if (unknown.length > 0) parts.push(`No support date was found for ${unknown.map(name).join(", ")}.`);
  const evidence = known.map((r) => `${NAME[r.pin.product]} ${r.pin.version} in ${r.pin.path}: ${r.info.endsOn ? `support ends ${r.info.endsOn}` : r.info.status}`).join("; ");
  const serious = ended.some((r) => !r.pin.ciOnly);
  return {
    ...base,
    status: serious ? "FAIL" : ended.length > 0 || soon.some((r) => r.info.status === "soon") ? "WARN" : "PASS",
    ...(ended.length > 0 ? { severity: serious ? ("MEDIUM" as const) : ("LOW" as const) } : {}),
    confidence: "HIGH",
    confidenceReason: "The version pinned in the repository, against the support dates on endoflife.date.",
    detail: parts.join(" "),
    evidence,
  };
}
