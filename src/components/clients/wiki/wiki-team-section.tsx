"use client";

/**
 * Team (§356): who is on a client's project, as an org chart and a card per person.
 *
 *  - The chart is a family tree: each person hangs under who they report to on this project
 *    (src/lib/wiki-team-chart.ts). Drawn like the Dispatch diagram in Settings → Knowledge base:
 *    a dotted canvas, curved brand lines with a packet running down them, the top of the tree in
 *    the brand's solid box.
 *  - Each card is the top of the person's public profile (§139): banner, photo, name, role,
 *    location, their one-liner and About. Never their links, socials or share panel: this is the
 *    client's wiki, not a contact page. What a card may show is decided on the server
 *    (src/lib/wiki-team-profile.ts); a profile that is switched off shows name, photo and title.
 *
 * The team edits the lines here ("Edit chart"); the client's copy only reads.
 */
import { useMemo, useState, type CSSProperties } from "react";
import { MapPinIcon, PencilSquareIcon } from "@heroicons/react/24/outline";
import type { WikiDTO } from "@/lib/api";
import { useSetWikiTeamChart } from "@/hooks/use-wiki";
import { Button } from "@/components/ui/button";
import { Pattern } from "@/components/profile/profile-card";
import { cardColour } from "@/lib/profile-card";
import { alsoKey, buildTeamTree, dedupeTeam, descendantsOf, layoutTeamTree, teamAlsoParents, teamParents, type TeamTreeNode } from "@/lib/wiki-team-chart";
import { EMPTY_TEAM_PROFILE } from "@/lib/wiki-team-profile";
import { Modal } from "@/components/ui/modal";
import { WikiPageActions } from "./wiki-page-header";

const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";
const HOUSE_BAND = "radial-gradient(120% 160% at 0% 0%, var(--brand-500) 0%, transparent 60%), linear-gradient(135deg, var(--brand-700), #312E81)";
const rise = (i: number): CSSProperties => ({ animationDelay: `${Math.min(i, 12) * 60}ms` });

type Member = WikiDTO["team"][number];
type Person = Member & { key: string; lead: boolean };

const NODE = { nodeW: 208, nodeH: 60, gapX: 28, gapY: 56 };
const PAD = 20;

function Photo({ m, size, className = "" }: { m: Member; size: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.36) };
  return m.avatarUrl && !failed ? (
    // eslint-disable-next-line @next/next/no-img-element -- a team photo: dynamic, often behind the wiki's own avatar route
    <img src={m.avatarUrl} alt="" onError={() => setFailed(true)} className={`shrink-0 bg-[var(--surface-1)] object-cover ${className}`} style={style} />
  ) : (
    <span aria-hidden className={`flex shrink-0 items-center justify-center bg-[var(--brand-50)] text-[var(--brand-700)] ${className}`} style={{ ...style, fontFamily: "var(--font-display)" }}>
      {m.initials}
    </span>
  );
}

/** Tree order, top down: the order the cards follow, so the page reads like the chart. */
function byDepth(roots: TeamTreeNode<Person>[]): Person[] {
  const out: Person[] = [];
  let level = roots;
  while (level.length) {
    out.push(...level.map((n) => n.member));
    level = level.flatMap((n) => n.children);
  }
  return out;
}

const roleOf = (p: Person) => p.profile?.role ?? (p.lead ? "Product lead" : "Developer");

