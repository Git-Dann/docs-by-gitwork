"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { usePulseScan } from "@/hooks/use-pulse";
import { cn, formatDate } from "@/lib/format";
import { compareSpeed } from "@/lib/pulse-speed-compare";
import { companiesToTry } from "@/server/pulse-speed/without";
import { fileName, sayBytes, saySeconds } from "@/server/pulse-speed/words";
import type { PulseScanRecord } from "@/types/pulse";
import type { SpeedFinding, SpeedLab, SpeedMetricKey, SpeedRating, SpeedWeightType } from "@/types/pulse-speed";
import { SpeedWithoutCompanies } from "./speed-without";
import { VitalMetric, VitalScore } from "./vitals";

/**
 * How fast the page is on a phone, and what to change first. The figures are Pulse's own
 * (src/server/pulse-agents/speed-lab.ts); Google's Lighthouse scores sit under them when the
 * scan has them. A scan from before the speed lab shows whatever it did have.
 */

const RATING: Record<SpeedRating, { word: string; cls: string }> = {
  good: { word: "Good", cls: "border-[var(--success-500)]/40 bg-[var(--success-50)] text-[var(--success-text)]" },
  "needs-work": { word: "Needs work", cls: "border-[var(--warning-500)]/40 bg-[var(--warning-50)] text-[var(--warning-text)]" },
  poor: { word: "Poor", cls: "border-[var(--danger-500)]/40 bg-[var(--danger-50)] text-[var(--danger-500)]" },
};

const METRICS: { key: SpeedMetricKey; name: string; short: string; aim: string }[] = [
  { key: "lcp", name: "Main content appears", short: "LCP", aim: "Aim for under 2.5 seconds" },
  { key: "fcp", name: "First thing appears", short: "FCP", aim: "Aim for under 1.8 seconds" },
  { key: "tbt", name: "Page ignores taps for", short: "TBT", aim: "Aim for under 200 ms" },
  { key: "cls", name: "Page jumps while loading", short: "CLS", aim: "Aim for under 0.1" },
  { key: "ttfb", name: "Server starts to answer", short: "TTFB", aim: "Aim for under 800 ms" },
];

const TYPE_NAME: Record<SpeedWeightType, string> = { image: "Images", script: "Scripts", style: "Styles", font: "Fonts", html: "The page itself", media: "Video and sound", other: "Other" };

const say = (key: SpeedMetricKey, v: number) => (key === "cls" ? v.toFixed(2) : saySeconds(v));

function Badge({ rating }: { rating: SpeedRating }) {
  return <span className={cn("whitespace-nowrap rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase", RATING[rating].cls)}>{RATING[rating].word}</span>;
}

