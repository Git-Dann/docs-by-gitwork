"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AtlasPanel,
  date,
  fmt,
  post,
  type Directory,
  type Folder,
  type Report,
} from "./atlas-panel";

const card = "rounded-xl border border-[var(--border-2)] bg-[var(--surface-0)] p-4 sm:p-5";
const muted = "text-xs text-[var(--text-3)]";
const link = "text-sm font-medium text-[var(--brand-700)] underline-offset-4 hover:underline";
const axis = "var(--text-3)";
const colours = ["#118467", "#7c6acc", "#3280c9"];

export function WorkEntry() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    void post({ action: "probe", client: "_company" }, ctl.signal)
      .then((r) => {
        if (!ctl.signal.aborted) setEnabled(r.state === "access");
      })
      .catch(() => {});
    return () => ctl.abort();
  }, []);
  return enabled ? (
    <Link className={link} href="/app/work-intelligence">
      Work intelligence →
    </Link>
  ) : null;
}

const monthLabel = (value: string) =>
  new Date(value + "T12:00Z").toLocaleDateString("en-GB", {
    month: "short",
    timeZone: "Europe/London",
  });
function Chart({ report: r, mail = false }: { report: Report; mail?: boolean }) {
  const m = r.months;
  const hasMail = m.some((x) => x.mail !== null);
  const peak = Math.max(1, ...m.map((x) => (mail ? (x.mail ?? 0) : Math.max(x.created, x.done))));
  const max = Math.ceil(peak / 4) * 4;
  const width = 600 / m.length;
  const first = m.findIndex((x) => x.created + x.done > 0);
  if (mail && !hasMail) {
    return (
      <section className={card}>
        <h2 className="text-base font-semibold">Incoming work email</h2>
        <p className="my-4 text-sm">Mail counts unavailable</p>
        <p className={muted}>
          Received counts appear when the Work Mac and Gmail are connected. No messages or sender
          details appear here.
        </p>
      </section>
    );
  }
  const title = mail ? "Incoming work email" : "Recorded task flow";
  return (
    <section className={card}>
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="my-2 flex gap-4 text-xs">
        {(mail ? ["Received"] : ["Created", "Completed"]).map((s, i) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ background: colours[mail ? 2 : i] }}
            />
            {s}
          </span>
        ))}
      </div>
      <svg
        viewBox="0 0 672 244"
        role="img"
        aria-label={title + ". Monthly values are in the table below."}
        className="block w-full"
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i}>
            <path d={"M54 " + (203 - i * 45) + "H656"} stroke={axis} opacity=".18" />
            <text x="47" y={208 - i * 45} textAnchor="end" fill={axis} fontSize="13">
              {fmt((i * max) / 4)}
            </text>
          </g>
        ))}
        {m.map((x, i) => {
          const left = 54 + (i + 0.5) * width;
          const missing = !mail && (first === -1 || i < first);
          return (
            <g key={x.start}>
              {(mail ? [x.mail] : [x.created, x.done]).map((v, j) => {
                if (v === null || missing)
                  return j === 0 ? (
                    <text key={j} x={left} y="195" textAnchor="middle" fill={axis}>
                      –
                    </text>
                  ) : null;
                const height = (180 * v) / max;
                return (
                  <rect
                    key={j}
                    x={left + width * (mail ? -0.28 : j === 0 ? -0.35 : 0.035)}
                    y={203 - height}
                    width={width * (mail ? 0.56 : 0.315)}
                    height={height}
                    rx="2"
                    fill={colours[mail ? 2 : j]}
                  >
                    <title>
                      {date(x.start)} · {fmt(v)}
                    </title>
                  </rect>
                );
              })}
              <text x={left} y="226" fontSize="13" fill={axis} textAnchor="middle">
                {monthLabel(x.start)}
              </text>
            </g>
          );
        })}
      </svg>
      <p className={muted}>
        {mail
          ? "Received by the connected Work mailbox. Includes archived mail."
          : "Top-level tasks. A dash means no earlier history was observed."}
      </p>
    </section>
  );
}

