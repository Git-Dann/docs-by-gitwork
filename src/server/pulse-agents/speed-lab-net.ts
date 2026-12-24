/** Records every request a page makes, from the browser's own network events. */
import type { CDPSession, Page } from "puppeteer-core";
import type { SpeedWeightType } from "@/types/pulse-speed";
import type { NetHop, NetRequest } from "@/server/pulse-speed/raw";

interface Rec {
  client: CDPSession;
  requestId: string;
  url: string;
  cdpType: string;
  start: number;
  hopStart: number;
  wall: number;
  response: number | null;
  end: number | null;
  status: number;
  mime: string;
  protocol: string;
  headers: Record<string, string>;
  encoded: number;
  decoded: number;
  redirects: NetHop[];
  frameId: string;
  priority: string;
  failed: boolean;
  cached: boolean;
  serverMs: number | null;
  loaderId: string;
}

/** The parts of the DevTools network events used here. */
interface NetResponse {
  url: string;
  status: number;
  mimeType: string;
  protocol?: string;
  headers: Record<string, string>;
  encodedDataLength?: number;
  fromDiskCache?: boolean;
  fromServiceWorker?: boolean;
  timing?: { sendEnd: number; receiveHeadersStart?: number; receiveHeadersEnd: number };
}

const KEPT_HEADERS = ["content-encoding", "cache-control", "expires", "date"];