function Part({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  return (
    <section className="border-t border-[var(--border-2)] pt-4">
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h3 className="text-sm font-semibold text-[var(--text-1)]">{title}</h3>
        {aside && <span className="text-xs text-[var(--text-3)]">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

function headline(lab: SpeedLab): string {
  const lcp = lab.metrics.lcp.value;
  const fcp = lab.metrics.fcp.value;
  if (lcp === null) return fcp === null ? "The browser never reported when the main content appeared." : `The screen stays blank for ${saySeconds(fcp)} on a mid-range phone.`;
  return `The main content appears after ${saySeconds(lcp)}${lab.cutShort ? " or more" : ""} on a mid-range phone.`;
}

function mainContent(lab: SpeedLab): string | null {
  if (!lab.lcp) return null;
  if (lab.lcp.url) return `The main content is the image ${fileName(lab.lcp.url)}.`;
  const text = lab.lcp.element?.text.trim().replace(/[.,;:]+$/, "");
  return text ? `The main content is the text “${text.length > 70 ? `${text.slice(0, 70).trimEnd()}…` : text}”.` : null;
}

function saving(f: SpeedFinding): string | null {
  // Fewer bytes is not the same as an earlier first screen, so the two are worded differently.
  if (f.savedBytes) return `${sayBytes(f.savedBytes)} less to download${f.repeatVisitsOnly ? " on return visits" : ""}`;
  return f.savedMs ? `Up to ${saySeconds(f.savedMs)} sooner` : null;
}

function FindingRow({ f, n }: { f: SpeedFinding; n: number }) {
  const saves = saving(f);
  return (
    <li className="border-t border-[var(--border-2)] py-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="min-w-0 flex-1 basis-56 text-sm font-semibold text-[var(--text-1)] [overflow-wrap:anywhere]"><span className="mr-1.5 font-normal tabular-nums text-[var(--text-3)]">{n}.</span>{f.title}</p>
        {saves && <span className="text-xs font-semibold tabular-nums text-[var(--text-2)]">{saves}</span>}
      </div>
      <p className="mt-1 max-w-[46rem] text-sm leading-6 text-[var(--text-2)]">{f.fix}</p>
      <details className="mt-1.5">
        <summary className="cursor-pointer text-xs font-medium text-[var(--brand-600)]">{f.items.length > 0 ? "Which files, and how we know" : "How we know"}</summary>
        <div className="mt-2 space-y-2 text-xs leading-5 text-[var(--text-3)]">
          <p className="max-w-[46rem] [overflow-wrap:anywhere]">{f.detail}</p>
          {f.items.length > 0 && (
            <ul className="space-y-1">
              {f.items.map((i, k) => (
                <li key={k} className="flex flex-wrap justify-between gap-x-4 rounded-[6px] bg-[var(--surface-2)] px-2.5 py-1.5">
                  <span className="min-w-0 font-mono text-[var(--text-1)] [overflow-wrap:anywhere]" title={i.url}>{i.label}</span>
                  <span className="tabular-nums">{[i.bytes ? sayBytes(i.bytes) : null, i.ms ? saySeconds(i.ms) : null, i.note].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
              {f.itemCount > f.items.length && <li>And {f.itemCount - f.items.length} more.</li>}
            </ul>
          )}
          <p className="max-w-[46rem]">{f.basis}</p>
        </div>
      </details>
    </li>
  );
}

function Filmstrip({ film }: { film: NonNullable<SpeedLab["filmstrip"]> }) {
  return (
    <div className="overflow-x-auto pb-1">
      <ol className="flex min-w-max gap-2">
        {film.frames.map((frame) => (
          <li key={frame.atMs} className="w-[76px] sm:w-[88px]">
            <div className="overflow-hidden rounded-[6px] border border-[var(--border-2)] bg-white" style={{ aspectRatio: `${film.width} / ${film.height}` }}>
              {frame.image !== null && film.images[frame.image] && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`data:image/jpeg;base64,${film.images[frame.image]}`} alt={`The page after ${saySeconds(frame.atMs)}`} className="h-full w-full object-cover object-top" />
              )}
            </div>
            <p className="mt-1 text-center text-[11px] tabular-nums text-[var(--text-3)]">{(frame.atMs / 1000).toFixed(1)}s{frame.image === null ? " blank" : ""}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function WhereTheWaitGoes({ lab }: { lab: SpeedLab }) {
  const p = lab.lcp?.parts;
  const total = p ? p.serverMs + p.loadDelayMs + p.loadMs + p.renderDelayMs : 0;
  if (!p || total <= 0) return null;
  const image = !!lab.lcp?.url;
  const rows = [
    { name: "Waiting for the server and connection", ms: p.serverMs },
    { name: "Before the image was asked for", ms: image ? p.loadDelayMs : 0 },
    { name: "Downloading the image", ms: image ? p.loadMs : 0 },
    { name: image ? "Image here, not drawn yet" : "Page here, text not drawn yet", ms: p.renderDelayMs },
  ].filter((r) => r.ms >= 10);
  const worst = Math.max(...rows.map((r) => r.ms));
  return (
    <Part title="Where the wait goes" aside="Until the main content appears">
      <BarList rows={rows.map((r) => ({ name: r.name, size: r.ms / total, text: saySeconds(r.ms), strong: r.ms === worst }))} />
    </Part>
  );
}

function BarList({ rows }: { rows: { name: string; size: number; text: string; strong?: boolean }[] }) {
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.name} className="text-xs">
          <div className="flex justify-between gap-3">
            <span className={cn("min-w-0 [overflow-wrap:anywhere]", r.strong ? "font-semibold text-[var(--text-1)]" : "text-[var(--text-2)]")}>{r.name}</span>
            <span className="shrink-0 tabular-nums text-[var(--text-2)]">{r.text}</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
            <div className={cn("h-full rounded-full", r.strong ? "bg-[var(--brand-500)]" : "bg-[var(--text-4)]")} style={{ width: `${Math.max(1, Math.round(r.size * 100))}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Waterfall({ rows }: { rows: SpeedLab["waterfall"] }) {
  const end = Math.max(1, ...rows.map((r) => r.endMs));
  const at = (ms: number) => `${(ms / end) * 100}%`;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-xs">
        <thead className="text-[var(--text-3)]"><tr><th className="w-[38%] pb-1.5 font-medium">File</th><th className="pb-1.5 font-medium">0 to {saySeconds(end)}</th><th className="w-[72px] pb-1.5 text-right font-medium">Size</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.url}${i}`} className="border-t border-[var(--border-2)]">
              <td className="py-1.5 pr-3">
                <span className="block max-w-[230px] truncate font-mono text-[var(--text-1)]" title={r.url}>{fileName(r.url)}</span>
                {(r.main || r.blocking) && <span className="text-[11px] text-[var(--text-3)]">{r.main ? "the main content" : "holds up the first paint"}</span>}
              </td>
              <td className="py-1.5">
                <div className="relative h-3" title={`Asked for at ${saySeconds(r.startMs)}, here at ${saySeconds(r.endMs)}`}>
                  <span className={cn("absolute top-0 h-3 min-w-[3px] rounded-[2px]", r.main ? "bg-[var(--brand-500)]" : r.blocking ? "bg-[var(--warning-500)]" : "bg-[var(--text-4)]")} style={{ left: at(r.startMs), width: at(Math.max(0, r.endMs - r.startMs)) }} />
                </div>
              </td>
              <td className="py-1.5 text-right tabular-nums text-[var(--text-2)]">{sayBytes(r.bytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ThirdParties({ rows }: { rows: SpeedLab["thirdParties"] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] text-left text-xs">
        <thead className="text-[var(--text-3)]"><tr><th className="pb-1.5 font-medium">Company</th><th className="pb-1.5 font-medium">What for</th><th className="pb-1.5 text-right font-medium">Download</th><th className="pb-1.5 text-right font-medium">Keeps the phone busy</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-[var(--border-2)] text-[var(--text-2)]">
              <td className="py-1.5 pr-3 font-medium text-[var(--text-1)]" title={r.domains.join(", ")}>{r.name}</td>
              <td className="py-1.5 pr-3">{r.hosting ? "Serves this site's own files" : r.purpose ?? "Not known"}</td>
              <td className="py-1.5 text-right tabular-nums">{sayBytes(r.bytes)}</td>
              <td className="py-1.5 text-right tabular-nums">{r.mainThreadMs === null ? "Couldn't check" : r.mainThreadMs < 10 ? "Barely" : saySeconds(r.mainThreadMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SinceLastTime({ lab, previousScanId }: { lab: SpeedLab; previousScanId: string }) {
  const { data } = usePulseScan(previousScanId);
  const before = data?.scan.speedLab;
  const change = compareSpeed(lab, before);
  if (!change || !before) return null;
  const when = formatDate(before.measuredAt);
  return (
    <p className="mt-1.5 text-sm text-[var(--text-2)]">
      {change.verdict === "same"
        ? `About the same as the last scan (${saySeconds(change.before)} on ${when}).`
        : <><span className={cn("font-semibold", change.verdict === "faster" ? "text-[var(--success-text)]" : "text-[var(--danger-500)]")}>{saySeconds(change.byMs)} {change.verdict}</span> than the last scan ({saySeconds(change.before)} on {when}).</>}
      {change.unequal && " Pulse's server was busier for one of the two, so take the difference with care."}
    </p>
  );
}

function Vitals({ lab }: { lab: SpeedLab }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {METRICS.map(({ key, name, short, aim }) => {
        const m = lab.metrics[key];
        return (
          <div key={key} className="flex flex-col gap-1 rounded-[10px] border border-[var(--border-2)] px-3 py-2.5">
            <dt className="text-xs text-[var(--text-2)]">{name} <span className="text-[var(--text-3)]">({short})</span></dt>
            <dd className="mt-auto">
              <span className="block text-base font-semibold tabular-nums text-[var(--text-1)]">{m.value === null ? "Couldn't check" : say(key, m.value)}</span>
              <span className="mt-1 flex flex-col items-start gap-1">{m.rating && <Badge rating={m.rating} />}<span className="text-[11px] text-[var(--text-3)]">{aim}</span></span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function LabBody({ lab, scan, previousScanId }: { lab: SpeedLab; scan: PulseScanRecord; previousScanId: string | null }) {
  const [all, setAll] = useState(false);
  const [details, setDetails] = useState(false);
  const shown = all ? lab.findings : lab.findings.slice(0, 3);
  const real = scan.checks.filter((c) => /^crux_(lcp|cls|inp|fcp)$/.test(c.checkKey) && (c.status === "PASS" || c.status === "WARN" || c.status === "FAIL"));
  const biggest = Math.max(1, ...lab.weight.byType.map((w) => w.bytes));
  const { conditions: c } = lab;
  return (
    <div className="space-y-5">
      <div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <p className="text-lg font-semibold leading-7 text-[var(--text-1)]">{headline(lab)}</p>
          {lab.metrics.lcp.rating && <Badge rating={lab.metrics.lcp.rating} />}
        </div>
        <p className="mt-1 text-sm text-[var(--text-2)] [overflow-wrap:anywhere]">{[lab.metrics.lcp.value === null ? "Pulse stopped before the main content appeared." : "Aim for under 2.5 seconds.", mainContent(lab)].filter(Boolean).join(" ")}</p>
        {lab.hostBusy && <p className="mt-1.5 text-sm text-[var(--text-2)]">Pulse&apos;s own server was busy during this test, so the page is probably quicker than this. Scan again at a quieter time to be sure.</p>}
        {previousScanId && <SinceLastTime lab={lab} previousScanId={previousScanId} />}
      </div>

      <Vitals lab={lab} />

      {real.length > 0 && (
        <Part title="What real visitors get" aside="From Chrome users over the last 28 days">
          <ul className="space-y-1 text-sm text-[var(--text-2)]">{real.map((r) => <li key={r.checkKey}><span className="font-medium text-[var(--text-1)]">{r.label}:</span> {r.detail}</li>)}</ul>
        </Part>
      )}

      {lab.filmstrip && <Part title="What a visitor sees" aside="One load, start to finish"><Filmstrip film={lab.filmstrip} /></Part>}

      <WhereTheWaitGoes lab={lab} />

      <Part title="What to change" aside={lab.findings.length > 1 ? "What holds the page up most, first" : undefined}>
        {lab.findings.length === 0
          ? <p className="text-sm text-[var(--text-2)]">Pulse found nothing worth changing on this page.</p>
          : <ol>{shown.map((f, i) => <FindingRow key={f.id} f={f} n={i + 1} />)}</ol>}
        {lab.findings.length > 3 && (
          <Button variant="secondary" size="sm" onClick={() => setAll((x) => !x)}>{all ? "Show the top 3" : `Show ${lab.findings.length - 3} more`}</Button>
        )}
      </Part>

      {scan.status === "COMPLETED" && companiesToTry(lab.thirdParties).length > 0 && (
        <Part title="What if this company's script were gone?"><SpeedWithoutCompanies scanId={scan.id} lab={lab} /></Part>
      )}

      <div className="border-t border-[var(--border-2)] pt-4">
        <Button variant="secondary" size="sm" aria-expanded={details} onClick={() => setDetails((x) => !x)}>{details ? "Hide the details" : "Show the details"}</Button>
      </div>

      {details && (
        <>
          <Part title="What the page weighs" aside={`${sayBytes(lab.weight.totalBytes)} in ${lab.weight.requests} files`}>
            <BarList rows={lab.weight.byType.map((w) => ({ name: `${TYPE_NAME[w.type]} (${w.requests})`, size: w.bytes / biggest, text: sayBytes(w.bytes), strong: w.bytes === biggest }))} />
          </Part>
          {lab.thirdParties.length > 0 && <Part title="Other companies on the page"><ThirdParties rows={lab.thirdParties} /></Part>}
          {lab.waterfall.length > 0 && <Part title="The files that took longest" aside="In the order the browser asked for them"><Waterfall rows={lab.waterfall} /></Part>}
          {lab.mainThread && (
            <Part title="What kept the phone busy" aside={`${saySeconds(lab.mainThread.totalMs)} in all`}>
              <BarList rows={lab.mainThread.groups.map((g, i) => ({ name: g.name, size: g.ms / Math.max(1, lab.mainThread!.totalMs), text: saySeconds(g.ms), strong: i === 0 }))} />
            </Part>
          )}
          <Part title="How it was measured">
            <div className="max-w-[46rem] space-y-1.5 text-xs leading-5 text-[var(--text-3)]">
              <p>Pulse opened {lab.url} in Chromium as a {c.device.toLowerCase()} on {c.network.label} ({(c.network.downKbps / 1000).toFixed(1)} Mbit/s, {Math.round(c.network.latencyMs)} ms delay), with the processor slowed {c.cpuSlowdown} times and nothing saved from an earlier visit. It loaded the page {lab.runs} time{lab.runs === 1 ? "" : "s"} and used the middle result.</p>
              {lab.runs > 1 && lab.metrics.lcp.min !== null && <p>The main content appeared between {saySeconds(lab.metrics.lcp.min)} and {saySeconds(lab.metrics.lcp.max!)} across those loads.{lab.steady === false ? " That is a wide spread, so treat the figure as a guide." : ""}</p>}
              <p>It is a test from one server, not your visitors. The same test runs every time, so two scans can be compared.</p>
              {lab.notes.map((n) => <p key={n}>{n}</p>)}
            </div>
          </Part>
        </>
      )}
    </div>
  );
}

const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const band = (v: number, good: number, poor: number) => (v <= good ? "PASS" as const : v <= poor ? "WARN" as const : "FAIL" as const);

function Lighthouse({ insights: b, timings }: { insights: NonNullable<PulseScanRecord["browserInsights"]>; timings: boolean }) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <VitalScore label="Performance" score={b.performanceScore} />
        <VitalScore label="Accessibility" score={b.accessibilityScore} />
        <VitalScore label="SEO" score={b.seoScore} />
        <VitalScore label="Best practice" score={b.bestPracticesScore} />
      </div>
      {timings && (
        <div className="grid gap-1.5 sm:grid-cols-2">
          {b.lcp !== null && <VitalMetric label="Main content appears (LCP)" value={ms(b.lcp)} status={band(b.lcp, 2500, 4000)} />}
          {b.fcp !== null && <VitalMetric label="First thing appears (FCP)" value={ms(b.fcp)} status={band(b.fcp, 1800, 3000)} />}
          {b.tbt !== null && <VitalMetric label="Page ignores taps for (TBT)" value={ms(b.tbt)} status={band(b.tbt, 200, 600)} />}
          {b.cls !== null && <VitalMetric label="Page jumps while loading (CLS)" value={b.cls.toFixed(3)} status={band(b.cls, 0.1, 0.25)} />}
        </div>
      )}
    </div>
  );
}

export function SpeedCard({ scan, num, previousScanId }: { scan: PulseScanRecord; num: string; previousScanId: string | null }) {
  const lab = scan.speedLab ?? null;
  const lighthouse = scan.browserInsights;
  return (
    <div className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // SPEED`}</span>
        <span className="widget-header-right">{lab ? "Phone, slow 4G" : lighthouse ? "Lighthouse, mobile" : ""}</span>
      </div>
      <div className="widget-body">
        {lab && <LabBody lab={lab} scan={scan} previousScanId={previousScanId} />}
        {lighthouse && (lab
          ? <div className="mt-5"><Part title="Google Lighthouse scores" aside="Out of 100"><Lighthouse insights={lighthouse} timings={false} /></Part></div>
          : <Lighthouse insights={lighthouse} timings />)}
        {!lab && !lighthouse && (
          <p className="text-sm text-[var(--text-2)]">
            {scan.inputType !== "URL" ? "Speed is measured on a live web page, and this scan did not look at one."
              : scan.status === "RUNNING" ? "Pulse measures speed last, once everything else has finished."
              : "This scan has no speed measurement. Scan again to get one."}
          </p>
        )}
      </div>
    </div>
  );
}

/** The shared report's version: it is printed, so nothing on it opens or closes. */
export function SpeedReportCard({ lab, num }: { lab: SpeedLab; num: string }) {
  return (
    <div className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{`${num} // SPEED`}</span>
        <span className="widget-header-right">Phone, slow 4G</span>
      </div>
      <div className="widget-body space-y-4">
        <div>
          <p className="text-base font-semibold text-[var(--text-1)]">{headline(lab)}</p>
          <p className="mt-1 text-sm text-[var(--text-2)]">Aim for under 2.5 seconds. Pulse measured this itself on an emulated phone, so it is a guide and not what every visitor gets.</p>
        </div>
        <Vitals lab={lab} />
        {lab.findings.length > 0 && (
          <Part title="What to change" aside="What holds the page up most, first">
            <ol className="space-y-2 text-sm text-[var(--text-2)]">
              {lab.findings.slice(0, 5).map((f, i) => <li key={f.id}><span className="font-semibold text-[var(--text-1)]">{i + 1}. {f.title}.</span> {f.fix}</li>)}
            </ol>
          </Part>
        )}
      </div>
    </div>
  );
}