export function WikiTeamSection({
  productTeam,
  team,
  chart,
  slug,
  editable = false,
}: {
  productTeam: Member[];
  team: Member[];
  chart: Record<string, string>;
  slug?: string;
  editable?: boolean;
}) {
  const people = useMemo<Person[]>(
    () =>
      dedupeTeam<Person>(
        productTeam.map((m, i) => ({ ...m, key: m.key ?? `lead:${i}`, lead: true })),
        team.map((m, i) => ({ ...m, key: m.key ?? `dev:${i}`, lead: false })),
      ),
    [productTeam, team],
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const liveChart = editing ? draft : chart;
  const roots = useMemo(() => buildTeamTree(people, liveChart), [people, liveChart]);
  // Who also answers to a second lead (§361): a dashed line on the chart, a line in the list.
  const also = useMemo(() => teamAlsoParents(people, liveChart), [people, liveChart]);
  const nameOf = useMemo(() => new Map(people.map((p) => [p.key, p.name])), [people]);
  const ordered = useMemo(() => byDepth(roots), [roots]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const open = ordered.find((p) => p.key === openKey) ?? null;

  if (people.length === 0) {
    return (
      <div className="widget-card items-center px-6 py-14 text-center">
        <p className="text-[15px] text-[var(--text-2)]">Nobody is on this project yet.</p>
        {editable ? (
          <p className="mt-1 max-w-[52ch] text-[13px] text-[var(--text-4)]">
            Add product leads in Portal (Edit client → Product team) and place developers from Staff. They appear here as they are added.
          </p>
        ) : null}
      </div>
    );
  }

  function startEditing() {
    // Start from what the chart shows now, written out, so saving keeps every current line.
    const parents = teamParents(people, chart);
    const seconds = teamAlsoParents(people, chart);
    setDraft({
      ...Object.fromEntries(people.map((p) => [p.key, parents.get(p.key) ?? ""])),
      ...Object.fromEntries([...seconds].map(([k, v]) => [alsoKey(k), v])),
    });
    setEditing(true);
  }

  return (
    <div className="space-y-6">
      {editable && slug && !editing ? (
        <WikiPageActions>
          <Button variant="secondary" size="sm" leadingIcon={<PencilSquareIcon className="h-4 w-4" />} onClick={startEditing}>
            Edit chart
          </Button>
        </WikiPageActions>
      ) : null}

      <section className="widget-card motion-rise">
        <div className="widget-header">
          <span className="widget-header__label">Org chart</span>
          <span className="widget-header__label" style={{ fontFamily: MONO }}>
            {people.length} {people.length === 1 ? "person" : "people"}
          </span>
        </div>
        {/* The diagram needs room; a phone gets the same tree as an indented list. */}
        <div className="hidden sm:block">
          <OrgChart roots={roots} also={also} onOpen={setOpenKey} editable={editable && Boolean(slug) && !editing} />
        </div>
        <ul className="space-y-1.5 p-3 sm:hidden" aria-label="Who leads whom on this project">
          {roots.map((n) => (
            <TreeRow key={n.member.key} node={n} top also={also} nameOf={nameOf} onOpen={setOpenKey} />
          ))}
        </ul>
        {editing && slug ? (
          <ChartEditor
            slug={slug}
            people={people}
            roots={roots}
            draft={draft}
            setDraft={setDraft}
            onDone={() => setEditing(false)}
          />
        ) : null}
      </section>

      {/* Small tiles in chart order, a fixed size whatever the screen: auto-fill keeps adding
          columns rather than stretching four across a wide window (they were ~450px tall and
          mostly empty). The whole profile opens over the page. */}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(176px,1fr))]">
        {ordered.map((p, i) => (
          <li key={p.key} id={`team-${p.key}`} className="flex scroll-mt-6">
            <PersonTile p={p} index={i} onOpen={() => setOpenKey(p.key)} />
          </li>
        ))}
      </ul>

      {open ? (
        <Modal open onClose={() => setOpenKey(null)} title="Profile" panelClassName="flex w-full max-w-lg flex-col max-h-[calc(100dvh-5rem)] sm:max-h-[calc(100dvh-2rem)]">
          <ProfileCard p={open} index={ordered.indexOf(open)} />
        </Modal>
      ) : null}
    </div>
  );
}

// ── The chart ───────────────────────────────────────────────────────────────────────────────

