"use client";

import { useEffect, useRef, useState } from "react";
import { viewAsHeaders } from "@/lib/api";
import { Button } from "@/components/ui/button";
import type { BriefLine, ClientBrief } from "@/lib/dispatch/pilot-brief";

type Passage = { title: string; date: string; text: string; href: string };
type Reply = { id?: string; pending?: boolean; passages?: Passage[] };
type Access = { facts: boolean; brief: boolean };
const shortDate = (date: string) => new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London",
});
const labels: Record<BriefLine["kind"], string> = {
  decision: "Decision", check: "Worth checking", commitment: "Possible commitment", fact: "Client note",
};

async function send<T>(body: Record<string, string>, signal: AbortSignal): Promise<T> {
  const r = await fetch("/api/dispatch/local", {
    method: "POST", cache: "no-store", redirect: "error", credentials: "same-origin", signal,
    headers: { "Content-Type": "application/json", ...viewAsHeaders() }, body: JSON.stringify(body),
  });
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}

function sourceLink(client: string, href: string) {
  const base = "/app/portal/" + encodeURIComponent(client);
  if (href === base + "/wiki") return href;
  if (href?.startsWith(base + "?meeting=") && /^[a-zA-Z0-9_-]{1,120}$/.test(href.slice(base.length + 9))) return href;
}

function Extract({ item, client }: { item: Passage; client: string }) {
  const link = sourceLink(client, item.href);
  return <figure className="min-w-0 space-y-1 break-words">
    <blockquote className="whitespace-pre-wrap leading-relaxed">{item.text}</blockquote>
    <figcaption className="text-xs leading-relaxed">
      {link ? <a className="underline underline-offset-2" href={link}>{item.title}</a> : item.title}
      {" · "}<time dateTime={item.date}>{shortDate(item.date)}</time>
    </figcaption>
  </figure>;
}

function Brief({ data }: { data: ClientBrief }) {
  const d = data.delivery;
  const date = new Date(data.checkedAt);
  const sources = [data.meetings + (data.meetings === 1 ? " meeting" : " meetings"),
    data.requests + (data.requests === 1 ? " request" : " requests")].join(" · ");
  const checked = date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });
  return <section aria-label="Client overview" className="space-y-3 py-2">
    <div className="text-xs">Checked {checked} UK time</div>
    <div className="space-y-1">
      <h4 className="font-semibold">Decisions and follow-ups</h4>
      {data.notes !== "ready" ? <p>{data.notes === "off" ? "Client notes are switched off." : "Client notes couldn’t be checked."}</p>
        : !data.lines.length ? <p>No eligible notes were found in the current selection.</p>
        : <>
          <p className="py-1 text-xs">Sources represented · {sources}</p>
          <p className="text-xs">Follow-ups reflect the wording at the time. Check whether they’re still open.</p>
          <ul className="divide-y divide-[var(--border-2)]">
            {data.lines.map((item, i) => <li key={i} className="space-y-1 py-3">
              <div className="text-xs font-medium">{labels[item.kind]} · {item.source === "meeting" ? "Meeting" : "Request"}</div>
              <Extract item={item} client={data.client} />
            </li>)}
          </ul>
        </>}
    </div>
    {d ? <div className="space-y-2 border-t border-[var(--border-2)] pt-3">
      <h4 className="font-semibold">Delivery</h4>
      <dl className="grid grid-cols-2 gap-2">
        {([["Open", d.open], ["Awaiting a reply", d.waiting], ["Overdue", d.overdue], ["No due date", d.undated]] as const)
          .map(([label, count]) => <div key={label} className="rounded-lg border border-[var(--border-2)] p-2">
            <dt className="text-xs">{label}</dt><dd className="text-lg font-semibold tabular-nums">{count}</dd>
          </div>)}
      </dl>
      <p>{d.dueThisMonth} due this month · {d.dueNextMonth} next month</p>
      <p>{d.doneThisWeek} marked done in the last 7 days · {d.donePreviousWeek} in the previous 7</p>
      {d.unedited14Days > 0 && <p>{d.unedited14Days} open {d.unedited14Days === 1 ? "task" : "tasks"} with no edits in 14 days.</p>}
      <p className="text-xs">Top-level tasks only. Comments can occur without an edit. Due dates can include overdue work. Marked done doesn’t mean signed off.</p>
    </div> : <p role="status">Delivery counts couldn’t be checked.</p>}
  </section>;
}

export function LocalPilot({ client }: { client: string }) {
  // Remount on a client change even if the calling panel omits its key.
  return <PilotPanel key={client} client={client} />;
}

