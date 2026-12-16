/**
 * The Team page's org chart (§356): a family tree of a client's product leads and developers.
 *
 * Each person hangs under someone else on the same team. The line comes from, in order:
 *  1. this client's chart (`ClientWiki.teamChart`, set on the page): { childKey: parentKey },
 *     where "" puts them at the top on purpose;
 *  2. their Staff manager (`managerKey`), when that person is on this team too;
 *  3. nobody: they sit at the top.
 * A line that would make a loop is dropped, so a bad save can never hang the page.
 *
 * A person may also answer to a second lead (§361): stored in the same chart as
 * { "+childKey": otherParentKey }. That line is drawn, dashed, but the person is placed under
 * their first; someone at the top has no second line.
 *
 * Keys are "u:<userId>" for anyone with a login, else "c:<staffRecordId>", so a lead who is also
 * placed as a developer appears once.
 */

export interface ChartMember {
  key: string;
  managerKey?: string | null;
}

export interface TeamTreeNode<T extends ChartMember> {
  member: T;
  children: TeamTreeNode<T>[];
}

const KEY_RE = /^[uc]:[A-Za-z0-9_-]{1,64}$/;
/** The chart key holding someone's second lead (§361). */
export const ALSO_PREFIX = "+";
export const alsoKey = (key: string) => `${ALSO_PREFIX}${key}`;

export function teamMemberKey(userId: string | null, recordId: string | null): string {
  return userId ? `u:${userId}` : `c:${recordId ?? ""}`;
}

/** The stored chart, keeping only well-formed keys. Anything else reads as no chart. */
export function readTeamChart(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, p] of Object.entries(v as Record<string, unknown>)) {
    if (typeof p !== "string") continue;
    if (k.startsWith(ALSO_PREFIX)) {
      // A second lead always names someone; "" would mean nothing.
      if (KEY_RE.test(k.slice(ALSO_PREFIX.length)) && KEY_RE.test(p)) out[k] = p;
      continue;
    }
    if (!KEY_RE.test(k)) continue;
    if (p !== "" && !KEY_RE.test(p)) continue;
    out[k] = p;
  }
  return out;
}

/** Leads first, then developers, each person once (the first time they appear). */
export function dedupeTeam<T extends ChartMember>(...lists: readonly (readonly T[])[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const list of lists) {
    for (const m of list) {
      if (seen.has(m.key)) continue;
      seen.add(m.key);
      out.push(m);
    }
  }
  return out;
}

/** Each person's parent key on this team, or null for the top. Loops are broken. */
export function teamParents<T extends ChartMember>(members: readonly T[], chart: Record<string, string>): Map<string, string | null> {
  const keys = new Set(members.map((m) => m.key));
  const parents = new Map<string, string | null>();
  for (const m of members) {
    const set = Object.prototype.hasOwnProperty.call(chart, m.key) ? chart[m.key] : undefined;
    const want = set !== undefined ? set || null : (m.managerKey ?? null);
    parents.set(m.key, want && want !== m.key && keys.has(want) ? want : null);
  }
  // Break loops: walk up from each person; a walk that comes back to itself cuts its own line.
  for (const m of members) {
    const seen = new Set<string>([m.key]);
    let at = parents.get(m.key) ?? null;
    while (at) {
      if (seen.has(at)) {
        parents.set(m.key, null);
        break;
      }
      seen.add(at);
      at = parents.get(at) ?? null;
    }
  }
  return parents;
}

/**
 * Each person's second lead, where they have one that still makes sense: on this team, not
 * themselves, not their first lead, not someone who reports to them, and only when they have a
 * first lead at all.
 */
export function teamAlsoParents<T extends ChartMember>(members: readonly T[], chart: Record<string, string>): Map<string, string> {
  const parents = teamParents(members, chart);
  const keys = new Set(members.map((m) => m.key));
  const out = new Map<string, string>();
  for (const m of members) {
    const want = chart[alsoKey(m.key)];
    const first = parents.get(m.key) ?? null;
    if (!want || !first || want === m.key || want === first || !keys.has(want)) continue;
    // Not someone below them: walk up from `want`; reaching m means m is above it.
    let at: string | null = want;
    let below = false;
    const seen = new Set<string>();
    while (at && !seen.has(at)) {
      if (at === m.key) {
        below = true;
        break;
      }
      seen.add(at);
      at = parents.get(at) ?? null;
    }
    if (!below) out.set(m.key, want);
  }
  return out;
}

