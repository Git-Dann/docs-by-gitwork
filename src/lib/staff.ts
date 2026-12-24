/**
 * Staff (formerly Code): the people roster — everyone on the team, not only developers.
 * See CLAUDE.md §87 and docs/multi-tenant-roadmap.md, Phase 1.
 *
 * A person on the roster is a workspace member (someone who signs in), a Staff record
 * (the Candidate row: job title, clients, rates, CV…), or both, linked by
 * Candidate.memberId. Pure and framework-free, so the server, the page and the demo
 * share the same rules.
 */

// One CSV rule for every export: quoted on " , \n \r, and formula-looking text neutralised (§430).
import { csvCell } from "@/lib/payments-rules";
import { isISODate } from "@/lib/calendar-date";

export const EMPLOYMENT_TYPES = ["EMPLOYEE", "DIRECTOR", "CONTRACTOR", "FREELANCER"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const EMPLOYMENT_TYPE_LABEL: Record<EmploymentType, string> = {
  EMPLOYEE: "Employee",
  DIRECTOR: "Director",
  CONTRACTOR: "Contractor",
  FREELANCER: "Freelancer",
};

/**
 * Who counts as Gitwork's own staff: employed by it or a director of it, and not a developer.
 * Contractors, freelancers and anyone without a Staff record are "everyone else". Siân (People
 * & office) looks after these people only — their leave, their HR records (Dan, Nov 2026:
 * "Hassaan and Syed are not Gitwork"). One rule, used by Staff → People and by
 * src/server/backstage-people.ts, so the page and her approvals can't disagree.
 */
export const GITWORK_EMPLOYMENT_TYPES = ["EMPLOYEE", "DIRECTOR"] as const;

export function isGitworkStaff(p: { employmentType: string | null | undefined; isDeveloper: boolean }): boolean {
  return !p.isDeveloper && (GITWORK_EMPLOYMENT_TYPES as readonly string[]).includes(p.employmentType ?? "");
}

export function isEmploymentType(value: unknown): value is EmploymentType {
  return typeof value === "string" && (EMPLOYMENT_TYPES as readonly string[]).includes(value);
}

const DAY_MS = 86_400_000;

/**
 * Whether a placement is still on: no end date, or one that hasn't passed. An end date picked in
 * the form is stored as that day's midnight and is their last day, so it counts until the day is
 * over; taking someone off a client ends it at that moment, so it counts until then. One rule for
 * People, the profile, the Developer card and the client pickers.
 */
export function isCurrentPlacement(endDate: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!endDate) return true;
  const end = new Date(endDate).getTime();
  return (end % DAY_MS === 0 ? end + DAY_MS : end) > now.getTime();
}

/** `isCurrentPlacement` as a query, for reading or ending only what's still on. */
export function currentPlacementWhere(now: Date = new Date()) {
  const today = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
  return { OR: [{ endDate: null }, { endDate: { gt: now } }, { endDate: today }] };
}

export interface StaffClient {
  name: string;
  slug: string | null;
}

/** One person on the roster. */
export interface StaffPerson {
  /** Stable React key: `m:<memberId>` or `r:<recordId>`. */
  key: string;
  memberId: string | null;
  recordId: string | null;
  name: string;
  preferredName: string | null;
  pronouns: string | null;
  email: string | null;
  avatarUrl: string | null;
  /** Their role in Foundry, or null when they have a record but no account. */
  role: string | null;
  /** A business's own role they hold (its key), when they have one; `role` is then its rank. */
  customRole?: string | null;
  jobTitle: string | null;
  department: string | null;
  employmentType: EmploymentType | null;
  startDate: string | null;
  managerRecordId: string | null;
  managerName: string | null;
  /** Listed under Code → Developers: marked as one, or has a GitHub handle. */
  isDeveloper: boolean;
  /** Has a GitHub handle (which lists them as a developer whatever the switch says). */
  hasGithubHandle: boolean;
  primaryStack: string | null;
  currentClients: StaffClient[];
  /**
   * The Portal clients they're PLACED on (open placements), by id. `currentClients` also lists
   * clients a member leads, which aren't placements, so the Clients picker on a card reads this.
   */
  placedClientIds?: string[];
  /** Set only in the archived view: when they were archived (membership or record). */
  archivedAt: string | null;
}

export interface StaffRoster {
  people: StaffPerson[];
  departments: string[];
}

/** Editable Staff details (PATCH /api/staff/[recordId]). */
export interface StaffDetailsUpdate {
  preferredName?: string | null;
  pronouns?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  employmentType?: EmploymentType | null;
  startDate?: string | null;
  managerRecordId?: string | null;
  /** Listed under Code → Developers. */
  isDeveloper?: boolean;
  /**
   * Remove a GitHub handle that's wrong (e.g. it names someone else). A handle lists them as a
   * developer whatever `isDeveloper` says, so this is the only way to undo one from the screen.
   */
  removeGithubHandle?: boolean;
}

