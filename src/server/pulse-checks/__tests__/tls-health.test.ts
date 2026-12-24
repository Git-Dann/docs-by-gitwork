// @vitest-environment node
//
// Against servers of our own on the loopback address, with certificates made for the test: a real
// handshake is the only thing that shows whether this Node can offer a retired version at all.

import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls, { type SecureVersion, type Server } from "node:tls";
import { fetch as undiciFetch } from "undici";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pinnedAgent, trustIntermediate } from "@/server/pulse-lite/url-guard";
import { askOldVersion, chainCheck, isBrokenLink, missingCertificates, offerableVersions, oldVersionsCheck, readChain, runTlsHealth } from "../tls-health";

const HOST = "shop.example.test";
const openssl = (() => { try { execFileSync("openssl", ["version"]); return true; } catch { return false; } })();
const suite = openssl ? describe : describe.skip;

suite("the server's encryption", () => {
  let dir = "", root = "", int = "", leaf = "", key = "", other = "";
  const open: Server[] = [];
  const serve = async (cert: string, min: SecureVersion = "TLSv1.2", max: SecureVersion = "TLSv1.3") => {
    const server = tls.createServer({ cert, key, minVersion: min, maxVersion: max, ...(min < "TLSv1.2" ? { ciphers: "DEFAULT:@SECLEVEL=0" } : {}) }, (s) => {
      s.on("error", () => undefined);
      s.once("data", () => s.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"));
    });
    server.on("tlsClientError", () => undefined);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    open.push(server);
    return { address: "127.0.0.1", port: (server.address() as AddressInfo).port };
  };
  const by = (rows: Awaited<ReturnType<typeof runTlsHealth>>, k: string) => rows.find((r) => r.checkKey === k)!;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pulse-tls-"));
    const at = (f: string) => join(dir, f);
    const run = (...args: string[]) => execFileSync("openssl", args, { stdio: "ignore", cwd: dir });
    const newKey = ["-newkey", "rsa:2048", "-nodes"];
    for (const r of ["root", "other"]) run("req", "-x509", ...newKey, "-keyout", `${r}.key`, "-out", `${r}.pem`, "-days", "30", "-subj", `/CN=Pulse Test ${r}`, "-addext", "basicConstraints=critical,CA:TRUE");
    writeFileSync(at("int.ext"), "basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n");
    run("req", ...newKey, "-keyout", "int.key", "-out", "int.csr", "-subj", "/CN=Pulse Test Intermediate");
    run("x509", "-req", "-in", "int.csr", "-CA", "root.pem", "-CAkey", "root.key", "-CAcreateserial", "-out", "int.pem", "-days", "30", "-extfile", "int.ext");
    writeFileSync(at("leaf.ext"), `subjectAltName=DNS:${HOST}\nauthorityInfoAccess=caIssuers;URI:http://aia.example.test/int.der\n`);
    run("req", ...newKey, "-keyout", "leaf.key", "-out", "leaf.csr", "-subj", `/CN=${HOST}`);
    run("x509", "-req", "-in", "leaf.csr", "-CA", "int.pem", "-CAkey", "int.key", "-CAcreateserial", "-out", "leaf.pem", "-days", "30", "-extfile", "leaf.ext");
    [root, other, int, leaf, key] = ["root.pem", "other.pem", "int.pem", "leaf.pem", "leaf.key"].map((f) => readFileSync(at(f), "utf8"));
  }, 60_000);
  afterAll(() => { for (const s of open) s.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  const aia = async (url: string) => (url === "http://aia.example.test/int.der" ? Buffer.from(new X509Certificate(int).raw) : null);

  it("this machine can offer TLS 1.0 and 1.1, so a refusal is the server's", async () => {
    expect([...await offerableVersions()].sort()).toEqual(["TLSv1", "TLSv1.1"]);
  });
  it("tells a server that accepts them from one that does not", async () => {
    const old = await serve(leaf, "TLSv1"), current = await serve(leaf);
    expect(await askOldVersion({ ...old, hostname: HOST }, "TLSv1")).toBe("accepted");
    expect(await askOldVersion({ ...old, hostname: HOST }, "TLSv1.1")).toBe("accepted");
    expect(await askOldVersion({ ...current, hostname: HOST }, "TLSv1")).toBe("refused");
    expect(await askOldVersion({ ...current, hostname: HOST }, "TLSv1.1")).toBe("refused");
    expect(by(await runTlsHealth(HOST, old, aia, [root]), "tls_old_versions_refused").status).toBe("WARN");
    expect(by(await runTlsHealth(HOST, current, aia, [root]), "tls_old_versions_refused").status).toBe("PASS");
  });
  it("says nothing about a server it could not reach", async () => {
    const gone = await serve(leaf);
    open.pop()!.close();
    const rows = await runTlsHealth(HOST, gone, aia, [root]);
    expect(rows.map((r) => r.status)).toEqual(["INCONCLUSIVE", "INCONCLUSIVE"]);
    expect(oldVersionsCheck(HOST, { TLSv1: "not offered", "TLSv1.1": "not offered" }).status).toBe("INCONCLUSIVE");
    expect(oldVersionsCheck(HOST, { TLSv1: "refused", "TLSv1.1": "unknown" }).status).toBe("INCONCLUSIVE");
  });

  it("proves a missing certificate by finding it, and names it", async () => {
    const row = by(await runTlsHealth(HOST, await serve(leaf), aia, [root]), "tls_certificate_chain");
    expect(row.status).toBe("FAIL");
    expect(row.detail).toContain("Pulse Test Intermediate");
  });
  it("does not call it incomplete when the issuer cannot be found or does not lead to a trusted authority", async () => {
    const at = await serve(leaf);
    expect(by(await runTlsHealth(HOST, at, async () => null, [root]), "tls_certificate_chain").status).toBe("INCONCLUSIVE");
    expect(by(await runTlsHealth(HOST, at, aia, [other]), "tls_certificate_chain").status).toBe("INCONCLUSIVE");
    // A certificate that did not sign this one is no use, whatever address it came from.
    expect(await missingCertificates(new X509Certificate(leaf), { fetch: async () => Buffer.from(new X509Certificate(other).raw), trusted: [other] })).toBeNull();
  });
  it("passes a server Node trusts, and leaves other certificate faults to their own check", async () => {
    const chain = await readChain({ ...await serve(leaf + int), hostname: HOST });
    if ("failed" in chain) throw new Error(chain.failed);
    expect(chain.sent).toBe(2);
    expect(chainCheck(HOST, { ...chain, authorized: true, error: null }, null).status).toBe("PASS");
    expect(chainCheck(HOST, { ...chain, error: "CERT_HAS_EXPIRED" }, null).status).toBe("NOT_APPLICABLE");
  });

  it("reads the page of such a site with verification still on", async () => {
    const at = await serve(leaf);
    const read = async (extra: string[] | null) => {
      const agent = pinnedAgent([{ address: at.address, family: 4 }], extra);
      try { return await (await undiciFetch(`https://${HOST}:${at.port}/`, { dispatcher: agent })).text(); }
      catch (e) { return ((e as Error).cause as { code?: string })?.code ?? String(e); } finally { void agent.destroy(); }
    };
    expect(isBrokenLink(await read(null))).toBe(true);
    // The intermediate alone is not an authority: Node still wants a root it trusts behind it.
    expect(isBrokenLink(await read([int]))).toBe(true);
    expect(await read([int, root])).toBe("ok");
    expect(() => trustIntermediate(HOST, [int])).not.toThrow();
  });
});