function OrgChart({
  roots,
  also,
  onOpen,
  editable,
}: {
  roots: TeamTreeNode<Person>[];
  also: Map<string, string>;
  onOpen: (key: string) => void;
  editable?: boolean;
}) {
  // Nobody reports to anyone yet: a tree of one level is just a row, and a long row ran off the
  // card (Nomos, five people, before its lines were set). Wrap them instead.
  if (roots.every((r) => r.children.length === 0)) {
    return (
      <div className="p-4" style={{ backgroundImage: "radial-gradient(var(--border-2) 1px, transparent 1px)", backgroundSize: "16px 16px" }}>
        <div className="flex flex-wrap justify-center gap-3">
          {roots.map((r, i) => (
            <ChartNode key={r.member.key} m={r.member} top i={i} onOpen={onOpen} />
          ))}
        </div>
        {editable ? (
          <p className="mt-3 text-center text-[12px] text-[var(--text-4)]">Nobody reports to anyone yet. Use Edit chart to draw the lines.</p>
        ) : null}
      </div>
    );
  }
  const { nodes, width, height } = layoutTeamTree(roots, NODE);
  const at = new Map(nodes.map((n) => [n.member.key, n]));
  const W = width + PAD * 2;
  const H = height + PAD * 2;
  let lane = 0;
  return (
    <div
      className="overflow-x-auto p-3 sm:p-4"
      style={{ backgroundImage: "radial-gradient(var(--border-2) 1px, transparent 1px)", backgroundSize: "16px 16px" }}
    >
      <div className="relative mx-auto" style={{ width: W, height: H }} role="img" aria-label="Who leads whom on this project">
        <svg aria-hidden className="absolute inset-0" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
          {nodes.map((n) => {
            const parent = n.parentKey ? at.get(n.parentKey) : null;
            if (!parent) return null;
            const px = PAD + parent.x + NODE.nodeW / 2;
            const py = PAD + parent.y + NODE.nodeH;
            const cx = PAD + n.x + NODE.nodeW / 2;
            const cy = PAD + n.y;
            const my = (py + cy) / 2;
            const d = `M ${px} ${py} C ${px} ${my}, ${cx} ${my}, ${cx} ${cy}`;
            return (
              <g key={n.member.key}>
                <path d={d} fill="none" stroke="var(--brand-600)" strokeWidth={1.25} opacity={0.5} />
                <path
                  d={d}
                  pathLength={100}
                  fill="none"
                  stroke="var(--brand-600)"
                  strokeWidth={3.5}
                  strokeLinecap="round"
                  strokeDasharray="2 98"
                  className="motion-flow-packet"
                  style={{ animationDelay: `${-(lane++ * 0.37) % 2.8}s` }}
                />
              </g>
            );
          })}
          {/* A second lead (§361): a dashed line, no packet, so the main line still reads first. */}
          {nodes.map((n) => {
            const lead = also.get(n.member.key);
            const from = lead ? at.get(lead) : null;
            if (!from) return null;
            const px = PAD + from.x + NODE.nodeW / 2;
            const py = PAD + from.y + NODE.nodeH;
            const cx = PAD + n.x + NODE.nodeW / 2;
            const cy = PAD + n.y;
            const my = (py + cy) / 2;
            return (
              <path
                key={`also-${n.member.key}`}
                d={`M ${px} ${py} C ${px} ${my}, ${cx} ${my}, ${cx} ${cy}`}
                fill="none"
                stroke="var(--brand-600)"
                strokeWidth={1.25}
                strokeDasharray="5 5"
                opacity={0.55}
              />
            );
          })}
        </svg>
        {nodes.map((n, i) => {
          const top = n.depth === 0;
          return (
            <button
              type="button"
              key={n.member.key}
              onClick={() => onOpen(n.member.key)}
              title={`Open ${n.member.name}'s profile`}
              className={`motion-rise absolute flex items-center gap-2.5 rounded-[12px] border px-2.5 text-left transition ${
                top
                  ? "border-transparent bg-[var(--brand-700)] text-white hover:bg-[var(--brand-600)]"
                  : "border-[var(--border-2)] bg-[var(--surface-0)] hover:border-[var(--brand-400)]"
              }`}
              style={{ left: PAD + n.x, top: PAD + n.y, width: NODE.nodeW, height: NODE.nodeH, ...rise(i) }}
            >
              <Photo m={n.member} size={38} className={`rounded-[10px] ${top ? "ring-2 ring-white/25" : ""}`} />
              {/* The top box inherits its ink, so the dark theme's rule for brand fills (dark ink on
                  the light brand tint, globals.css) applies to both lines. */}
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[13px] font-semibold ${top ? "" : "text-[var(--text-1)]"}`} title={n.member.name}>
                  {n.member.name}
                </span>
                <span className={`block truncate text-[11.5px] ${top ? "opacity-75" : "text-[var(--text-3)]"}`} title={roleOf(n.member)}>
                  {roleOf(n.member)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** One box, as in the diagram, for the flat (wrapping) chart. */
function ChartNode({ m, top, i, onOpen }: { m: Person; top: boolean; i: number; onOpen: (key: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(m.key)}
      title={`Open ${m.name}'s profile`}
      className={`motion-rise flex items-center gap-2.5 rounded-[12px] border px-2.5 text-left transition ${
        top
          ? "border-transparent bg-[var(--brand-700)] text-white hover:bg-[var(--brand-600)]"
          : "border-[var(--border-2)] bg-[var(--surface-0)] hover:border-[var(--brand-400)]"
      }`}
      style={{ width: NODE.nodeW, height: NODE.nodeH, ...rise(i) }}
    >
      <Photo m={m} size={38} className={`rounded-[10px] ${top ? "ring-2 ring-white/25" : ""}`} />
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[13px] font-semibold ${top ? "" : "text-[var(--text-1)]"}`} title={m.name}>
          {m.name}
        </span>
        <span className={`block truncate text-[11.5px] ${top ? "opacity-75" : "text-[var(--text-3)]"}`} title={roleOf(m)}>
          {roleOf(m)}
        </span>
      </span>
    </button>
  );
}

function TreeRow({
  node,
  top = false,
  also,
  nameOf,
  onOpen,
}: {
  node: TeamTreeNode<Person>;
  top?: boolean;
  also: Map<string, string>;
  nameOf: Map<string, string>;
  onOpen: (key: string) => void;
}) {
  const m = node.member;
  const second = also.get(m.key);
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(m.key)}
        className={`flex min-h-[52px] w-full items-center gap-2.5 rounded-[10px] border px-2.5 py-2 text-left ${
          top ? "border-transparent bg-[var(--brand-700)] text-white" : "border-[var(--border-2)] bg-[var(--surface-0)]"
        }`}
      >
        <Photo m={m} size={34} className="rounded-[9px]" />
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[14px] font-semibold ${top ? "" : "text-[var(--text-1)]"}`}>{m.name}</span>
          <span className={`block truncate text-[12px] ${top ? "opacity-75" : "text-[var(--text-3)]"}`}>{roleOf(m)}</span>
          {second && nameOf.get(second) ? (
            <span className="block truncate text-[11.5px] text-[var(--text-4)]">Also reports to {nameOf.get(second)}</span>
          ) : null}
        </span>
      </button>
      {node.children.length ? (
        // The guide line runs down a plain list, never round a rounded corner.
        <ul className="ml-4 mt-1.5 space-y-1.5 border-l border-[var(--border-2)] pl-3">
          {node.children.map((c) => (
            <TreeRow key={c.member.key} node={c} also={also} nameOf={nameOf} onOpen={onOpen} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function ChartEditor({
  slug,
  people,
  roots,
  draft,
  setDraft,
  onDone,
}: {
  slug: string;
  people: Person[];
  roots: TeamTreeNode<Person>[];
  draft: Record<string, string>;
  setDraft: (d: Record<string, string>) => void;
  onDone: () => void;
}) {
  const save = useSetWikiTeamChart(slug);
  const [error, setError] = useState<string | null>(null);
  async function submit(chart: Record<string, string>) {
    setError(null);
    try {
      await save.mutateAsync(chart);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the chart.");
    }
  }
  return (
    <div className="border-t border-[var(--border-2)] px-4 py-4 sm:px-5">
      <p className="text-[13px] text-[var(--text-2)]">
        Who does each person report to on this project? Someone who answers to two people gets a second lead too, drawn dashed. The chart above follows as you choose.
      </p>
      <div className="mt-3 hidden grid-cols-[minmax(0,1fr)_11rem_11rem] gap-x-3 px-0.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-4)] sm:grid">
        <span>Person</span>
        <span>Reports to</span>
        <span>Also reports to</span>
      </div>
      <ul className="mt-2 space-y-2.5 sm:space-y-1.5">
        {people.map((p) => {
          const below = descendantsOf(roots, p.key);
          const first = draft[p.key] ?? "";
          const choices = people.filter((o) => o.key !== p.key && !below.has(o.key));
          const setFirst = (v: string) => {
            const next = { ...draft, [p.key]: v };
            // A second lead needs a first, and can't be the same person.
            if (!v || next[alsoKey(p.key)] === v) delete next[alsoKey(p.key)];
            setDraft(next);
          };
          const setSecond = (v: string) => {
            const next = { ...draft };
            if (v) next[alsoKey(p.key)] = v;
            else delete next[alsoKey(p.key)];
            setDraft(next);
          };
          return (
            <li key={p.key} className="grid grid-cols-2 items-center gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_11rem_11rem]">
              <span className="col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1">
                <Photo m={p} size={28} className="rounded-[8px]" />
                <span className="min-w-0 truncate text-[13px] font-medium text-[var(--text-1)]">{p.name}</span>
              </span>
              <select
                aria-label={`${p.name} reports to`}
                className="app-select-compact w-full min-w-0"
                value={first}
                onChange={(e) => setFirst(e.target.value)}
              >
                <option value="">Top of the chart</option>
                {choices.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.name}
                  </option>
                ))}
              </select>
              <select
                aria-label={`${p.name} also reports to`}
                className="app-select-compact w-full min-w-0"
                value={first ? (draft[alsoKey(p.key)] ?? "") : ""}
                disabled={!first}
                title={first ? undefined : "Choose who they report to first"}
                onChange={(e) => setSecond(e.target.value)}
              >
                <option value="">{first ? "Nobody else" : "—"}</option>
                {choices
                  .filter((o) => o.key !== first)
                  .map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.name}
                    </option>
                  ))}
              </select>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {error ? (
          <p role="alert" className="mr-auto text-[13px] text-[var(--danger-500)]">
            {error}
          </p>
        ) : null}
        <Button variant="tertiary" size="sm" onClick={() => void submit({})} disabled={save.isPending} title="Forget this client's lines and follow each person's manager on Staff">
          Use Staff managers
        </Button>
        <Button variant="secondary" size="sm" onClick={onDone} disabled={save.isPending}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" onClick={() => void submit(draft)} loading={save.isPending}>
          Save chart
        </Button>
      </div>
    </div>
  );
}

// ── A person ────────────────────────────────────────────────────────────────────────────────

/** A small, near-square tile: banner, photo, name, role, where they are. Opens the profile. */
function PersonTile({ p, index, onOpen }: { p: Person; index: number; onOpen: () => void }) {
  const profile = p.profile ?? EMPTY_TEAM_PROFILE;
  const banner = profile.banner ? cardColour(profile.banner.colour) : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="motion-rise group flex w-full flex-col overflow-hidden rounded-[14px] border border-[var(--border-1)] bg-[var(--surface-0)] text-left transition hover:border-[var(--brand-400)]"
      style={rise(index + 2)}
    >
      <span aria-hidden className="relative block h-10 shrink-0 overflow-hidden" style={banner ? { background: banner.bg, color: banner.fg } : { background: HOUSE_BAND, color: "#fff" }}>
        {profile.banner ? <Pattern id={profile.banner.pattern} /> : null}
        <span className="absolute right-3 top-2 text-[10px] tracking-[0.12em] opacity-70" style={{ fontFamily: MONO }}>
          {`${String(index + 1).padStart(2, "0")}//`}
        </span>
      </span>
      <span className="flex min-h-0 flex-1 flex-col px-3 pb-3">
        <Photo m={p} size={52} className="relative -mt-6 rounded-[12px] ring-[3px] ring-[var(--surface-0)]" />
        <span className="mt-2 line-clamp-2 text-[16px] leading-[1.15] tracking-[-0.01em] text-[var(--text-1)] [overflow-wrap:anywhere]" style={{ fontFamily: "var(--font-display)" }}>
          {p.name}
        </span>
        <span className="mt-1 line-clamp-2 text-[12.5px] leading-[1.35] text-[var(--text-2)]">{roleOf(p)}</span>
        {profile.location ? (
          <span className="mt-auto inline-flex items-center gap-1 pt-1.5 text-[12px] text-[var(--text-3)]">
            <MapPinIcon aria-hidden className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" />
            <span className="truncate">{profile.location}</span>
          </span>
        ) : null}
      </span>
    </button>
  );
}

function ProfileCard({ p, index }: { p: Person; index: number }) {
  const profile = p.profile ?? EMPTY_TEAM_PROFILE;
  const banner = profile.banner ? cardColour(profile.banner.colour) : null;
  const tagline = profile.tagline ?? p.bio;
  return (
    <article className="flex min-h-0 w-full flex-col overflow-y-auto bg-[var(--surface-0)]">
      {/* The banner wears their card's colour and pattern, as on their profile page. */}
      <div aria-hidden className="relative h-[92px] overflow-hidden" style={banner ? { background: banner.bg, color: banner.fg } : { background: HOUSE_BAND, color: "#fff" }}>
        {profile.banner ? <Pattern id={profile.banner.pattern} /> : null}
        <span className="absolute right-4 top-3 text-[10px] tracking-[0.12em] opacity-70" style={{ fontFamily: MONO }}>
          {`${String(index + 1).padStart(2, "0")}//`}
        </span>
      </div>
      <div className="flex flex-1 flex-col px-5 pb-5 sm:px-6">
        {/* A rounded square with a ring outside it, as on the profile: a tight crop keeps the head. */}
        <Photo m={p} size={88} className="relative -mt-11 rounded-[20px] ring-4 ring-[var(--surface-0)]" />
        <h2 className="mt-3 text-[26px] font-normal leading-[1.1] tracking-[-0.02em] text-[var(--text-1)] [overflow-wrap:anywhere]" style={{ fontFamily: "var(--font-display)" }}>
          {p.name}
        </h2>
        <p className="mt-1 text-[15px] leading-6 text-[var(--text-2)] [overflow-wrap:anywhere]">{roleOf(p)}</p>
        {profile.location ? (
          <p className="mt-1.5 inline-flex items-center gap-1.5 text-[13px] text-[var(--text-3)]">
            <MapPinIcon aria-hidden className="h-4 w-4 text-[var(--text-4)]" />
            {profile.location}
          </p>
        ) : null}
        {tagline ? <p className="mt-3 text-[15px] leading-6 text-[var(--text-1)] [overflow-wrap:anywhere]">{tagline}</p> : null}
        {profile.about ? (
          <div className="mt-4 border-t border-[var(--border-1)] pt-4">
            <p className="text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
              About
            </p>
            <div className="mt-2 space-y-3 text-[14px] leading-6 text-[var(--text-2)]">
              {profile.about.split(/\n{2,}/).map((para, i) => (
                <p key={i} className="whitespace-pre-line [overflow-wrap:anywhere]">
                  {para}
                </p>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </article>
  );
}
