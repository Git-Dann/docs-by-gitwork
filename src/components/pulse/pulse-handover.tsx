"use client";

/**
 * The Handover tab: everything a developer needs to pick this product up, on one page. What to
 * work on, how to run it, what to read first, and what it is made of. Written from the scan and
 * the repository, with no AI, so each line can be checked against the file it names.
 */

import Link from "next/link";
import { Fragment, useState, type ReactNode } from "react";
import { ArrowDownTrayIcon, ClipboardDocumentIcon, MagnifyingGlassIcon } from "@heroicons/react/20/solid";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { usePulseProductMap, usePulseSignOffs } from "@/hooks/use-pulse";
import { PulseSignOffs } from "./pulse-sign-offs";
import { guardWords } from "@/lib/pulse-map/routes";
import { carefulFiles, handoverMarkdown, workList } from "@/lib/pulse-map/handover";
import { pageWord, unmappedWords } from "@/lib/pulse-map/unmapped";
import { findingTaskHref } from "@/lib/pulse-findings";
import { EFFORT_WORDS, TIER_WORDS, type PulseIssue } from "@/lib/pulse-issues";
import type { MapArea, ProductMap } from "@/types/pulse-map";
import type { PulseScanRecord } from "@/types/pulse";

const SHOWN = 6;

