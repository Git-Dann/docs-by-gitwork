/**
 * The speed lab's answers to Pulse's existing speed questions. Pure.
 *
 * No new check keys: each one below already asked the question and answered it from the HTML,
 * or from Google's PageSpeed when it was available. With a lab reading there is a measured
 * answer, naming the files. A check the lab cannot speak to keeps the answer it had.
 *
 * For the four timings, PageSpeed's reading is kept when there is one, and what real visitors
 * got (Chrome's own user data) decides the verdict over any lab, ours or Google's.
 */
import type { PulseScanCheckInput } from "@/types/pulse";
import type { SpeedFinding, SpeedFindingId, SpeedLab, SpeedMetricKey } from "@/types/pulse-speed";
import { CATEGORIES } from "@/server/pulse-checks/categories";
import { PAGE_WEIGHT_BUDGET } from "@/server/pulse-checks/page-weight";
import { companyFor } from "./third-parties";
import { fileName, nameList, sayBytes, saySeconds, SPEED_LAB_EVIDENCE } from "./words";

type Answer = Pick<PulseScanCheckInput, "status" | "detail">;
type Status = PulseScanCheckInput["status"];

const TIMINGS: { key: string; crux: string; metric: SpeedMetricKey; label: string; what: string; aim: string }[] = [
  { key: "psi_lcp", crux: "crux_lcp", metric: "lcp", label: "Largest Contentful Paint (LCP)", what: "The main content appeared after", aim: "Aim for under 2.5 seconds; over 4 is poor." },
  { key: "psi_cls", crux: "crux_cls", metric: "cls", label: "Cumulative Layout Shift (CLS)", what: "The page's layout shift score was", aim: "Aim for under 0.1; over 0.25 is poor." },
  { key: "psi_fcp", crux: "crux_fcp", metric: "fcp", label: "First Contentful Paint (FCP)", what: "The first thing appeared after", aim: "Aim for under 1.8 seconds; over 3 is poor." },
  // Google measures no "blocking time" for real visitors. Its nearest is INP, which is a
  // different question, so it does not decide this one.
  { key: "psi_tbt", crux: "", metric: "tbt", label: "Total Blocking Time (TBT)", what: "Scripts stopped the page responding for", aim: "Aim for under 200 ms; over 600 is poor." },
];

/** Every check the lab can decide. "Check again" runs the lab only for these. */
export const SPEED_LAB_KEYS: ReadonlySet<string> = new Set([
  ...TIMINGS.map((t) => t.key),
  "render_blocking_scripts",
  "third_party_script_blocking",
  "critical_css_inlined",
  "lcp_fetchpriority_hint",
  "native_lazy_loading",
  "next_gen_image_formats",
  "responsive_images",
  "image_width_height",
  "image_dimension_attributes",
  "total_page_weight",
  "no_unused_javascript",
  "compression",
  "caching_headers",
  "font_display_swap",
  "third_party_script_count",
]);

const BADNESS: Partial<Record<Status, number>> = { WARN: 1, FAIL: 2 };
const FROM_RATING = { good: "PASS", "needs-work": "WARN", poor: "FAIL" } as const;

const sayMetric = (metric: SpeedMetricKey, value: number) => (metric === "cls" ? value.toFixed(2) : saySeconds(value));

function spread(lab: SpeedLab, metric: SpeedMetricKey): string {
  const m = lab.metrics[metric];
  if (lab.runs < 2 || m.min === null || m.max === null || sayMetric(metric, m.min) === sayMetric(metric, m.max)) return "";
  return ` It ranged from ${sayMetric(metric, m.min)} to ${sayMetric(metric, m.max)} over ${lab.runs} loads.`;
}

function files(f: SpeedFinding): string {
  return f.items.length === 0 ? "" : ` ${f.items.slice(0, 3).map((i) => `${i.label}${i.bytes ? ` (${sayBytes(i.bytes)})` : ""}`).join(", ")}${f.itemCount > 3 ? ` and ${f.itemCount - 3} more` : ""}.`;
}