function PilotPanel({ client }: { client: string }) {
  const [access, setAccess] = useState<Access | null>(null);
  const [mode, setMode] = useState<"ask" | "brief">("ask");
  const [question, setQuestion] = useState("");
  const [status, setStatus] = useState("");
  const [working, setWorking] = useState(false);
  const [passages, setPassages] = useState<Passage[]>([]);
  const [brief, setBrief] = useState<ClientBrief | null>(null);
  const active = useRef<AbortController | null>(null);
  const details = useRef<HTMLDetailsElement | null>(null);
  const valid = question.trim().length >= 3 && question.length <= 400;

  function clear() {
    active.current?.abort();
    active.current = null;
    setWorking(false);
    setBrief(null);
    setPassages([]);
    setStatus("");
  }

  useEffect(() => {
    const ctl = new AbortController();
    void send<Access>({ action: "access", client }, ctl.signal).then(r => {
      if (!ctl.signal.aborted) setAccess(r);
    }).catch(() => {});
    function hide() {
      if (details.current) details.current.open = false;
      clear();
      setQuestion("");
      setMode("ask");
    }
    const onVisibility = () => { if (document.hidden) hide(); };
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      ctl.abort();
      active.current?.abort();
      active.current = null;
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [client]);

  async function run(view: "ask" | "brief") {
    if (active.current || (view === "ask" ? !valid : !access?.brief)) return;
    clear();
    setMode(view);
    const ctl = new AbortController();
    active.current = ctl;
    const timer = window.setTimeout(() => ctl.abort(), view === "ask" ? 108000 : 18000);
    setWorking(true);
    setStatus(view === "brief" ? "Checking Foundry…" : "Checking sources with Memory Mac…");
    try {
      if (view === "brief") {
        const result = await send<ClientBrief>({ action: "brief", client }, ctl.signal);
        if (active.current !== ctl || ctl.signal.aborted) return;
        if (result.client !== client || !Array.isArray(result.lines) || result.lines.length > 6) throw Error();
        setBrief(result);
        setStatus("");
        return;
      }
      let r = await send<Reply>({ action: "ask", question, client }, ctl.signal);
      const id = r.id;
      if (id) {
        do {
          await new Promise(resolve => window.setTimeout(resolve, 2200));
          if (active.current !== ctl || ctl.signal.aborted) return;
          r = await send<Reply>({ action: "result", id, question, client }, ctl.signal);
        } while (r.pending);
      }
      if (active.current !== ctl || ctl.signal.aborted) return;
      if (!Array.isArray(r.passages) || r.passages.length > 3) throw Error();
      setPassages(r.passages);
      setStatus(r.passages.length ? "Source extracts · Check the original before relying on a decision."
        : "No matching evidence. Try a feature name or a shorter question.");
    } catch (error) {
      if (active.current !== ctl) return;
      const reason = error instanceof Error ? error.message : "";
      setStatus(reason === "409" ? "Another question is in progress. Try again shortly."
        : reason === "403" ? "Access or sources changed. Reopen this client."
        : view === "brief" ? "The overview couldn’t be checked. Try again."
        : "Memory Mac couldn’t answer. Check the Mac connection and try again.");
    } finally {
      window.clearTimeout(timer);
      if (active.current === ctl) {
        if (ctl.signal.aborted) setStatus("The check timed out. Try again.");
        active.current = null;
        setWorking(false);
      }
    }
  }

  if (!access) return null;
  return <details ref={details} className="mx-4 my-3 min-w-0 rounded-xl border border-[var(--border-2)] p-3 text-sm"
    onToggle={e => { if (!e.currentTarget.open) { clear(); setQuestion(""); setMode("ask"); } }}>
    <summary className="cursor-pointer font-medium">Ask Memory Mac</summary>
    <div className="flex flex-wrap gap-2 py-2">
      {access.brief && <Button type="button" size="sm" variant="tertiary" disabled={working}
        onClick={() => {
          if (mode === "ask") void run("brief");
          else { clear(); setMode("ask"); }
        }}>
        {mode === "ask" ? "Client overview" : "Ask a question"}
      </Button>}
      {mode === "brief" && <Button type="button" size="sm" variant="tertiary" disabled={working}
        onClick={() => void run("brief")}>Refresh</Button>}
    </div>
    {mode === "ask" && <>
      <p className="text-xs">{access.facts ? "Selected wiki pages and current client facts and decisions." : "Selected wiki pages only."} Read-only · Separate from regular Dispatch chat.</p>
      <form onSubmit={e => { e.preventDefault(); e.stopPropagation(); void run("ask"); }}>
        <input className="app-input my-2 w-full" aria-label="Question about this client" value={question}
          autoComplete="off" minLength={3} maxLength={400} required disabled={working}
          placeholder={access.facts ? "What did we agree about testing?" : "What does the brief say about testing?"}
          onChange={e => { setQuestion(e.target.value); setPassages([]); setStatus(""); }} />
        {!working && <Button type="submit" size="sm" variant="tertiary" disabled={!valid}>Find evidence</Button>}
      </form>
    </>}
    {working && <Button type="button" variant="tertiary" size="sm"
      onClick={() => { clear(); setStatus(mode === "ask" ? "Stopped waiting. The question may still be processing." : "Check cancelled."); }}>Cancel</Button>}
    <div role="status" className="mt-1 text-xs">{status}</div>
    {(brief || passages.length > 0) && <div className="mt-2 max-h-[min(42dvh,26rem)] overflow-y-auto overscroll-contain pr-2"
      role="region" aria-label={brief ? "Overview results" : "Source extracts"} tabIndex={0}>
      {brief && <Brief data={brief} />}
      {passages.map((p, i) => <div key={i} className="my-3 border-l-2 pl-3"><Extract item={p} client={client} /></div>)}
    </div>}
  </details>;
}