/**
 * The tree. Under each person their reports stay in team order; at the top, whoever leads the
 * most people comes first (Dan, for Nomos: "Harry always number 1"), so the head of the tree is
 * card 01 and the left of the chart. Ties keep team order.
 */
export function buildTeamTree<T extends ChartMember>(members: readonly T[], chart: Record<string, string>): TeamTreeNode<T>[] {
  const parents = teamParents(members, chart);
  const nodes = new Map(members.map((m) => [m.key, { member: m, children: [] as TeamTreeNode<T>[] }]));
  const roots: TeamTreeNode<T>[] = [];
  for (const m of members) {
    const node = nodes.get(m.key)!;
    const p = parents.get(m.key);
    if (p) nodes.get(p)!.children.push(node);
    else roots.push(node);
  }
  const reach = (n: TeamTreeNode<T>): number => n.children.reduce((s, c) => s + 1 + reach(c), 0);
  return roots
    .map((n, i) => ({ n, i, r: reach(n) }))
    .sort((a, b) => b.r - a.r || a.i - b.i)
    .map((x) => x.n);
}

/** Everyone under `key` (not including them), so the picker can't offer a loop. */
export function descendantsOf<T extends ChartMember>(roots: readonly TeamTreeNode<T>[], key: string): Set<string> {
  const out = new Set<string>();
  const find = (ns: readonly TeamTreeNode<T>[]): TeamTreeNode<T> | null => {
    for (const n of ns) {
      if (n.member.key === key) return n;
      const hit = find(n.children);
      if (hit) return hit;
    }
    return null;
  };
  const walk = (n: TeamTreeNode<T>) => n.children.forEach((c) => (out.add(c.member.key), walk(c)));
  const start = find(roots);
  if (start) walk(start);
  return out;
}

export interface PlacedNode<T extends ChartMember> {
  member: T;
  x: number;
  y: number;
  depth: number;
  parentKey: string | null;
}

/**
 * A tidy family-tree layout: each parent centred over its children, siblings side by side,
 * separate trees next to each other. Coordinates are the top-left of each box.
 *
 * "Centred over its children" means over the middle of its first and last child (§388), not over
 * the middle of everything below it: a lead with one report and a lead with two used to pull
 * the person above them off-centre, so the two lines down from them were different lengths.
 */
export function layoutTeamTree<T extends ChartMember>(
  roots: readonly TeamTreeNode<T>[],
  opts: { nodeW: number; nodeH: number; gapX: number; gapY: number },
): { nodes: PlacedNode<T>[]; width: number; height: number } {
  const { nodeW, nodeH, gapX, gapY } = opts;
  const widthOf = (n: TeamTreeNode<T>): number =>
    n.children.length === 0 ? nodeW : Math.max(nodeW, n.children.reduce((s, c) => s + widthOf(c), 0) + gapX * (n.children.length - 1));
  const nodes: PlacedNode<T>[] = [];
  let maxDepth = 0;
  /** Places a subtree inside [left, left + its width) and returns where its top box went. */
  const place = (n: TeamTreeNode<T>, left: number, depth: number, parentKey: string | null): number => {
    const w = widthOf(n);
    maxDepth = Math.max(maxDepth, depth);
    const self: PlacedNode<T> = { member: n.member, x: left + (w - nodeW) / 2, y: depth * (nodeH + gapY), depth, parentKey };
    nodes.push(self);
    const kids = n.children.reduce((s, c) => s + widthOf(c), 0) + gapX * Math.max(0, n.children.length - 1);
    let x = left + (w - kids) / 2;
    const placed: number[] = [];
    for (const c of n.children) {
      placed.push(place(c, x, depth + 1, n.member.key));
      x += widthOf(c) + gapX;
    }
    if (placed.length) self.x = (placed[0] + placed[placed.length - 1]) / 2;
    return self.x;
  };
  let left = 0;
  for (const r of roots) {
    place(r, left, 0, null);
    left += widthOf(r) + gapX;
  }
  return { nodes, width: Math.max(0, left - gapX), height: nodes.length ? (maxDepth + 1) * nodeH + maxDepth * gapY : 0 };
}