/** What the lab says about one check, or null when it has nothing to say. */
function answerFor(key: string, lab: SpeedLab, was: PulseScanCheckInput): Answer | null {
  const find = (id: SpeedFindingId) => lab.findings.find((f) => f.id === id);
  const { facts } = lab;
  const thirdPartyScripts = facts.blockingScripts.filter((u) => { const c = companyFor(u, lab.url); return c !== null && !c.hosting; });
  switch (key) {
    case "render_blocking_scripts":
      return facts.blockingScripts.length > 0
        ? { status: "WARN", detail: `The browser could not draw anything until ${nameList(facts.blockingScripts.map(fileName))} had loaded.${find("render-blocking") ? ` The first thing appeared after ${saySeconds(lab.metrics.fcp.value ?? 0)}.` : ""}` }
        : { status: "PASS", detail: "No script held up the first paint when Pulse loaded the page." };
    case "third_party_script_blocking":
      return thirdPartyScripts.length > 0
        ? { status: "WARN", detail: `The page waits for another company's server before it draws anything: ${nameList(thirdPartyScripts.map((u) => `${fileName(u)} (${companyFor(u, lab.url)!.name})`))}.` }
        : { status: "PASS", detail: "No other company's script held up the first paint when Pulse loaded the page." };
    case "critical_css_inlined": {
      const f = find("render-blocking");
      // Separate stylesheets are normal. They are only worth raising when they are what the page waited for.
      if (was.status === "PASS" || !f || (f.savedMs ?? 0) < 500 || facts.blockingStyles.length === 0 || lab.metrics.fcp.rating === "good") return null;
      return { status: "WARN", detail: `The first paint took ${saySeconds(lab.metrics.fcp.value ?? 0)}, and up to ${saySeconds(f.savedMs!)} of it was spent waiting for ${nameList(facts.blockingStyles.map(fileName))}.` };
    }
    case "lcp_fetchpriority_hint": {
      if (!lab.lcp) return null;
      if (!lab.lcp.url) return { status: "NOT_APPLICABLE", detail: "The main content on the first screen is text, so there is no image to load sooner." };
      const f = find("lcp-image-late");
      return f
        ? { status: "WARN", detail: `${f.detail} Asking for it first could show it up to ${saySeconds(f.savedMs!)} sooner.` }
        : { status: "PASS", detail: `The main image, ${fileName(lab.lcp.url)}, was fetched early${lab.lcp.priorityHigh ? " and is marked as high priority" : ""}.` };
    }
    case "native_lazy_loading": {
      const f = find("images-offscreen");
      if (f) return { status: "WARN", detail: `${f.detail}${files(f)}` };
      return facts.images > 0 ? { status: "PASS", detail: "No heavy image far down the page was downloaded before anyone scrolled to it." } : null;
    }
    case "next_gen_image_formats": {
      const f = find("images-format");
      if (f) return { status: "WARN", detail: `${f.detail}${files(f)} Pulse converted them to check.` };
      return facts.images > 0 ? { status: "PASS", detail: "Converting the page's images to WebP would save next to nothing. Pulse tried it." } : null;
    }
    case "responsive_images": {
      const f = find("images-oversized");
      if (f) return { status: "WARN", detail: `${f.title}, wasting ${sayBytes(f.savedBytes ?? 0)}. ${f.detail}` };
      return facts.images > 0 ? { status: "PASS", detail: "On a phone, no image was much bigger than the space it is shown in." } : null;
    }
    case "image_width_height":
    case "image_dimension_attributes": {
      const moved = lab.shifts.find((x) => x.cause?.includes("no width and height"));
      if (moved) return { status: "WARN", detail: `The page moved while it loaded. ${moved.cause}` };
      // Missing attributes matter only if something moves, and nothing did.
      return was.status === "WARN" && (lab.metrics.cls.max ?? 1) <= 0.02
        ? { status: "PASS", detail: "Some images have no width and height set, but the page kept their space: nothing moved while it loaded." }
        : null;
    }
    case "total_page_weight": {
      const { totalBytes, requests, byType } = lab.weight;
      const top = byType.slice(0, 3).map((w) => `${WEIGHT_NAMES[w.type]} ${sayBytes(w.bytes)}`).join(", ");
      return { status: totalBytes >= PAGE_WEIGHT_BUDGET ? "WARN" : "PASS", detail: `On a phone, before scrolling, the page downloads ${sayBytes(totalBytes)} in ${requests} files: ${top}. The budget is 3 MB.` };
    }
    case "no_unused_javascript": {
      const f = find("unused-js");
      const twice = find("duplicate-libraries");
      const also = twice ? ` ${twice.title}.` : "";
      if (f && (f.savedBytes ?? 0) >= 150 * 1024) return { status: "WARN", detail: `${f.detail}${files(f)}${also}` };
      if (twice) return { status: "WARN", detail: `${twice.title}: ${twice.items.map((i) => i.note).filter(Boolean).slice(0, 2).join("; ")}.` };
      return facts.unusedJsBytes === null ? null : { status: "PASS", detail: `The page loads ${sayBytes(facts.jsBytes)} of JavaScript, and ${sayBytes(facts.unusedJsBytes)} of it was not used while loading.` };
    }
    case "compression": {
      const f = find("uncompressed");
      if (f) return { status: "WARN", detail: `${f.detail}${files(f)}` };
      return facts.textFiles > 0 ? { status: "PASS", detail: `All ${facts.textFiles} text files worth compressing arrived compressed, or were too small to matter.` } : null;
    }
    case "caching_headers": {
      const f = find("short-cache");
      if (f) return { status: "WARN", detail: `${f.title}, ${sayBytes(f.savedBytes ?? 0)} in all: ${f.items.slice(0, 3).map((i) => `${i.label} (${i.note})`).join(", ")}${f.itemCount > 3 ? ` and ${f.itemCount - 3} more` : ""}.` };
      return facts.staticFiles > 0 ? { status: "PASS", detail: "The site's own images, scripts, styles and fonts are kept by the browser for a week or more, so return visits are quick." } : null;
    }
    case "font_display_swap": {
      const f = find("fonts-block-text");
      if (f) return { status: "WARN", detail: f.detail };
      return facts.fontsLoaded > 0
        ? { status: "PASS", detail: "No text was held back waiting for its font when Pulse loaded the page." }
        : { status: "PASS", detail: "The page loads no web fonts, so no text waits for one." };
    }
    case "third_party_script_count": {
      const added = lab.thirdParties.filter((p) => !p.hosting);
      const bytes = added.reduce((a, p) => a + p.bytes, 0);
      const ms = added.reduce((a, p) => a + (p.mainThreadMs ?? 0), 0);
      const status: Status = added.length > 12 || bytes >= 500 * 1024 || ms >= 500 ? "WARN" : "PASS";
      if (added.length === 0) return { status, detail: "The page loads nothing from other companies." };
      return { status, detail: `${added.length} other ${added.length === 1 ? "company adds" : "companies add"} ${sayBytes(bytes)}${ms >= 50 ? ` and keep a mid-range phone busy for ${saySeconds(ms)}` : ""}. The heaviest: ${added.slice(0, 3).map((p) => `${p.name} (${sayBytes(p.bytes)}${p.mainThreadMs ? `, ${saySeconds(p.mainThreadMs)}` : ""})`).join(", ")}.` };
    }
    default:
      return null;
  }
}

