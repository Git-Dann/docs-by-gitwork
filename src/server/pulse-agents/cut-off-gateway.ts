/**
 * The only road out of one browser, with an off switch.
 *
 * Pulse types made-up details into real forms to see who is sent them. Nothing it types may
 * leave: not a submission, not a saved draft, not a beacon sent as the page closes. Watching the
 * page's requests is not enough for that promise, because workers, web sockets and page-close
 * beacons can go round it. So the browser is started with this proxy as its only route to the
 * internet, and before the first key is pressed `cut()` closes every connection it holds and
 * refuses every new one. It cannot be switched back on.
 *
 * Every address is approved by the same guard as the rest of Pulse, and the connection is made
 * to the address that was approved.
 */
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { assertPublicHost } from "@/server/pulse-lite/url-guard";

export type ApproveHost = (hostname: string) => Promise<{ hostname: string; addresses: string[] }>;

export interface CutOffGateway {
  /** Switches that make the browser use it and nothing else. */
  browserArgs: string[];
  cut(): void;
  readonly isCut: boolean;
  /** Connections asked for after the cut, all refused. */
  readonly refused: number;
  close(): Promise<void>;
}

const CONNECT_TIMEOUT_MS = 10_000;

/** A development machine may itself only reach the internet through a proxy. Production has none. */
function outerProxy(): URL | null {
  const raw = process.env.HTTPS_PROXY || process.env.https_proxy;
  try {
    return raw ? new URL(raw) : null;
  } catch {
    return null;
  }
}

function splitHost(target: string): { host: string; port: number } | null {
  const m = /^\[?([^\]]{1,253})\]?:(\d{1,5})$/.exec(target);
  const port = Number(m?.[2]);
  return m && port > 0 && port < 65_536 ? { host: m[1].toLowerCase(), port } : null;
}

export async function openCutOffGateway(approve: ApproveHost = assertPublicHost): Promise<CutOffGateway> {
  const open = new Set<Duplex>();
  const outer = outerProxy();
  let isCut = false;
  let refused = 0;
  const keep = <T extends Duplex>(s: T): T => {
    open.add(s);
    s.on("close", () => open.delete(s));
    s.on("error", () => s.destroy());
    if (isCut) s.destroy();
    return s;
  };

  /** A raw connection to an approved address. */
  const reach = async (host: string, port: number): Promise<Socket> => {
    const { addresses } = await approve(host);
    if (isCut) throw new Error("cut off");
    if (outer && !/^127\./.test(addresses[0])) {
      return new Promise((resolve, reject) => {
        const req = httpRequest({ host: outer.hostname, port: outer.port || 80, method: "CONNECT", path: `${host}:${port}`, headers: { host: `${host}:${port}` }, timeout: CONNECT_TIMEOUT_MS });
        req.on("connect", (res, socket) => (res.statusCode === 200 ? resolve(keep(socket)) : (socket.destroy(), reject(new Error(`proxy said ${res.statusCode}`)))));
        req.on("timeout", () => req.destroy(new Error("timed out")));
        req.on("error", reject);
        req.end();
      });
    }
    return new Promise((resolve, reject) => {
      const socket = keep(connect({ host: addresses[0], port, timeout: CONNECT_TIMEOUT_MS }));
      socket.once("connect", () => { socket.setTimeout(0); resolve(socket); });
      socket.once("timeout", () => socket.destroy(new Error("timed out")));
      socket.once("error", reject);
      socket.once("close", () => reject(new Error("closed")));
    });
  };

  const server = createServer((req, res) => {
    // Plain http: the browser sends the whole address.
    if (isCut) { refused += 1; req.socket.destroy(); return; }
    let url: URL;
    try { url = new URL(req.url ?? ""); } catch { res.writeHead(400).end(); return; }
    if (url.protocol !== "http:") { res.writeHead(400).end(); return; }
    reach(url.hostname, Number(url.port || 80)).then((socket) => {
      const headers = { ...req.headers };
      delete headers["proxy-connection"];
      const out = httpRequest({ createConnection: () => socket, method: req.method, path: `${url.pathname}${url.search}`, headers }, (answer: IncomingMessage) => {
        res.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
        answer.pipe(res);
      });
      out.on("error", () => { res.destroy(); });
      req.pipe(out);
    }).catch(() => { if (!res.headersSent) res.writeHead(502); res.end(); });
  });
  server.on("connection", keep);
  server.on("connect", (req, client: Duplex, head: Buffer) => {
    if (isCut) { refused += 1; client.destroy(); return; }
    const target = splitHost(req.url ?? "");
    if (!target) { client.destroy(); return; }
    reach(target.host, target.port).then((socket) => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) socket.write(head);
      socket.pipe(client);
      client.pipe(socket);
      const both = () => { socket.destroy(); client.destroy(); };
      socket.on("close", both);
      client.on("close", both);
    }).catch(() => client.destroy());
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address() as AddressInfo;

  const cut = () => {
    isCut = true;
    for (const s of open) s.destroy();
    open.clear();
  };
  return {
    browserArgs: [
      `--proxy-server=http://127.0.0.1:${port}`,
      "--proxy-bypass-list=<-loopback>",
      // Names are looked up by the gateway, so a lookup cannot carry anything out either.
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
      "--disable-quic",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--webrtc-ip-handling-policy=disable_non_proxied_udp",
      // A pop-up would be a page nobody is watching.
      "--block-new-web-contents",
    ],
    cut,
    get isCut() { return isCut; },
    get refused() { return refused; },
    async close() {
      cut();
      await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
    },
  };
}