/** Roster order: by name, ignoring case and accents. */
export function sortStaff(people: StaffPerson[]): StaffPerson[] {
  const collator = new Intl.Collator("en-GB", { sensitivity: "base" });
  return [...people].sort((a, b) => collator.compare(a.name, b.name));
}

export interface StaffFilter {
  q?: string;
  department?: string | null;
  employmentType?: EmploymentType | null;
  /** "account" = signs in to Foundry, "no-account" = a record only, "no-record" = signs in, no profile yet. */
  presence?: "account" | "no-account" | "no-record" | null;
  /** A client's name, or NO_CLIENT for people on none. */
  client?: string | null;
}

/** The Client filter's "not on a client" choice. */
export const NO_CLIENT = "__none__";

export function filterStaff(people: StaffPerson[], filter: StaffFilter): StaffPerson[] {
  const q = filter.q?.trim().toLowerCase();
  return people.filter((p) => {
    if (filter.department && p.department !== filter.department) return false;
    if (filter.employmentType && p.employmentType !== filter.employmentType) return false;
    if (filter.presence === "account" && !p.memberId) return false;
    if (filter.presence === "no-account" && p.memberId) return false;
    if (filter.presence === "no-record" && p.recordId) return false;
    if (filter.client === NO_CLIENT && p.currentClients.length > 0) return false;
    if (filter.client && filter.client !== NO_CLIENT && !p.currentClients.some((c) => c.name === filter.client)) return false;
    if (q) {
      const hay = [p.name, p.preferredName, p.email, p.jobTitle, p.department, p.primaryStack, ...p.currentClients.map((c) => c.name)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** Distinct, sorted client names across the roster, for the Client filter. */
export function clientsOfRoster(people: StaffPerson[]): string[] {
  return [...new Set(people.flatMap((p) => p.currentClients.map((c) => c.name)))].sort((a, b) => a.localeCompare(b));
}

/** Distinct, sorted department names, for the filter. */
export function departmentsOf(people: StaffPerson[]): string[] {
  return [...new Set(people.map((p) => p.department).filter((d): d is string => Boolean(d)))].sort((a, b) =>
    a.localeCompare(b),
  );
}

/**
 * Validates and normalises a details update. Returns an error message for the first bad
 * field. Blank strings clear a field. Dates must be YYYY-MM-DD (a calendar date, no time).
 */
export function normaliseStaffDetails(input: StaffDetailsUpdate): { ok: true; value: StaffDetailsUpdate } | { ok: false; error: string } {
  const out: StaffDetailsUpdate = {};
  const text = (v: string | null | undefined, max: number, label: string): string | null | { error: string } => {
    if (v === null || v === undefined) return null;
    const t = v.trim();
    if (!t) return null;
    if (t.length > max) return { error: `${label} must be ${max} characters or fewer` };
    return t;
  };
  for (const [key, max, label] of [
    ["preferredName", 80, "Preferred name"],
    ["pronouns", 30, "Pronouns"],
    ["jobTitle", 80, "Job title"],
    ["department", 60, "Department"],
  ] as const) {
    if (input[key] !== undefined) {
      const r = text(input[key], max, label);
      if (r && typeof r === "object") return { ok: false, error: r.error };
      out[key] = r;
    }
  }
  if (input.employmentType !== undefined) {
    if (input.employmentType !== null && !isEmploymentType(input.employmentType)) {
      return { ok: false, error: "Employment type must be Employee, Director, Contractor or Freelancer" };
    }
    out.employmentType = input.employmentType;
  }
  if (input.startDate !== undefined) {
    if (input.startDate === null || input.startDate === "") out.startDate = null;
    else if (!isISODate(input.startDate)) {
      return { ok: false, error: "Start date must be a real date (YYYY-MM-DD)" };
    } else out.startDate = input.startDate;
  }
  if (input.managerRecordId !== undefined) out.managerRecordId = input.managerRecordId || null;
  if (input.isDeveloper !== undefined) out.isDeveloper = input.isDeveloper === true;
  if (input.removeGithubHandle === true) out.removeGithubHandle = true;
  return { ok: true, value: out };
}

export type StaffSortKey = "name" | "jobTitle" | "startDate";

/**
 * Sorts by one column. A person with no value (no job title, no start date) goes last in
 * BOTH directions, so a column is never led by a run of blanks. Ties fall back to name.
 */
export function sortStaffBy(people: StaffPerson[], key: StaffSortKey, dir: "asc" | "desc"): StaffPerson[] {
  const collator = new Intl.Collator("en-GB", { sensitivity: "base" });
  const val = (p: StaffPerson): string | null => {
    if (key === "name") return p.name;
    if (key === "jobTitle") return p.jobTitle ?? (p.isDeveloper && p.primaryStack ? `${p.primaryStack} developer` : null);
    return p.startDate;
  };
  const sign = dir === "asc" ? 1 : -1;
  return [...people].sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (va === null && vb !== null) return 1;
    if (vb === null && va !== null) return -1;
    if (va !== null && vb !== null) {
      const c = collator.compare(va, vb);
      if (c !== 0) return c * sign;
    }
    return collator.compare(a.name, b.name);
  });
}

// ── Grouping, org chart, export (People as cards) ──────────────────────────────

export type StaffGroupId = "admins" | "staff" | "developers" | "guests" | "no-login";

export const STAFF_GROUP_LABEL: Record<StaffGroupId, string> = {
  admins: "Admins",
  staff: "Staff",
  developers: "Developers",
  guests: "Guests",
  "no-login": "No login",
};

const GROUP_ORDER: StaffGroupId[] = ["admins", "staff", "developers", "guests", "no-login"];

/** Which heading someone sits under: their Foundry role, or "No login" for a record only. */
export function staffGroupOf(p: Pick<StaffPerson, "role">): StaffGroupId {
  switch (p.role) {
    case "SUPER_ADMIN":
    case "ADMIN":
      return "admins";
    case "STAFF":
      return "staff";
    case "DEVELOPER":
      return "developers";
    case "GUEST":
      return "guests";
    default:
      return p.role ? "staff" : "no-login";
  }
}

/**
 * For someone who looks after Gitwork's own staff (People & office, Siân): Gitwork's people
 * first, everyone else apart so it can be folded away. `isGitworkStaff` decides, the same rule
 * Backstage uses for whose leave she handles.
 */
export function splitGitworkStaff(people: StaffPerson[]): { gitwork: StaffPerson[]; others: StaffPerson[] } {
  const gitwork: StaffPerson[] = [];
  const others: StaffPerson[] = [];
  for (const p of people) (isGitworkStaff(p) ? gitwork : others).push(p);
  return { gitwork, others };
}

/** People under their headings, in heading order, keeping the order they came in. Empty groups are left out. */
export function groupStaff(people: StaffPerson[]): Array<{ id: StaffGroupId; label: string; people: StaffPerson[] }> {
  const by = new Map<StaffGroupId, StaffPerson[]>();
  for (const p of people) {
    const g = staffGroupOf(p);
    by.set(g, [...(by.get(g) ?? []), p]);
  }
  return GROUP_ORDER.filter((g) => by.has(g)).map((g) => ({ id: g, label: STAFF_GROUP_LABEL[g], people: by.get(g)! }));
}

export interface OrgNode {
  person: StaffPerson;
  reports: OrgNode[];
}

/**
 * The org chart, drawn from each record's manager. A manager who isn't on the list
 * (archived, or not on this view) makes their reports roots rather than vanishing, and
 * a loop (A manages B manages A) is broken rather than recursing forever.
 */
export function buildOrgTree(people: StaffPerson[]): OrgNode[] {
  const byRecord = new Map(people.filter((p) => p.recordId).map((p) => [p.recordId!, p]));
  const children = new Map<string, StaffPerson[]>();
  const roots: StaffPerson[] = [];
  for (const p of people) {
    const m = p.managerRecordId;
    if (m && byRecord.has(m) && m !== p.recordId) children.set(m, [...(children.get(m) ?? []), p]);
    else roots.push(p);
  }
  const seen = new Set<string>();
  const build = (p: StaffPerson): OrgNode => {
    seen.add(p.key);
    const kids = (p.recordId ? children.get(p.recordId) ?? [] : []).filter((k) => !seen.has(k.key));
    return { person: p, reports: sortStaff(kids).map(build) };
  };
  const tree = sortStaff(roots).map(build);
  // Anyone only reachable through a loop becomes a root, so nobody is dropped.
  for (const p of sortStaff(people)) if (!seen.has(p.key)) tree.push(build(p));
  return tree;
}

export interface OrgTier {
  /** "leadership", a built-in group ("admins", "staff", "developers", "guests", "no-login"),
   *  or "role:<key>" for a business's own role. */
  id: string;
  label: string;
  nodes: OrgNode[];
}

/** What the org chart needs to know about the business's roles (Settings → Roles). */
export interface OrgRoleName {
  key: string;
  label: string;
  /** The built-in role that carries this one's rank. */
  level: string;
  builtIn: boolean;
  archived?: boolean;
  /** Foundry's own name, for a built-in role the business has renamed. */
  defaultLabel?: string;
}

const RANKED: { role: string; group: StaffGroupId }[] = [
  { role: "ADMIN", group: "admins" },
  { role: "STAFF", group: "staff" },
  { role: "DEVELOPER", group: "developers" },
];

/**
 * The org chart's tiers. Gitwork has no list of who manages whom: the admins are the
 * managers. So anyone without a manager is placed by role: Super Admins as leadership, then
 * each role in rank order. Someone whose manager IS set hangs under that person instead, so a
 * real reporting line always wins over the default.
 *
 * The tiers follow Settings → Roles (§391): a renamed role is headed by its new name, and a
 * business's own role is a tier of its own, straight after the built-in role it ranks like,
 * rather than folded into "Staff". Without the roles (still loading, or a viewer who can't
 * read them) the headings are Foundry's own.
 */
export function orgTiers(tree: OrgNode[], roles: readonly OrgRoleName[] = []): OrgTier[] {
  const live = new Map(roles.filter((r) => !r.archived).map((r) => [r.key, r]));
  const tierOf = (p: StaffPerson): string => {
    if (p.role === "SUPER_ADMIN") return "leadership";
    const own = p.customRole ? live.get(p.customRole) : undefined;
    if (own && !own.builtIn) return `role:${own.key}`;
    if (p.role === "ADMIN") return "admins";
    return staffGroupOf(p);
  };
  const by = new Map<string, OrgNode[]>();
  for (const n of tree) {
    const id = tierOf(n.person);
    by.set(id, [...(by.get(id) ?? []), n]);
  }

  // A built-in role keeps its plural heading until the business renames it.
  const builtInLabel = (role: string, group: StaffGroupId) => {
    const r = live.get(role);
    return r && r.defaultLabel && r.label.trim() && r.label !== r.defaultLabel ? r.label : STAFF_GROUP_LABEL[group];
  };
  const own = (level: string) =>
    [...live.values()]
      .filter((r) => !r.builtIn && r.level === level)
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((r) => ({ id: `role:${r.key}`, label: r.label }));

  const order: { id: string; label: string }[] = [
    { id: "leadership", label: "Leadership" },
    ...RANKED.flatMap(({ role, group }) => [{ id: group, label: builtInLabel(role, group) }, ...own(role)]),
    { id: "guests", label: builtInLabel("GUEST", "guests") },
    ...own("GUEST"),
    { id: "no-login", label: STAFF_GROUP_LABEL["no-login"] },
  ];
  return order.filter((o) => by.has(o.id)).map((o) => ({ ...o, nodes: by.get(o.id)! }));
}


/** The roster as CSV (no rates, no personal details): what an accountant or a spreadsheet needs. */
export function staffToCsv(people: StaffPerson[]): string {
  const header = ["Name", "Email", "Role", "Job title", "Department", "Type", "Started", "Manager", "Clients"];
  const rows = people.map((p) => [
    p.name,
    p.email,
    p.role ?? "No login",
    p.jobTitle,
    p.department,
    p.employmentType ? EMPLOYMENT_TYPE_LABEL[p.employmentType] : null,
    p.startDate,
    p.managerName,
    p.currentClients.map((c) => c.name).join("; "),
  ]);
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
}

// ── Group by (§359) ─────────────────────────────────────────────────────────────

export type StaffGroupBy = "role" | "client" | "department";

export const STAFF_GROUP_BY_LABEL: Record<StaffGroupBy, string> = {
  role: "Role",
  client: "Client",
  department: "Department",
};

/**
 * People under headings of the chosen kind, keeping the order they came in.
 * - role: Admins, Staff, Developers, Guests, No login (`groupStaff`).
 * - client: one heading per client, A–Z, then "Not on a client". Someone on two clients is
 *   under both: the point of this view is who works on what.
 * - department: A–Z, then "No department".
 */
export function groupStaffBy(people: StaffPerson[], by: StaffGroupBy): Array<{ id: string; label: string; people: StaffPerson[] }> {
  if (by === "role") return groupStaff(people);
  const by_ = new Map<string, StaffPerson[]>();
  const none: StaffPerson[] = [];
  for (const p of people) {
    const keys = by === "client" ? [...new Set(p.currentClients.map((c) => c.name))] : p.department ? [p.department] : [];
    if (!keys.length) none.push(p);
    for (const k of keys) by_.set(k, [...(by_.get(k) ?? []), p]);
  }
  const groups = [...by_.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((k) => ({ id: `${by}:${k}`, label: k, people: by_.get(k)! }));
  if (none.length) groups.push({ id: `${by}:none`, label: by === "client" ? "Not on a client" : "No department", people: none });
  return groups;
}