export function PulseHandover({ scan, issues, onOpenFindings, sendToBoard, canManage }: {
  scan: PulseScanRecord;
  issues: PulseIssue[];
  onOpenFindings: () => void;
  /** Null when this person can't, or the scan has no client whose board it could go on. */
  sendToBoard: ((checkKey: string) => Promise<unknown>) | null;
  canManage: boolean;
}) {
  const said = usePulseSignOffs(scan.id);
  const { data, isPending, isError } = usePulseProductMap(scan.id, Boolean(scan.inputGithubRepo));
  const map = data?.map ?? null;
  const loading = isPending && Boolean(scan.inputGithubRepo);
  const cannot = map ? unmappedWords(map) : null;
  let n = 0;
  const num = () => String(++n).padStart(2, "0");
  const careful = carefulFiles(scan.codeHealth);
  const build = () => handoverMarkdown({
    projectName: scan.projectName, url: scan.inputUrl, repo: scan.inputGithubRepo, score: scan.healthScore,
    scannedAt: scan.completedAt, issues, map, health: scan.codeHealth ?? null, origin: window.location.origin, scanId: scan.id, signOffs: said.data?.signOffs,
  });

  return (
    <>
      <Card title={`${num()} // THE PRODUCT`}>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-2">
            {loading ? <div className="h-5 w-64 max-w-full animate-pulse rounded-[4px] bg-[var(--surface-2)]" />
              : <p className="max-w-[46rem] text-sm leading-6 text-[var(--text-1)]">{map ? map.about ?? "Nobody has written down what this product is yet. A sentence at the top of its README would appear here." : `${scan.projectName}, as Pulse saw it on its last scan.`}</p>}
            {map && map.stack.length > 0 && (
              <p className="max-w-[46rem] text-xs leading-5 text-[var(--text-3)]">Built with {map.stack.map((s) => `${s.name}${s.version ? ` ${s.version}` : ""}`).join(", ")}.</p>
            )}
            {Boolean(map?.permissions?.length) && (
              <p className="max-w-[46rem] text-xs leading-5 text-[var(--text-3)]">Asks its user for: {map!.permissions!.map((p) => p.name.toLowerCase()).join(", ")}.</p>
            )}
            {Boolean(data?.commitsSince) && (
              <p className="text-xs leading-5 text-[var(--text-3)]">The code has had {data!.commitsSince!.toLocaleString()} {data!.commitsSince === 1 ? "commit" : "commits"} since this scan. Scan again if you need it exact.</p>
            )}
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {scan.inputUrl && <a href={scan.inputUrl} target="_blank" rel="noreferrer" className="text-[var(--brand-600)] hover:underline">Open the site</a>}
              {scan.inputGithubRepo && <a href={`https://github.com/${scan.inputGithubRepo}`} target="_blank" rel="noreferrer" className="text-[var(--brand-600)] hover:underline">Open the code</a>}
              {scan.clientSlug && <Link href={`/app/portal/${encodeURIComponent(scan.clientSlug)}/tasks`} className="text-[var(--brand-600)] hover:underline">Open the board</Link>}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button size="sm" variant="primary" disabled={loading} onClick={() => save(`${fileName(scan.projectName)}-handover.md`, build())} leadingIcon={<ArrowDownTrayIcon className="h-4 w-4" />}>Download handover</Button>
            <Copy text={build} label="Copy" disabled={loading} />
          </div>
        </div>
      </Card>

      <WorkCard num={num()} issues={issues} onOpenFindings={onOpenFindings} sendToBoard={sendToBoard} linked={Boolean(scan.clientId)} />

      {!map && !loading && (
        <Card title={`${num()} // HOW IT IS BUILT`}>
          <p className="max-w-[46rem] text-sm leading-6 text-[var(--text-2)]">
            {isError ? "Pulse could not load this part. Refresh the page to try again."
              : scan.inputGithubRepo ? "There is no map of the code on this scan. It was run before Pulse kept one, the repository could not be read, or it is private and you are a guest. Scan again to make one."
              : "This scan only looked at the live site. Scan again with its GitHub repository to see how to run it, its pages, API, data, settings and outside services."}
          </p>
        </Card>
      )}
      {loading && <div className="widget-card h-48 animate-pulse" />}

      {cannot && (
        <Card title={`${num()} // HOW IT IS BUILT`}>
          <p className="text-sm font-medium leading-6 text-[var(--text-1)]">{cannot.title}</p>
          <p className="max-w-[46rem] break-words text-sm leading-6 text-[var(--text-2)]">{cannot.body}</p>
        </Card>
      )}

      {/* With nothing mapped, only the parts that did find something are worth a card. */}
      {map && (
        <>
          {(!cannot?.all || map.run.steps.length > 0) && <Card title={`${num()} // RUN IT ON YOUR MACHINE`}>
            {map.run.needs.length > 0 && <p className="mb-3 text-sm leading-6 text-[var(--text-2)]">You need {list(map.run.needs)}.</p>}
            {map.run.steps.length === 0 ? <p className="text-sm text-[var(--text-3)]">Pulse did not find the commands to run it. Ask whoever built it, then add them to the README.</p> : (
              <ol className="divide-y divide-[var(--border-2)] rounded-[8px] border border-[var(--border-2)]">
                {map.run.steps.map((s, i) => (
                  <li key={s.command} className="flex items-start gap-3 px-3 py-2.5 sm:items-center">
                    <span className="w-4 shrink-0 text-right text-xs tabular-nums text-[var(--text-4)]">{i + 1}</span>
                    <span className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-0.5 sm:flex-row sm:items-baseline">
                      <code className="min-w-0 break-words font-mono text-[12px] leading-5 text-[var(--text-1)] [font-variant-ligatures:none]">{s.command}</code>
                      <span className="min-w-0 text-xs leading-5 text-[var(--text-3)]">{s.what}</span>
                    </span>
                    <Copy text={() => s.command} label="Copy" />
                  </li>
                ))}
              </ol>
            )}
            {Boolean(map.run.files?.length) && (
              <div className="mt-4">
                <Heading>Not in the repository, so ask for them</Heading>
                <Rows rows={map.run.files!.map((f) => ({ key: f.path, name: f.path, mono: true, note: f.what }))} />
              </div>
            )}
            {map.run.other.length > 0 && (
              <details className="mt-3">
                <summary className="cursor-pointer text-xs text-[var(--brand-600)]">Other commands ({map.run.other.length})</summary>
                <Rows rows={map.run.other.map((o) => ({ key: o.command, name: o.command, mono: true, note: o.what }))} />
              </details>
            )}
          </Card>}

          {(!cannot?.all || map.docs.length + map.start.length + careful.length > 0) && <Card title={`${num()} // OPEN THESE FIRST`}>
            <div className="grid gap-6 lg:grid-cols-2">
              <div>
                <Heading>To understand it</Heading>
                {map.docs.length + map.start.length === 0 ? <Nothing>Nothing stands out.{map.pageCount > 0 ? ` Start with the ${pageWord(map).toLowerCase()} below.` : ""}</Nothing>
                  : <Rows rows={[...map.docs.map((d) => ({ path: d.path, note: d.what })), ...map.start.map((s) => ({ path: s.path, note: s.why }))].map((r) => ({ key: r.path, name: r.path, mono: true, note: r.note, href: fileUrl(map, r.path) }))} />}
              </div>
              <div>
                <Heading>Change with care</Heading>
                {careful.length === 0 ? <Nothing>{scan.codeHealth ? "No file stands out as risky to change." : "Pulse could not measure the code on this scan."}</Nothing>
                  : <Rows rows={careful.map((c) => ({ key: c.path, name: c.path, mono: true, note: c.why, href: fileUrl(map, c.path) }))} />}
              </div>
            </div>
          </Card>}

          {(!cannot?.all || map.services.length + map.settings.length + map.jobs.length + map.apps.length > 0) && <MapCard num={num()} map={map} />}

          {(!cannot?.all || map.gaps.length > 0) && <Card title={`${num()} // NOT WRITTEN DOWN YET`} right={map.gaps.length ? undefined : "All covered"}>
            {map.gaps.length === 0 ? <Nothing>A new developer has what they need: a README that says how to run it, the settings it uses, and a command to run its tests.</Nothing> : (
              <>
                <p className="mb-1 text-sm leading-6 text-[var(--text-2)]">A new developer would have to ask about {map.gaps.length === 1 ? "this" : "these"}.</p>
                <Rows rows={map.gaps.map((g) => ({ key: g.title, name: g.title, note: g.fix }))} />
              </>
            )}
          </Card>}
        </>
      )}

      {!loading && <PulseSignOffs num={num()} scanId={scan.id} canManage={canManage} />}
    </>
  );
}