export const WEIGHT_NAMES: Record<SpeedLab["weight"]["byType"][number]["type"], string> = {
  image: "images", script: "scripts", style: "styles", font: "fonts", html: "the page itself", media: "video and sound", other: "other files",
};

function evidenceOf(lab: SpeedLab): string {
  const { device, network, cpuSlowdown } = lab.conditions;
  return `${SPEED_LAB_EVIDENCE}${device}, ${network.label} (${(network.downKbps / 1000).toFixed(1)} Mbit/s, ${Math.round(network.latencyMs)} ms delay), processor slowed ${cpuSlowdown}x, empty cache, ${lab.runs} timed load${lab.runs === 1 ? "" : "s"}`;
}

/**
 * The held checks with the lab's answers, plus any timing PageSpeed did not give.
 * `field` is the checks from Chrome's real-user data, if the scan has them.
 */
export function applySpeedLab(held: PulseScanCheckInput[], lab: SpeedLab, field: PulseScanCheckInput[] = []): PulseScanCheckInput[] {
  const real = new Map(field.map((c) => [c.checkKey, c]));
  const evidence = evidenceOf(lab);
  const trust = lab.hostBusy
    ? { confidence: "MEDIUM" as const, confidenceReason: "Measured in the browser, but Pulse's own server was busy at the time, so the times are probably too slow." }
    : lab.steady === false || lab.runs === 1
    ? { confidence: "MEDIUM" as const, confidenceReason: lab.runs === 1 ? "Measured in the browser, but there was time for only one load." : "Measured in the browser, but the loads differed by more than a fifth." }
    : { confidence: "HIGH" as const, confidenceReason: "Measured by loading the page in a browser." };

  const out = held.filter((c) => !TIMINGS.some((t) => t.key === c.checkKey)).map((c) => {
    if (!SPEED_LAB_KEYS.has(c.checkKey)) return c;
    const answer = answerFor(c.checkKey, lab, c);
    if (!answer) return c;
    // Twenty companies on one page stays a finding, however light each one is.
    const status = c.checkKey === "third_party_script_count" && (BADNESS[c.status] ?? 0) > (BADNESS[answer.status] ?? 0) ? c.status : answer.status;
    return { ...c, ...answer, status, evidence, evidenceStrength: "VERIFIED" as const, ...trust };
  });

  for (const t of TIMINGS) {
    const google = held.find((c) => c.checkKey === t.key);
    const m = lab.metrics[t.metric];
    if (m.value === null || m.rating === null) { if (google) out.push(google); continue; }
    const visitors = real.get(t.crux);
    const ours = `${t.what} ${sayMetric(t.metric, m.value)}${lab.cutShort && t.metric !== "cls" ? " or more" : ""} in Pulse's own test (${lab.conditions.device}, ${lab.conditions.network.label}).${spread(lab, t.metric)}`;
    const status = visitors?.status ?? google?.status ?? FROM_RATING[m.rating];
    const lead = google ? `Google PageSpeed: ${google.detail} ` : "";
    const why = visitors ? " Real visitors' times decide the verdict; see the real-user check." : "";
    out.push({
      ...(google ?? { category: CATEGORIES.PERFORMANCE, checkKey: t.key, label: t.label }),
      status, detail: `${lead}${ours}${google ? "" : ` ${t.aim}`}${why}`, evidence, evidenceStrength: "VERIFIED", ...trust,
    });
  }
  return out;
}