export function weightType(cdpType: string, mime: string, url: string): SpeedWeightType {
  const m = mime.toLowerCase();
  if (cdpType === "Image" || m.startsWith("image/")) return "image";
  if (cdpType === "Font" || /font|woff/.test(m) || /\.(?:woff2?|ttf|otf|eot)(?:[?#]|$)/i.test(url)) return "font";
  if (cdpType === "Stylesheet" || m === "text/css") return "style";
  if (cdpType === "Media" || /^(?:video|audio)\//.test(m)) return "media";
  if (cdpType === "Script" || /javascript|ecmascript/.test(m)) return "script";
  if (cdpType === "Document") return "html";
  return "other";
}

export class NetRecorder {
  private readonly recs: Rec[] = [];
  private readonly live = new Map<string, Rec>();
  private sessions = 0;

  private constructor(private readonly mainFrameId: string) {}

  static async start(page: Page): Promise<{ recorder: NetRecorder; client: CDPSession }> {
    const client = await page.createCDPSession();
    const { frameTree } = (await client.send("Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
    const recorder = new NetRecorder(frameTree.frame.id);
    await recorder.watch(client);
    // Frames from other sites run in processes of their own, with their own network events.
    client.on("sessionattached", (child: CDPSession) => { void recorder.watch(child).catch(() => undefined); });
    await client.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: "iframe" }] }).catch(() => undefined);
    return { recorder, client };
  }

  private async watch(client: CDPSession): Promise<void> {
    const n = (this.sessions += 1);
    const key = (id: string) => `${n}:${id}`;
    client.on("Network.requestWillBeSent", (e) => {
      const old = this.live.get(key(e.requestId));
      if (old && e.redirectResponse) {
        old.redirects.push({ url: old.url, status: e.redirectResponse.status, ms: (e.timestamp - old.hopStart) * 1000 });
        old.url = e.request.url;
        old.hopStart = e.timestamp;
        return;
      }
      if (!/^https?:/i.test(e.request.url)) return;
      const rec: Rec = {
        client, requestId: e.requestId, url: e.request.url, cdpType: e.type ?? "Other", start: e.timestamp, hopStart: e.timestamp, wall: e.wallTime, response: null, end: null, status: 0,
        mime: "", protocol: "", headers: {}, encoded: 0, decoded: 0, redirects: [], frameId: e.frameId ?? "", priority: e.request.initialPriority, failed: false, cached: false, serverMs: null, loaderId: e.loaderId,
      };
      this.recs.push(rec);
      this.live.set(key(e.requestId), rec);
    });
    client.on("Network.responseReceived", (e) => {
      const rec = this.live.get(key(e.requestId));
      if (!rec) return;
      const r = e.response as unknown as NetResponse;
      rec.response = e.timestamp;
      if (r.timing) rec.serverMs = Math.max(0, (r.timing.receiveHeadersStart ?? r.timing.receiveHeadersEnd) - r.timing.sendEnd);
      rec.status = r.status;
      rec.mime = r.mimeType;
      rec.protocol = r.protocol ?? "";
      rec.cached = Boolean(r.fromDiskCache || r.fromServiceWorker);
      rec.cdpType = e.type ?? rec.cdpType;
      for (const [name, value] of Object.entries(r.headers)) {
        if (KEPT_HEADERS.includes(name.toLowerCase())) rec.headers[name.toLowerCase()] = String(value).slice(0, 300);
      }
      rec.encoded = r.encodedDataLength ?? 0;
    });
    client.on("Network.dataReceived", (e) => {
      const rec = this.live.get(key(e.requestId));
      if (!rec) return;
      rec.decoded += e.dataLength;
      rec.encoded += e.encodedDataLength;
    });
    client.on("Network.loadingFinished", (e) => {
      const rec = this.live.get(key(e.requestId));
      if (!rec) return;
      rec.end = e.timestamp;
      rec.encoded = Math.max(rec.encoded, e.encodedDataLength);
    });
    client.on("Network.loadingFailed", (e) => {
      const rec = this.live.get(key(e.requestId));
      if (!rec) return;
      // A cancelled video still cost the bytes that arrived.
      rec.failed = rec.encoded === 0;
      rec.end = rec.failed ? null : e.timestamp;
      if (rec.failed) rec.response = null;
      this.live.delete(key(e.requestId));
    });
    client.on("Network.requestServedFromCache", (e) => {
      const rec = this.live.get(key(e.requestId));
      if (rec) rec.cached = true;
    });
    // Room to read the files back afterwards.
    await client.send("Network.enable", { maxTotalBufferSize: 60_000_000, maxResourceBufferSize: 10_000_000 });
  }

  /** Requests still on their way, ignoring long polls and streams that never end. */
  busy(nowWallMs: number): number {
    return this.recs.filter((r) => r.end === null && !r.failed && this.live.size > 0 && nowWallMs - r.wall * 1000 < 8_000 && !["Ping", "WebSocket", "EventSource", "Media"].includes(r.cdpType)).length;
  }

  private mainDoc(): Rec | undefined {
    return [...this.recs].reverse().find((r) => r.cdpType === "Document" && r.frameId === this.mainFrameId);
  }

  document(): { status: number; url: string; mime: string; serverMs: number | null } | null {
    const d = this.mainDoc();
    return d && d.response !== null ? { status: d.status, url: d.url, mime: d.mime, serverMs: d.serverMs } : null;
  }

  requests(timeOrigin: number, blockingUrls: string[]): NetRequest[] {
    const doc = this.mainDoc();
    if (!doc) return [];
    const zero = doc.start - (doc.wall * 1000 - timeOrigin) / 1000;
    const blocking = new Set(blockingUrls);
    const ms = (t: number) => Math.max(0, (t - zero) * 1000);
    return this.recs
      // A page that sent the browser on to another page: only the one it settled on.
      .filter((r) => r.start >= doc.start - 0.005)
      .map((r) => ({
        url: r.url, type: weightType(r.cdpType, r.mime, r.url), startMs: ms(r.start), responseMs: r.response === null ? null : ms(r.response), endMs: r.end === null ? null : ms(r.end),
        status: r.status, mime: r.mime.toLowerCase(), protocol: r.protocol, headers: r.headers, bytes: r.encoded, decodedBytes: r.decoded, redirects: r.redirects,
        mainDocument: r === doc, blocking: r !== doc && (blocking.has(r.url) || r.redirects.some((h) => blocking.has(h.url))), priority: r.priority, skipped: r.failed || r.cached || r.response === null,
      }));
  }

  /** The body of a file, while the browser still has it. */
  async body(url: string): Promise<Buffer | null> {
    const rec = this.recs.find((r) => r.url === url && r.end !== null && !r.failed);
    if (!rec) return null;
    try {
      const { body, base64Encoded } = (await rec.client.send("Network.getResponseBody", { requestId: rec.requestId })) as { body: string; base64Encoded: boolean };
      return Buffer.from(body, base64Encoded ? "base64" : "utf8");
    } catch {
      return null;
    }
  }
}