function Comparison({ report: r }: { report: Report }) {
  const full = r.months.filter(
    (m) => m.start.endsWith("-01") && m.until.endsWith("-01") && m.until <= r.through,
  );
  const a = full[full.length - 2],
    b = full[full.length - 1];
  if (!a || !b) return null;
  const first = r.months.find((m) => m.created + m.done > 0);
  const observed = !!first && a.start >= first.start;
  const label = (v: string) =>
    new Date(v + "T12:00Z").toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
      timeZone: "Europe/London",
    });
  const metrics = [
    ["Tasks in", observed ? a.created : null, observed ? b.created : null],
    ["Tasks done", observed ? a.done : null, observed ? b.done : null],
    ["Active clients", observed ? a.clients : null, observed ? b.clients : null],
    ["Email received", a.mail, b.mail],
  ] as const;
  return (
    <section className={card}>
      <h2 className="font-semibold">What changed</h2>
      <p className={muted}>
        {label(b.start)} compared with {label(a.start)} · Full months
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        {metrics.map(([name, old, now]) => (
          <div key={name}>
            <dt className={muted}>{name}</dt>
            <dd className="mt-1 text-sm tabular-nums">
              {old === null || now === null ? (
                "Unavailable"
              ) : (
                <>
                  <span>
                    {fmt(old)} → {fmt(now)}
                  </span>
                  <span className="mt-1 block font-semibold">
                    {now === old
                      ? "No change"
                      : (now > old ? "+" : "") +
                        fmt(now - old) +
                        (old ? " (" + (((now - old) * 100) / old).toFixed(1) + "%)" : "")}
                  </span>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {observed && (
        <p className="mt-4 border-t border-[var(--border-2)] pt-3 text-sm">
          {b.created === b.done
            ? "The team completed as many tasks as came in."
            : b.created > b.done
              ? fmt(b.created - b.done) + " more tasks came in than were completed."
              : fmt(b.done - b.created) + " more tasks were completed than came in."}{" "}
          Counts exclude subtasks. They measure volume only.
        </p>
      )}
    </section>
  );
}

export function Activity({ report: r }: { report: Report }) {
  const sum = (key: "mail" | "created" | "done") =>
    r.months.some((m) => m[key] == null) ? null : r.months.reduce((n, m) => n + (m[key] ?? 0), 0);
  const first = r.months.findIndex((x) => x.created + x.done > 0);
  const totals = [
    ["Emails received", sum("mail")],
    ["Client boards", r.boards],
    ["Tasks created", sum("created")],
    ["Tasks completed", sum("done")],
  ] as const;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Business activity</h2>
        <span className={muted}>
          {date(r.first)} – {date(r.through)} · Includes today so far
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {totals.map(([label, n]) => (
          <section className={card} key={label}>
            <p className={muted}>{label}</p>
            <strong className="mt-1 block text-2xl font-semibold tabular-nums">{fmt(n)}</strong>
          </section>
        ))}
      </div>
      <p className={muted}>
        Top-level tasks on active boards in Foundry. Completed counts use tasks still marked done.
        The first and last months can be partial.{" "}
        {r.partial || r.missing
          ? r.partial + " incomplete boards · " + r.missing + " unavailable."
          : ""}
      </p>
      <div className="grid gap-4 xl:grid-cols-2">
        <Chart report={r} />
        <Chart report={r} mail />
      </div>
      <Comparison report={r} />
      <details className={card}>
        <summary className="cursor-pointer text-sm font-semibold">Monthly figures</summary>
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-right text-sm tabular-nums">
            <caption className="py-2 text-left text-xs">
              Active clients had a task created or completed that month. Gap is created minus
              completed.
            </caption>
            <thead>
              <tr>
                {["From", "Emails", "Created", "Done", "Gap", "Active clients"].map((s) => (
                  <th key={s} className="whitespace-nowrap p-2 first:text-left" scope="col">
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...r.months].reverse().map((m, i) => {
                const known = first >= 0 && r.months.length - 1 - i >= first;
                return (
                  <tr key={m.start} className="border-t border-[var(--border-2)]">
                    <th className="whitespace-nowrap p-2 text-left font-medium" scope="row">
                      {date(m.start)}
                    </th>
                    <td className="p-2">{fmt(m.mail)}</td>
                    {[m.created, m.done, m.created - m.done, m.clients].map((v, j) => (
                      <td key={j} className="p-2">
                        {known ? fmt(v) : "—"}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function Folders({ client }: { client: string }) {
  const [target, setTarget] = useState("");
  const [folder, setFolder] = useState<Folder>();
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const ctl = new AbortController();
    setNotice("Checking your Drive access…");
    setFolder(undefined);
    void post({ action: "folder", client, folder: target }, ctl.signal)
      .then((r) => {
        if (ctl.signal.aborted) return;
        if (r.state !== "folder") throw Error();
        setFolder(r);
        setNotice(r.items.length ? "" : "No visible files or folders here.");
      })
      .catch(() => {
        if (!ctl.signal.aborted)
          setNotice("This folder is unavailable. Check your Google Drive connection in Foundry.");
      });
    return () => ctl.abort();
  }, [client, target]);
  return (
    <div className="mt-4">
      <h3 className="font-semibold">Google Drive</h3>
      {notice && (
        <p className="my-2 text-sm" role="status">
          {notice}
        </p>
      )}
      {target && !folder && (
        <button className={link} onClick={() => setTarget("")}>
          Back to client folder
        </button>
      )}
      {folder && (
        <>
          <nav aria-label="Folder path" className="my-3 flex flex-wrap gap-2">
            {folder.crumbs.map((c, i) => (
              <button type="button" key={c.id} className={link} onClick={() => setTarget(c.id)}>
                {i ? "› " : ""}
                {c.name}
              </button>
            ))}
          </nav>
          <ul className="max-h-72 overflow-y-auto">
            {folder.items.map((item, i) => (
              <li
                key={i}
                className="flex items-center gap-3 border-t border-[var(--border-2)] py-2 text-sm"
              >
                <span className="w-14 shrink-0 text-xs uppercase text-[var(--text-3)]">
                  {item.kind}
                </span>
                {item.id ? (
                  <button
                    type="button"
                    className={link + " break-all text-left"}
                    onClick={() => setTarget(item.id!)}
                  >
                    {item.name} →
                  </button>
                ) : (
                  <span className="break-all">{item.name}</span>
                )}
              </li>
            ))}
          </ul>
          {folder.limited && (
            <p className={muted}>Partial folder listing. Open Drive for the rest.</p>
          )}
        </>
      )}
    </div>
  );
}

function Clients({ data: d }: { data: Directory }) {
  const [selected, select] = useState("");
  const [filter, setFilter] = useState("");
  if (!d.sources.length && !d.clients.length)
    return (
      <section className={card}>
        <h2 className="font-semibold">How the figures are built</h2>
        <p className="mt-2 text-sm">
          Foundry counts tasks by month. The Work Mac supplies email totals when available. Client
          records are unavailable for this session.
        </p>
      </section>
    );
  const current = d.clients.find((x) => x.slug === selected);
  const clients = d.clients.filter((x) =>
    x.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className={card}>
        <h2 className="font-semibold">Your clients</h2>
        <p className={muted}>
          Last 28 days · Open is the current backlog. Select a client to explore.
        </p>
        <input
          className="app-input my-3 w-full"
          type="search"
          autoComplete="off"
          aria-label="Filter clients"
          placeholder="Find a client"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-right text-sm tabular-nums">
            <thead>
              <tr>
                {["Client", "In", "Done", "Open"].map((t) => (
                  <th key={t} className="p-2 first:text-left" scope="col">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {clients.map((c) => (
                <tr key={c.slug} className="border-t border-[var(--border-2)]">
                  <th scope="row" className="p-2 text-left">
                    <button
                      type="button"
                      aria-pressed={selected === c.slug}
                      className={link}
                      onClick={() => select(c.slug)}
                    >
                      {c.name}
                    </button>
                  </th>
                  {[c.created, c.done, c.open].map((v, i) => (
                    <td className="p-2" key={i}>
                      {fmt(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!clients.length && (
          <p className={muted}>
            {filter ? "No matching clients." : "No active clients in your scope."}
          </p>
        )}
        {d.limited && <p className={muted}>Showing the first 200 clients.</p>}
      </section>
      <section className={card}>
        <h2 className="font-semibold">{current?.name ?? "How answers are built"}</h2>
        {current ? (
          <div key={current.slug}>
            <AtlasPanel client={current.slug} company={false} />
            {current.linked ? (
              <Folders client={current.slug} />
            ) : (
              <p className={muted}>No available Drive connection for this client.</p>
            )}
          </div>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center text-sm">
              <div className="grid gap-1.5">
                {d.sources.map((s) => (
                  <div
                    key={s}
                    className="rounded-md border border-[var(--border-2)] p-2 capitalize"
                  >
                    {s}
                  </div>
                ))}
              </div>
              <span aria-hidden>→</span>
              <div className="grid gap-2">
                <div className="rounded-lg bg-[var(--surface-1)] p-3">Foundry access check</div>↓
                <div className="rounded-lg bg-[var(--surface-1)] p-3">Local evidence selection</div>
                ↓<div className="rounded-lg bg-[var(--surface-1)] p-3">Dated sources</div>
              </div>
            </div>
            <p className="mt-4 text-xs text-[var(--text-3)]">
              These source types are enabled. Each answer uses only records verified for your login
              and selected client.
            </p>
          </>
        )}
        {current && (
          <button className={link + " mt-3"} onClick={() => select("")}>
            How answers are built
          </button>
        )}
      </section>
    </div>
  );
}

export function WorkBrain() {
  const [attempt, retry] = useState(0);
  const [data, setData] = useState<Directory>();
  const [report, setReport] = useState<Report>();
  const [message, setMessage] = useState("Checking your Foundry access…");
  useEffect(() => {
    const ctl = new AbortController();
    let id: string | undefined;
    const cancel = () => {
      if (id) void post({ action: "cancel", id }, AbortSignal.timeout(4000)).catch(() => {});
      id = undefined;
    };
    const hide = () => {
      if (!document.hidden) {
        retry((n) => n + 1);
        return;
      }
      ctl.abort();
      cancel();
      setData(undefined);
      setReport(undefined);
      setMessage("Checking access…");
    };
    document.addEventListener("visibilitychange", hide);
    async function load() {
      let showFlow = false;
      setData(undefined);
      setReport(undefined);
      setMessage("Checking your Foundry access…");
      try {
        const r = await post({ action: "directory" }, ctl.signal);
        if (r.state !== "directory" || ctl.signal.aborted) return;
        setData(r);
        showFlow = r.online;

        setMessage("Reading the last 12 months…");
        const signal = AbortSignal.any([ctl.signal, AbortSignal.timeout(105000)]);
        let result = await post({ action: r.online ? "year" : "flow" }, signal);
        if (result.state === "waiting") {
          id = result.id;
          if (!id) throw Error();
          while (result.state === "waiting") {
            await new Promise((resolve) => window.setTimeout(resolve, 2200));
            signal.throwIfAborted();
            result = await post({ action: "result", id }, signal);
          }
        }
        signal.throwIfAborted();
        if (result.state !== "ready" || !("year" in result)) throw Error();
        setReport(result.year);
        setMessage(r.online ? "" : "Work Mac offline · Showing Foundry task activity.");
        id = undefined;
      } catch {
        if (!ctl.signal.aborted) {
          cancel();
          if (showFlow) {
            const backup = await post({ action: "flow" }, ctl.signal).catch(() => null);
            if (ctl.signal.aborted) return;
            if (backup?.state === "ready" && "year" in backup) {
              setReport(backup.year);
              setMessage("Mac figures unavailable · Showing Foundry task activity.");
              return;
            }
          }
          setMessage("Work figures unavailable. Check access or retry shortly.");
        }
      }
    }
    void load();
    return () => {
      ctl.abort();
      cancel();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [attempt]);
  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/app" className={link}>
          ← Foundry HQ
        </Link>
        <span className={muted} role="status">
          {message ||
            "Work only · " +
              (data
                ? new Date(data.through).toLocaleTimeString("en-GB", {
                    timeZone: "Europe/London",
                    hour: "2-digit",
                    minute: "2-digit",
                  }) + " UK time"
                : "")}
        </span>
        <button className={link} onClick={() => retry((n) => n + 1)}>
          Refresh
        </button>
      </div>
      {report && <Activity report={report} />}
      {data && <Clients data={data} />}
    </div>
  );
}
