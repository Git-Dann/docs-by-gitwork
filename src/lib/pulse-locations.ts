/**
 * Where in the code a finding points, read out of what the check said. PURE.
 *
 * Checks quote paths in their detail or evidence ("src/auth.ts:42", "Repository evidence: …").
 * Anything that is not plainly a file in a repository is left out: a wrong pin on someone's pull
 * request is worse than none.
 */
export interface CodeLocation { path: string; line: number | null }

const EXT = "(?:tsx?|jsx?|mjs|cjs|vue|svelte|astro|py|rb|php|go|rs|java|kts?|swift|mm?|dart|cs|sql|prisma|graphql|ya?ml|toml|json|xml|plist|gradle|properties|entitlements|html?|css|scss|sh|tf|env|lock|md)";
const PATH = new RegExp(String.raw`(?<![\w@./:-])((?:[\w@.()[\]+-]{1,80}/){0,12}[\w@.()[\]+-]{0,80}\.${EXT}|(?:[\w@.()[\]+-]{1,80}/){0,12}Dockerfile)(?::(\d{1,6}))?(?![\w/])`, "g");

export function codeLocations(check: { detail?: string | null; evidence?: string | null }, max = 5): CodeLocation[] {
  const out = new Map<string, CodeLocation>();
  // Structured evidence describes a rendered page, not a file.
  const evidence = check.evidence && !/^\s*[{[]/.test(check.evidence) ? check.evidence : "";
  for (const text of [evidence, check.detail ?? ""]) {
    // Addresses have paths of their own: they are pages, not files.
    const plain = text.slice(0, 20_000).replace(/\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s"'<>)]+/gi, " ");
    for (const m of plain.matchAll(PATH)) {
      const path = m[1]!;
      const line = m[2] ? Number(m[2]) : null;
      // A bare name ("package.json", "next.js") is only a place when it carries a line number or
      // is one of the few files that live at the root.
      if (!path.includes("/") && line === null && !ROOT_FILE.test(path)) continue;
      const seen = out.get(path);
      if (!seen) out.set(path, { path, line });
      else if (seen.line === null && line !== null) seen.line = line;
      if (out.size >= max) return [...out.values()];
    }
  }
  return [...out.values()];
}
const ROOT_FILE = /^(?:Dockerfile|package\.json|docker-compose\.ya?ml|compose\.ya?ml|next\.config\.\w+|vite\.config\.\w+|requirements\.txt|pyproject\.toml|composer\.json|vercel\.json|netlify\.toml|app\.json|pubspec\.yaml)$/;