/** The issues in the order to do them, with who has each one. */
function WorkCard({ num, issues, onOpenFindings, sendToBoard, linked }: { num: string; issues: PulseIssue[]; onOpenFindings: () => void; sendToBoard: ((checkKey: string) => Promise<unknown>) | null; linked: boolean }) {
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const work = workList(issues).filter((i) => i.tier !== "P3");
  const later = workList(issues).length - work.length;
  const shown = work.slice(0, SHOWN);
  const unsent = work.filter((i) => !i.lead.task && i.view === "open");

  async function send(list: PulseIssue[]) {
    setError(null);
    for (const i of list) {
      setSending(i.id);
      try { await sendToBoard!(i.lead.check.checkKey); } catch (e) {
        setError(e instanceof Error ? e.message : "That could not be put on the board. Try again.");
        break;
      }
    }
    setSending(null);
  }

  return (
    <Card title={`${num} // WHAT TO WORK ON`} right={work.length ? `${work.length} to do` : "Nothing urgent"}>
      {work.length === 0 ? <Nothing>Nothing here needs fixing first.{later > 0 ? ` ${later} smaller ${later === 1 ? "improvement is" : "improvements are"} in Findings.` : ""}</Nothing> : (
        <>
          <ol className="divide-y divide-[var(--border-2)]">
            {shown.map((i, at) => {
              const task = i.lead.task;
              const href = task ? findingTaskHref(task) : null;
              return (
                <li key={i.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3 first:pt-0 sm:flex-nowrap">
                  <span className="w-4 shrink-0 text-right text-sm leading-5 tabular-nums text-[var(--text-4)]">{at + 1}</span>
                  <div className="min-w-0 flex-1 basis-[calc(100%-2rem)] sm:basis-0">
                    <p className="text-sm font-medium leading-5 text-[var(--text-1)]">{i.title}</p>
                    <p className="mt-1 text-xs leading-4 text-[var(--text-3)]">
                      <span className={i.tier === "P1" ? "text-[var(--danger-500)]" : undefined}>{TIER_WORDS[i.tier].title}</span>
                      {i.effort ? ` · ${EFFORT_WORDS[i.effort]} to fix` : ""} · {i.owner}
                      {task ? ` · ${task.assigneeName ? `With ${task.assigneeName}` : "On the board, nobody has it"}` : ""}
                    </p>
                  </div>
                  <div className="ml-7 shrink-0 sm:ml-0">
                    {href ? <Link href={href} className="whitespace-nowrap text-xs leading-6 text-[var(--brand-600)] hover:underline">View task</Link>
                      : sendToBoard && !task ? <Button size="xs" variant="secondary" disabled={sending !== null} onClick={() => void send([i])}>{sending === i.id ? "Sending…" : "Send to board"}</Button> : null}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--border-2)] pt-3">
            <button type="button" onClick={onOpenFindings} className="text-xs text-[var(--brand-600)] hover:underline">
              {work.length > SHOWN ? `See all ${work.length}, and how to fix them` : "See how to fix them"}
            </button>
            {sendToBoard && unsent.length > 1 && (
              <Button size="xs" variant="secondary" disabled={sending !== null} onClick={() => void send(unsent)}>{sending ? "Sending…" : `Put all ${unsent.length} on the board`}</Button>
            )}
            {!linked && <span className="text-xs text-[var(--text-3)]">Link this scan to a client to put these on their board.</span>}
          </div>
          {error && <p role="alert" className="mt-2 text-xs text-[var(--danger-500)]">{error}</p>}
        </>
      )}
    </Card>
  );
}

type Part = "pages" | "api" | "data" | "services" | "settings" | "jobs" | "apps";

function MapCard({ num, map }: { num: string; map: ProductMap }) {
  const options = ([
    { value: "pages", label: pageWord(map), count: map.pageCount },
    { value: "api", label: "API", count: map.apiCount },
    { value: "data", label: "Data", count: map.modelCount },
    { value: "services", label: "Services", count: map.services.length },
    { value: "settings", label: "Settings", count: map.settings.length },
    { value: "jobs", label: "Schedules", count: map.jobs.length },
    { value: "apps", label: "Packages", count: map.apps.length },
  ] as { value: Part; label: string; count: number }[]).filter((o) => o.count > 0);
  const [chosen, setChosen] = useState<Part | null>(null);
  const [query, setQuery] = useState("");
  const part = chosen ?? options[0]?.value;
  const q = query.trim().toLowerCase();
  const hit = (...s: (string | null | undefined)[]) => !q || s.some((x) => x?.toLowerCase().includes(q));
  const unread = map.unread ? `Pulse does not read ${map.unread} yet, so those are not listed here.` : null;
  if (!part) return <Card title={`${num} // WHAT IT IS MADE OF`}><Nothing>{unread ?? "Pulse did not recognise any pages, screens, API or data in this repository."}</Nothing></Card>;

  const rows: Row[] =
    part === "data" ? map.models.filter((m) => hit(m.name, m.file, ...m.links, ...(m.personal ?? []), m.personal?.length ? "personal data" : null)).map((m) => ({ key: m.name, name: m.name, note: `${m.fields} ${m.fields === 1 ? "field" : "fields"}${m.links.length ? `, linked to ${m.links.slice(0, 5).join(", ")}${m.links.length > 5 ? ` and ${m.links.length - 5} more` : ""}` : ""}${m.personal?.length ? `. Looks like it holds personal data: ${m.personal.join(", ")}` : ""}`, href: fileUrl(map, m.file) }))
    : part === "services" ? map.services.filter((s) => hit(s.name, s.what, s.because)).map((s) => ({ key: s.name, name: s.name, note: `${s.what}. Found from ${s.because}.` }))
    : part === "settings" ? map.settings.filter((s) => hit(s.name, ...s.files)).map((s) => ({ key: s.name, name: s.name, mono: true, note: [s.how ? `Comes from ${s.how}` : null, s.documented ? null : s.how && s.how !== ".env" ? "Not written down" : "Not in the example file", s.inBrowser ? "Visible in the browser, so never a secret" : null, s.files[0] ? `Used in ${s.files.join(", ")}` : map.read.truncated ? null : "Not found in the code"].filter(Boolean).join(". "), href: s.files[0] ? fileUrl(map, s.files[0]) : undefined }))
    : part === "jobs" ? map.jobs.filter((j) => hit(j.name, j.when, j.file)).map((j, i) => ({ key: `${j.name}${i}`, name: j.name, note: j.when, href: fileUrl(map, j.file) }))
    : part === "apps" ? map.apps.filter((a) => hit(a.name, a.path, a.what)).map((a) => ({ key: a.path, name: a.path, mono: true, note: a.what === "App" || a.what === "Package" ? a.name : a.what, href: fileUrl(map, a.path) }))
    : [];

  return (
    <Card title={`${num} // WHAT IT IS MADE OF`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="-mx-1 max-w-full overflow-x-auto px-1"><Segmented label="Part of the product" options={options} value={part} onChange={setChosen} className="min-w-max" /></div>
        <label className="relative block w-full sm:w-56">
          <span className="sr-only">Find in this list</span>
          <MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find" className="app-input h-9 w-full pl-8 text-sm" />
        </label>
      </div>
      <div className="mt-3 max-h-[30rem] overflow-y-auto">
        {part === "api" && !q && Boolean(map.openWrites?.length) && (
          <section className="mb-2 border-b border-[var(--border-2)] pb-2">
            <Heading>Check these first ({map.openWrites!.length})</Heading>
            <p className="text-xs leading-5 text-[var(--text-3)]">They can change data, and Pulse saw nothing in the code that asks who is calling. Some may be open on purpose.</p>
            <Rows rows={map.openWrites!.map((r) => ({ key: `${r.file}${r.path}`, name: r.path, mono: true, note: (r.guard?.only ?? r.methods)?.join(", ") ?? "", href: fileUrl(map, r.file) }))} />
          </section>
        )}
        {part === "pages" || part === "api" ? <Areas key={`${part}${q}`} areas={part === "pages" ? map.pages : map.api} q={q} map={map} />
          : rows.length === 0 ? <Nothing>Nothing matches.</Nothing> : <Rows rows={rows} />}
      </div>
      {(part === "pages" || part === "api" ? !map.routesComplete : map.read.truncated) && <p className="mt-3 text-xs leading-5 text-[var(--text-3)]">Pulse read {map.read.files.toLocaleString()} of {map.read.of.toLocaleString()} files this time, so something missing here may still exist.</p>}
      {unread && <p className="mt-3 text-xs leading-5 text-[var(--text-3)]">{unread}</p>}
      {part === "settings" && <p className="mt-3 text-xs leading-5 text-[var(--text-3)]">Names only. Pulse never reads or keeps the values.</p>}
    </Card>
  );
}

function Areas({ areas, q, map }: { areas: MapArea[]; q: string; map: ProductMap }) {
  const found = areas.map((a) => ({ ...a, routes: q ? a.routes.filter((r) => `${a.name} ${r.path} ${r.file} ${r.note ?? ""} ${r.guard ? guardWords(r.guard) : ""}`.toLowerCase().includes(q)) : a.routes })).filter((a) => a.routes.length > 0);
  if (found.length === 0) return <Nothing>Nothing matches.</Nothing>;
  return (
    <div className="divide-y divide-[var(--border-2)]">
      {found.map((a) => (
        <details key={a.name} open={Boolean(q) || areas.length <= 3} className="py-2">
          <summary className="cursor-pointer text-sm font-medium text-[var(--text-1)]">{a.name} <span className="font-normal tabular-nums text-[var(--text-4)]">{q ? a.routes.length : a.routes.length + a.more}</span></summary>
          <Rows rows={a.routes.map((r) => ({ key: `${r.path}${r.file}`, name: r.path, mono: true, note: [r.note, r.methods?.join(", "), r.guard && guardWords(r.guard), map.pageWord && !r.note && !r.path.startsWith("/") ? r.file : null].filter(Boolean).join(". "), href: fileUrl(map, r.file) }))} />
          {a.more > 0 && !q && <p className="mt-1 text-xs text-[var(--text-3)]">And {a.more} more.</p>}
        </details>
      ))}
    </div>
  );
}

/** A long path wraps between folders rather than in the middle of a name. */
const breakAtSlashes = (path: string) => path.split(/(?<=\/)/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>);

interface Row { key: string; name: string; note: string; mono?: boolean; href?: string }

function Rows({ rows }: { rows: Row[] }) {
  return (
    <ul className="divide-y divide-[var(--border-2)]">
      {rows.map((r) => {
        const name = <span className={r.mono ? "[overflow-wrap:anywhere] font-mono text-[12px] [font-variant-ligatures:none]" : "break-words text-sm"}>{r.mono ? breakAtSlashes(r.name) : r.name}</span>;
        return (
          <li key={r.key} className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            {r.href ? <a href={r.href} target="_blank" rel="noreferrer" className="min-w-0 text-[var(--text-1)] hover:text-[var(--brand-600)] hover:underline">{name}</a> : <span className="min-w-0 text-[var(--text-1)]">{name}</span>}
            <span className="min-w-0 break-words text-xs leading-5 text-[var(--text-3)]">{r.note}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Card({ title, right, children }: { title: string; right?: string; children: ReactNode }) {
  return (
    <section className="widget-card">
      <div className="widget-header"><span className="widget-header-label">{title}</span>{right && <span className="widget-header-right">{right}</span>}</div>
      <div className="widget-body">{children}</div>
    </section>
  );
}
const Heading = ({ children }: { children: ReactNode }) => <p className="widget-data-label mb-1">{children}</p>;
const Nothing = ({ children }: { children: ReactNode }) => <p className="text-sm leading-6 text-[var(--text-3)]">{children}</p>;

function Copy({ text, label, disabled }: { text: () => string; label: string; disabled?: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try { await navigator.clipboard.writeText(text()); setState("copied"); } catch { setState("failed"); }
    setTimeout(() => setState("idle"), 2000);
  }
  return (
    <Button size={disabled === undefined ? "xs" : "sm"} variant="secondary" disabled={disabled} onClick={() => void copy()} leadingIcon={<ClipboardDocumentIcon className="h-3.5 w-3.5" />}>
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : label}</span>
    </Button>
  );
}

const fileUrl = (map: ProductMap, path: string) => `https://github.com/${map.repo}/blob/HEAD/${path.split("/").map(encodeURIComponent).join("/")}`;
const fileName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "product";
const list = (s: string[]) => (s.length < 2 ? s.join("") : `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}`);

function save(name: string, text: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
