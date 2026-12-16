"use client";

/**
 * Team (§356): who is on a client's project, as an org chart; each box opens the person's
 * profile (§384 took away the cards that repeated the chart under it).
 *
 *  - The chart is a family tree: each person hangs under who they report to on this project
 *    (src/lib/wiki-team-chart.ts). Drawn like the Dispatch diagram in Dispatch → Knowledge base:
 *    a dotted canvas, curved brand lines with a packet running down them, the top of the tree in
 *    the brand's solid box.
 *  - The profile is the top of the person's public profile (§139): banner, photo, name, role,
 *    location, their one-liner and About. Never their links, socials or share panel: this is the
 *    client's wiki, not a contact page. What a card may show is decided on the server
 *    (src/lib/wiki-team-profile.ts); a profile that is switched off shows name, photo and title.
 *
 * The team edits the lines here ("Edit chart"); the client's copy only reads.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ChevronLeftIcon, ChevronRightIcon, MapPinIcon, PencilSquareIcon, XMarkIcon } from "@heroicons/react/24/outline";
import type { WikiDTO } from "@/lib/api";
import { useSetWikiTeamChart } from "@/hooks/use-wiki";
import { Button } from "@/components/ui/button";
import { Pattern } from "@/components/profile/profile-card";
import { cardColour } from "@/lib/profile-card";
import { alsoKey, buildTeamTree, dedupeTeam, descendantsOf, layoutTeamTree, teamAlsoParents, teamParents, type TeamTreeNode } from "@/lib/wiki-team-chart";
import { EMPTY_TEAM_PROFILE, aboutCutPoints, aboutUpTo } from "@/lib/wiki-team-profile";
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
  const parents = useMemo(() => teamParents(people, liveChart), [people, liveChart]);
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

      <section className="widget-card widget-card--still motion-rise">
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

      {/* No cards under the chart (§384): they said again what the chart already shows. Each
          box opens the person's profile over the page. */}
      {open ? (
        <Modal open onClose={() => setOpenKey(null)} labelledById="team-profile-name" panelClassName="flex w-full max-w-3xl flex-col max-h-[calc(100dvh-5rem)] sm:h-[min(540px,calc(100dvh-2rem))] sm:max-h-none">
          <ProfileCard
            p={open}
            index={ordered.indexOf(open)}
            people={ordered}
            parents={parents}
            also={also}
            onOpen={setOpenKey}
            onClose={() => setOpenKey(null)}
            editable={editable}
          />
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

/** Just the face, for someone who leads more than a few: a row of names would run off the box. */
function PersonFace({ m, onOpen }: { m: Person; onOpen: (key: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(m.key)}
      title={m.name}
      aria-label={m.name}
      className="rounded-full ring-2 ring-[var(--surface-1)] transition hover:ring-[var(--brand-400)]"
    >
      <Photo m={m} size={32} className="rounded-full" />
    </button>
  );
}

/** A small face and name that opens that person, for "Reports to" and "Leads". */
function PersonChip({ m, onOpen }: { m: Person; onOpen: (key: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(m.key)}
      className="inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--border-2)] bg-[var(--surface-0)] py-1 pl-1 pr-3 text-left text-[13px] text-[var(--text-1)] transition hover:border-[var(--brand-400)] hover:bg-[var(--brand-50)]"
    >
      <Photo m={m} size={24} className="rounded-full" />
      <span className="truncate">{m.name}</span>
    </button>
  );
}

const ABOUT_TEXT = "space-y-3 text-[14px] leading-6 text-[var(--text-2)]";
const ABOUT_PARA = "whitespace-pre-line [overflow-wrap:anywhere]";
const paragraphs = (text: string) => text.split(/\n{2,}/);

/**
 * The About, as much as fits the box (§388). From a tablet up the pop-up is one fixed size and
 * never scrolls, so a long About is cut after the last whole word that fits and ends "…". It is
 * measured, not counted: a wide name, a two-line one-liner or a narrow window all change what
 * fits. On a phone the whole card scrolls (the box isn't clipped there), so it shows in full.
 */
function FittedAbout({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(text);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setShown(fitAbout(el, text));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);

  return (
    <div ref={box} className="relative mt-2 sm:min-h-0 sm:flex-1 sm:overflow-hidden">
      <div className={ABOUT_TEXT}>
        {paragraphs(shown).map((para, i) => (
          <p key={i} className={ABOUT_PARA}>
            {para}
          </p>
        ))}
      </div>
    </div>
  );
}

/** The longest cut of `text` that fits `box`, measured on a hidden copy at the box's width. */
function fitAbout(box: HTMLElement, text: string): string {
  if (getComputedStyle(box).overflowY !== "hidden") return text.trimEnd();
  const room = box.clientHeight;
  const probe = document.createElement("div");
  probe.className = ABOUT_TEXT;
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:absolute;left:0;right:0;top:0;visibility:hidden;pointer-events:none";
  box.appendChild(probe);
  const fits = (s: string) => {
    probe.replaceChildren(
      ...paragraphs(s).map((para) => {
        const el = document.createElement("p");
        el.className = ABOUT_PARA;
        el.textContent = para;
        return el;
      }),
    );
    return probe.offsetHeight <= room;
  };
  try {
    const full = text.trimEnd();
    if (fits(full)) return full;
    const cuts = aboutCutPoints(text);
    let lo = 0;
    let hi = cuts.length - 1;
    let best = "";
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const s = aboutUpTo(text, cuts[mid]);
      if (fits(s)) {
        best = s;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return best;
  } finally {
    probe.remove();
  }
}

/**
 * The profile over the page (§384): their banner and photo, then where they sit on this project
 * (who they report to, who they lead, each a step to that person), their one-liner and About.
 * Arrows step through the team in chart order, on screen and from the keyboard.
 *
 * Wide, in two columns (who they are and where they sit | what they've written), and one fixed
 * height from a tablet up, so stepping between people never makes the box jump (§386). Nothing in
 * it scrolls (§388): a long About is cut to fit, and someone who leads more than three shows as a
 * row of faces. Someone who hasn't written anything gets a quiet line rather than a shorter box.
 */
function ProfileCard({
  p,
  index,
  people,
  parents,
  also,
  onOpen,
  onClose,
  editable = false,
}: {
  p: Person;
  index: number;
  people: Person[];
  parents: Map<string, string | null>;
  also: Map<string, string>;
  onOpen: (key: string) => void;
  onClose: () => void;
  editable?: boolean;
}) {
  const profile = p.profile ?? EMPTY_TEAM_PROFILE;
  const banner = profile.banner ? cardColour(profile.banner.colour) : null;
  const tagline = profile.tagline ?? p.bio;
  const byKey = new Map(people.map((m) => [m.key, m]));
  const lead = byKey.get(parents.get(p.key) ?? "") ?? null;
  const second = byKey.get(also.get(p.key) ?? "") ?? null;
  const leads = people.filter((m) => parents.get(m.key) === p.key || also.get(m.key) === p.key);
  const prev = people[(index - 1 + people.length) % people.length];
  const next = people[(index + 1) % people.length];
  const many = people.length > 1;

  useEffect(() => {
    if (!many) return;
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === "ArrowLeft") onOpen(prev.key);
      else if (e.key === "ArrowRight") onOpen(next.key);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [many, prev.key, next.key, onOpen]);

  const roundBtn = "flex h-8 w-8 items-center justify-center rounded-full bg-black/25 text-white backdrop-blur-sm transition hover:bg-black/40";

  return (
    <article className="flex min-h-0 w-full flex-1 flex-col bg-[var(--surface-0)]">
      {/* A phone scrolls the whole card. From a tablet up nothing scrolls (§388): the box is one
          size and the About is cut to fit it. */}
      <div className="min-h-0 flex-1 overflow-y-auto sm:flex sm:flex-col sm:overflow-visible">
        {/* The banner wears their card's colour and pattern, as on their profile page. */}
        <div className="relative h-[120px] shrink-0 overflow-hidden sm:h-[104px]" style={banner ? { background: banner.bg, color: banner.fg } : { background: HOUSE_BAND, color: "#fff" }}>
          {profile.banner ? <Pattern id={profile.banner.pattern} /> : null}
          <span aria-hidden className="absolute left-5 top-4 text-[10px] tracking-[0.14em] opacity-75 sm:left-6" style={{ fontFamily: MONO }}>
            {`${String(index + 1).padStart(2, "0")}// ${String(people.length).padStart(2, "0")}`}
          </span>
          <button type="button" onClick={onClose} aria-label="Close" className={`absolute right-3 top-3 ${roundBtn}`}>
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-6 px-5 pb-6 sm:min-h-0 sm:flex-1 sm:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] sm:grid-rows-[minmax(0,1fr)] sm:gap-8 sm:px-7 sm:pb-0">
          <div className="min-w-0 sm:flex sm:min-h-0 sm:flex-col sm:pb-5">
            {/* A rounded square with a ring outside it, as on the profile: a tight crop keeps the head. */}
            <Photo m={p} size={96} className="relative -mt-12 rounded-[22px] shadow-[0_8px_24px_-12px_rgba(15,23,42,0.45)] ring-4 ring-[var(--surface-0)]" />
            <h2 id="team-profile-name" className="mt-3 text-[28px] font-normal leading-[1.08] tracking-[-0.02em] text-[var(--text-1)] [overflow-wrap:anywhere]" style={{ fontFamily: "var(--font-display)" }}>
              {p.name}
            </h2>
            <p className="mt-1.5 text-[15px] leading-6 text-[var(--text-2)] [overflow-wrap:anywhere]">{roleOf(p)}</p>
            {profile.location ? (
              <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-1)] px-2.5 py-1 text-[12.5px] text-[var(--text-2)]">
                <MapPinIcon aria-hidden className="h-3.5 w-3.5 text-[var(--text-4)]" />
                {profile.location}
              </p>
            ) : null}

            {lead || second || leads.length ? (
              <dl className="mt-4 grid shrink-0 gap-3 rounded-[14px] bg-[var(--surface-1)] p-3.5">
                {lead || second ? (
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                      Reports to
                    </dt>
                    <dd className="mt-2 flex flex-wrap gap-1.5">
                      {lead ? <PersonChip m={lead} onOpen={onOpen} /> : null}
                      {second ? <PersonChip m={second} onOpen={onOpen} /> : null}
                    </dd>
                  </div>
                ) : null}
                {leads.length ? (
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                      Leads{leads.length > 3 ? ` · ${leads.length}` : ""}
                    </dt>
                    <dd className="mt-2 flex flex-wrap gap-1.5">
                      {leads.map((m) => (leads.length > 3 ? <PersonFace key={m.key} m={m} onOpen={onOpen} /> : <PersonChip key={m.key} m={m} onOpen={onOpen} />))}
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
          </div>

          <div className="min-w-0 sm:flex sm:min-h-0 sm:flex-col sm:pb-5 sm:pt-6">
            {tagline ? (
              <p className="shrink-0 text-[19px] leading-[1.45] text-[var(--text-1)] [overflow-wrap:anywhere]" style={{ fontFamily: "var(--font-display)" }}>
                {tagline}
              </p>
            ) : null}
            {profile.about ? (
              <div className={`${tagline ? "mt-5" : ""} sm:flex sm:min-h-0 sm:flex-1 sm:flex-col`}>
                <p className="shrink-0 text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                  About
                </p>
                <FittedAbout key={p.key} text={profile.about} />
              </div>
            ) : null}
            {!tagline && !profile.about ? (
              <div className="rounded-[14px] border border-dashed border-[var(--border-2)] px-4 py-5">
                <p className="text-[10px] uppercase tracking-[0.12em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
                  About
                </p>
                <p className="mt-2 text-[14px] leading-6 text-[var(--text-3)]">
                  {p.name.split(" ")[0]} hasn&rsquo;t written about themselves yet.
                </p>
                {editable ? (
                  <p className="mt-1 text-[12.5px] leading-5 text-[var(--text-4)]">It shows here once they fill in the About on their profile.</p>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {many ? (
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-1)] px-3 py-2">
          <button type="button" onClick={() => onOpen(prev.key)} className="inline-flex min-h-[40px] min-w-0 items-center gap-1.5 rounded-[10px] px-2 text-[13px] text-[var(--text-2)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]">
            <ChevronLeftIcon aria-hidden className="h-4 w-4 shrink-0" />
            <span className="truncate">{prev.name}</span>
          </button>
          <button type="button" onClick={() => onOpen(next.key)} className="inline-flex min-h-[40px] min-w-0 items-center gap-1.5 rounded-[10px] px-2 text-[13px] text-[var(--text-2)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]">
            <span className="truncate">{next.name}</span>
            <ChevronRightIcon aria-hidden className="h-4 w-4 shrink-0" />
          </button>
        </footer>
      ) : null}
    </article>
  );
}
