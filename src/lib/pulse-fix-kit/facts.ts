/**
 * What a scan writes down so a fix can be exact: the origins the page loads from, its own
 * title and logo, the DNS records its domain already has, and the repository's own config files.
 *
 * Collected by src/server/pulse-agents/fix-facts.ts and stored on the scan's `agentData`
 * (`resourceOrigins` and `fixFacts`). Everything is bounded, and nothing here is a cookie value
 * or a secret. An older scan has none of it: every fix has to cope with a missing part, and
 * `null` always means "Pulse could not look", never "there is none".
 */

/** Origins by the CSP directive that governs them. */
export interface ResourceOrigins {
  script: string[];
  style: string[];
  img: string[];
  font: string[];
  connect: string[];
  frame: string[];
  media: string[];
  manifest: string[];
  worker: string[];
  /** Where the page's forms post to, when that is not the page's own site. */
  form: string[];
  /** Pages whose requests and markup were read. */
  pages: string[];
  inlineScripts: number;
  /** `sha256-…` of each inline script, when there are few enough to list and they did not change between two reads. */
  inlineScriptHashes: string[] | null;
  /** `onclick="…"` and the like, which no hash or nonce can allow. */
  inlineHandlers: number;
  inlineStyles: number;
  wasm: boolean;
  /** Where the page itself lives, so `'self'` can stand for it. */
  self: string;
}

export interface SeenCookie {
  name: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: string | null;
}

export interface SeenElement {
  /** The element's own markup, shortened. */
  html: string;
  /** Text the page already uses for it: a placeholder, or words just before it. */
  hint: string | null;
  page: string;
}

export interface SiteFacts {
  /** Where the page ended up after redirects. */
  url: string;
  status: number | null;
  /** The response headers a fix reads, lower case. */
  headers: Record<string, string>;
  cookies: SeenCookie[];
  title: string | null;
  description: string | null;
  canonical: string | null;
  lang: string | null;
  /** The language the page's own words are in, when they plainly are. */
  textLang: string | null;
  siteName: string | null;
  ogTitle: string | null;
  ogDescription: string | null;
  ogImage: string | null;
  twitterCard: string | null;
  /** The logo the page shows or declares, as a full address. */
  logo: string | null;
  jsonLdTypes: string[];
  /** The business's own profiles the page links to. */
  profiles: string[];
  /** Features the page hands to an iframe (`allow="camera"`), so a policy must not switch them off. */
  allowedFeatures: string[];
  /** Fingerprinted files of the site's own, and how they are cached. */
  assets: { path: string; cacheControl: string | null }[];
  unlabelledFields: SeenElement[];
  imagesWithoutAlt: SeenElement[];
}

export interface PageFact {
  url: string;
  title: string | null;
  description: string | null;
}

export interface DnsFacts {
  /** The registrable domain the mail records belong to. */
  domain: string;
  /** The scanned host, when it is not the domain itself. */
  host: string;
  mx: string[] | null;
  spf: string[] | null;
  /** DNS lookups the record on the scanned name costs a receiver, nested includes counted (the limit is 10). */
  spfLookups: number | null;
  /** The host's own SPF, when the host is not the domain (or its www). */
  hostSpf: string[] | null;
  hostMx: string[] | null;
  dmarc: string[] | null;
  caa: string[] | null;
  mtaSts: string[] | null;
  tlsRpt: string[] | null;
  /** Sending services whose signing key is already published. */
  dkim: string[] | null;
  /** Who issued the certificate the site presents. */
  certificateIssuer: string | null;
}

export interface RepoFile {
  path: string;
  text: string;
}

export interface RepoFacts {
  repo: string;
  private: boolean | null;
  packageManager: "npm" | "pnpm" | "yarn" | "bun" | null;
  hasLockfile: boolean;
  scripts: string[];
  moduleType: "module" | "commonjs" | null;
  /** From `.nvmrc`, `.node-version` or package.json, when the repo says. */
  nodeVersion: string | null;
  nodeVersionFile: string | null;
  frameworks: string[];
  /** Package ecosystems by the name Dependabot uses, and the folders their manifests are in. */
  ecosystems: { ecosystem: string; directory: string }[];
  /** Languages by the name CodeQL uses. */
  codeqlLanguages: string[];
  /** Whole small files a fix edits. A file that seems to hold a secret is never kept. */
  files: RepoFile[];
  /** Files that exist but were not kept, so a fix never says "create" for one of them. */
  otherFiles: string[];
  committedEnvFiles: string[];
  /** `owner/action@ref` to the commit it points at: read from the repo or from GitHub, never guessed. */
  pins: Record<string, string>;
  /** A health route found in the source, as a path. */
  healthPath: string | null;
  /** Supabase tables the committed SQL creates without row-level security. Null when the SQL does not settle it. */
  openTables?: { name: string; file: string; surely: boolean; policies: number; ownerColumn: string | null }[] | null;
  /** The newest numbered Supabase migration, so a new one can be named to run after it. */
  lastMigration?: string | null;
}

export interface FixFacts {
  v: 1;
  site: SiteFacts | null;
  resourceOrigins: ResourceOrigins | null;
  /** Pages of the site the crawl read and got a real page from. */
  pages: PageFact[];
  /** Same-site links seen in total, to say how much of the site `pages` is. */
  linksFound: number;
  /** What the site answers for an address that does not exist. */
  missingPageStatus: number | null;
  dns: DnsFacts | null;
  repo: RepoFacts | null;
}

export function emptyFixFacts(): FixFacts {
  return { v: 1, site: null, resourceOrigins: null, pages: [], linksFound: 0, missingPageStatus: null, dns: null, repo: null };
}

/** The two keys the facts take up on `agentData`. */
export function fixFactsForAgentData(facts: FixFacts | null | undefined): Record<string, unknown> {
  if (!facts) return {};
  const { resourceOrigins, ...rest } = facts;
  return { fixFacts: rest, resourceOrigins };
}

export function fixFactsFrom(agentData: unknown): FixFacts | null {
  const a = agentData as { fixFacts?: Partial<FixFacts>; resourceOrigins?: ResourceOrigins | null } | null;
  if (!a?.fixFacts || a.fixFacts.v !== 1) return null;
  return { ...emptyFixFacts(), ...a.fixFacts, v: 1, resourceOrigins: a.resourceOrigins ?? null };
}

/** One scan can read a site and its repository; each half fills in its own part. */
export function mergeFixFacts(site: FixFacts | null | undefined, code: FixFacts | null | undefined): FixFacts | null {
  if (!site) return code ?? null;
  return code?.repo ? { ...site, repo: code.repo } : site;
}

/** A guest may open the scan, but not read a private repository's files through its fixes. */
export function withoutPrivateCode(facts: FixFacts): FixFacts {
  return facts.repo && facts.repo.private !== false ? { ...facts, repo: null } : facts;
}
