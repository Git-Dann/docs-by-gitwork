/**
 * Which language's tools to name in the advice for a scan's code.
 *
 * Read from what every scan already stores (its stack and its platform), so an old scan gets the
 * right words too. A project that is two things at once, or that Pulse could not place, gets null
 * and the general advice: naming no tool beats naming the wrong one.
 *
 * Kept apart from the guidance, which is too big for the browser, because the ready-made fixes
 * need it as well.
 */

export const ECOSYSTEMS = ["js", "python", "php", "ruby", "go", "java", "dotnet", "rust", "android", "swift", "dart"] as const;
export type Ecosystem = (typeof ECOSYSTEMS)[number];

/** Languages other than JavaScript, as `languageTechStack` names them. */
const LANGUAGES: Record<string, Ecosystem> = {
  python: "python", php: "php", ruby: "ruby", go: "go", "java / kotlin": "java", ".net": "dotnet", rust: "rust", swift: "swift", dart: "dart",
};

/** Labels that mean JavaScript is a real part of the product. Tailwind isn't one: Laravel and Django use it too. */
const JAVASCRIPT = new Set([
  "next.js", "react", "vue", "svelte", "nuxt.js", "remix", "gatsby", "express", "fastify", "hono", "typescript",
  "clerk", "nextauth", "prisma", "drizzle", "lovable", "chrome extension",
]);

export interface EcosystemSource {
  /** `PulseScan.techStack`: stored as JSON, so read as anything. */
  techStack?: unknown;
  platform?: string | null;
}

export function ecosystemOf({ techStack, platform }: EcosystemSource): Ecosystem | null {
  const stack = Array.isArray(techStack) ? techStack.filter((t): t is string => typeof t === "string").map((t) => t.toLowerCase()) : [];
  const has = (label: string) => stack.includes(label);

  // An app first: a combined scan's stack also lists what its website is made with.
  if (has("react native")) return "js";
  if (has("flutter")) return "dart";
  const ios = has("ios");
  const android = has("android");
  if (ios && android) return null;
  if (ios) return "swift";
  if (android) return "android";

  const languages = [...new Set(stack.flatMap((t) => LANGUAGES[t] ?? []))];
  const javascript = stack.some((t) => JAVASCRIPT.has(t));
  if (languages.length + (javascript ? 1 : 0) > 1) return null;
  if (languages[0]) return languages[0];
  if (javascript) return "js";

  if (platform === "IOS_APP") return "swift";
  if (platform === "ANDROID_APP") return "android";
  if (platform === "CHROME_EXTENSION") return "js";
  return null;
}
