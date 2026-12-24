import type { FixFacts } from "./facts";
import type { StackId } from "./stacks";

/** What an unknown value is written as. Every one is listed in the fix's "Check first". */
export const PLACEHOLDER = "REPLACE_ME";

export interface KitCheck {
  checkKey: string;
  status: string;
  detail?: string | null;
  evidence?: string | null;
}

export interface KitScan {
  projectName: string;
  inputUrl?: string | null;
  inputGithubRepo?: string | null;
  techStack?: string[] | null;
  checks: KitCheck[];
  facts: FixFacts | null;
  /** The time the kit is written for; only expiry dates use it. */
  now?: Date;
}

/**
 * How a file meets what is already there.
 * create: nothing is there yet. merge: add this to a file you have. replace: the repository's own
 * file, whole, with the change made.
 */
export type FileMode = "create" | "merge" | "replace";

export interface FixFile {
  path: string;
  language: string;
  content: string;
  mode: FileMode;
  /** Where it goes, when the path alone does not say. */
  note?: string;
}

export interface DnsRecord {
  type: "TXT" | "CAA" | "CNAME";
  /** The full name. Some providers want only the part before the domain. */
  name: string;
  value: string;
  action: "add" | "replace";
  /** The record this one takes the place of. */
  replaces?: string;
}

/** Pieces of server or framework configuration. Fixes hand these over so several can share one file. */
export type ConfigPart =
  | { kind: "headers"; /** "/" is every address; anything else is a folder, such as "/assets/". */ path: string; set: [string, string][] }
  | { kind: "compression" }
  | { kind: "html-cache"; value: string }
  | { kind: "hide-server" }
  | { kind: "cookies"; cookies: { name: string; httpOnly: boolean; sameSite: "Lax" }[] };

export interface HeadPart {
  kind: "head";
  /** The language code for the page's html element. */
  lang?: string;
  canonical?: { self: string };
  share?: {
    title: string | null;
    description: string | null;
    image: string | null;
    url: string;
    siteName: string | null;
    /** Tags the page already sends, which plain HTML must not repeat. */
    have: string[];
  };
  organization?: { name: string | null; url: string; logo: string | null; sameAs: string[] };
}

export interface FilePart {
  kind: "file";
  file: FixFile;
}

/** A change to a file the repository already has. Several can apply to one file, in order. */
export interface EditPart {
  kind: "edit";
  path: string;
  language: string;
  apply: (text: string) => string;
}

export type Part = ConfigPart | HeadPart | FilePart | EditPart;

/** What a generator returns; `finish` turns it into a ReadyFix. */
export interface FixDraft {
  title: string;
  why: string;
  appliesTo: string[];
  parts?: Part[];
  dns?: DnsRecord[];
  /** What to do, in order, when files alone are not the whole fix. */
  steps?: string[];
  confidence: "ready" | "check first";
  mustCheck?: string[];
  verify: string[];
  /** Set when a wrong version of this can lock people out or lose mail. */
  caution?: string;
}

export interface ReadyFix extends Required<Omit<FixDraft, "caution">> {
  id: string;
  caution: string | null;
  files: FixFile[];
  /** What it is written for, or null when it is the same everywhere. */
  stack: StackId | null;
  stacks: StackId[];
}

export interface Generator {
  id: string;
  /** Every check it can close. It is offered only while one of them is open. */
  keys: readonly string[];
  /** The stacks it can be written for. Absent when it does not depend on one. */
  stacks?: readonly StackId[];
  build: (ctx: KitContext) => FixDraft | null;
}

export interface KitContext {
  scan: KitScan;
  facts: FixFacts | null;
  stack: StackId;
  /** Everything the scan says about what this runs on. */
  detected: StackId[];
  /** `keys` that are open on this scan. */
  open: (keys: readonly string[]) => string[];
  check: (key: string) => KitCheck | undefined;
  /** The site's own origin, or null for a repository scanned on its own. */
  origin: string | null;
  now: Date;
}
