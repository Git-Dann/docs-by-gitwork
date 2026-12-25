/**
 * What a product is made of, read from its repository: the part of a handover a new developer
 * would otherwise work out by opening files for a day. Built by src/lib/pulse-map/build.ts, stored
 * on the scan's `agentData.productMap`. No AI: every line names the file it came from.
 *
 * Names only for settings. A value is never read into this, not even one from an example file.
 */

/** What stands between a stranger and an address, as far as the code shows. */
export interface MapGuard {
  /**
   * `signin` checks who is asking · `middleware` something in front of it does · `signature` the
   * sender signed it · `job` the scheduled-job secret · `key` a key or an unguessable link ·
   * `public` meant for anyone · `unclear` decided somewhere Pulse could not follow · `none` no
   * check seen, which is a line to read and not a verdict.
   */
  kind: "signin" | "middleware" | "signature" | "job" | "key" | "public" | "unclear" | "none";
  /** The helper, file or setting that shows it. */
  by: string | null;
  /** The methods this is true of, when the others are better protected. */
  only?: string[];
  /** It can change data, no check was seen, and nothing says it is meant to be open. */
  openWrite?: boolean;
}

export interface MapRoute {
  path: string;
  file: string;
  /** Set for an API address, when the file was read. */
  methods: string[] | null;
  /** Worked out from a full copy of the code only, so absent on an older or a part-read scan. */
  guard?: MapGuard;
  /** What it shows, where its name does not say. In Pulse's words. */
  note?: string;
}

/** Routes that belong together: everything under /billing, say. */
export interface MapArea {
  name: string;
  routes: MapRoute[];
  /** Routes in the area beyond the ones listed. */
  more: number;
}

export interface MapModel {
  name: string;
  fields: number;
  /** Other models it points at. */
  links: string[];
  file: string;
  /** What its fields look like they hold about a person, from their names. Absent on an older scan. */
  personal?: string[];
}

export interface MapService {
  name: string;
  what: string;
  /** The package, setting or file that shows it is used. */
  because: string;
}

export interface MapJob {
  name: string;
  /** In words where the schedule is a common one, otherwise the cron line itself. */
  when: string;
  file: string;
}

export interface MapSetting {
  name: string;
  /** Listed in an example file, so a new developer knows to ask for it. */
  documented: boolean;
  /** Sent to the browser by its framework, so it can never hold a secret. */
  inBrowser: boolean;
  /** Up to three files that read it. */
  files: string[];
  /** How an app is given it, when that is not a `.env` file: "--dart-define", "local.properties". */
  how?: string;
}

/** A file the product needs that is not in its repository, so somebody has to hand it over. */
export interface MapFile {
  /** Where it goes. */
  path: string;
  what: string;
}

/** Something an app asks its user to allow, and the file that asks. */
export interface MapPermission {
  name: string;
  file: string;
}

/** Said in place of a map, or above part of one, when Pulse can't read this kind of project. */
export interface MapUnmapped {
  /** "C#", "Unity". Null when Pulse can't tell. */
  kind: string | null;
  /** True when nothing was mapped. False when this is most of the project and the map is the rest. */
  all: boolean;
  /** Some of what was read, so it is plain how little that was. */
  read: string[];
}

export interface MapGap {
  title: string;
  /** What to do about it. */
  fix: string;
}

export interface ProductMap {
  version: 1;
  repo: string;
  about: string | null;
  /** Where each app or package lives, in a repository with more than one. */
  apps: { name: string; path: string; what: string }[];
  stack: { name: string; version: string | null; what: string }[];
  pages: MapArea[];
  pageCount: number;
  /** What to call `pages` when they are not a website's: an app has screens, a WordPress theme templates. */
  pageWord?: "Screens" | "Templates" | "Pages and screens";
  api: MapArea[];
  apiCount: number;
  /** Addresses that can change data where no check was seen. Present only when every one was looked at. */
  openWrites?: MapRoute[];
  /** False when routes are declared in code Pulse only part read, so the list may be short. */
  routesComplete: boolean;
  models: MapModel[];
  modelCount: number;
  services: MapService[];
  jobs: MapJob[];
  settings: MapSetting[];
  run: { needs: string[]; steps: { command: string; what: string }[]; other: { command: string; what: string }[]; files?: MapFile[] };
  /** What an app asks its user to allow. */
  permissions?: MapPermission[];
  /** Files worth opening first, with the reason. */
  start: { path: string; why: string }[];
  docs: { path: string; what: string }[];
  /** What a new developer would get stuck on. */
  gaps: MapGap[];
  read: { files: number; of: number; truncated: boolean };
  /** Present when Pulse can't map this project, or most of it. Absent on an older scan: see `unmappedWords`. */
  unmapped?: MapUnmapped;
  /** What Pulse does not read in this kind of project, to finish "Pulse does not read …". */
  unread?: string;
}
