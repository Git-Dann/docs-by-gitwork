import { describe, expect, it } from "vitest";
import { countSpf, spfLookupVerdict, txtValue, type DnsAsk } from "../spf-lookups";
import { lookupTerms, spfProblems } from "@/lib/pulse-fix-kit/dns";

/** A made-up DNS. A name that is not in it does not exist; "fail" cannot be asked. */
function dns(zone: Record<string, string[] | "fail">): { ask: DnsAsk; asked: string[] } {
  const asked: string[] = [];
  const ask: DnsAsk = async (name, type) => {
    asked.push(`${type} ${name}`);
    const held = zone[`${type} ${name}`] ?? zone[name];
    if (held === "fail") return { ok: false, reason: "timed out" };
    if (held === undefined) return { ok: true, records: [], status: Object.keys(zone).some((k) => k.split(" ").pop()!.endsWith(name)) ? 0 : 3 };
    return { ok: true, records: type === "TXT" || zone[`${type} ${name}`] ? held : ["192.0.2.1"], status: 0 };
  };
  return { ask, asked };
}
const run = (zone: Record<string, string[] | "fail">, record: string) => spfLookupVerdict("acme.com", record, dns(zone).ask);
const GOOGLE = { "_spf.google.com": ['"v=spf1 include:_netblocks.google.com include:_netblocks2.google.com include:_netblocks3.google.com ~all"'], "_netblocks.google.com": ["v=spf1 ip4:1.1.1.1 ~all"], "_netblocks2.google.com": ["v=spf1 ip6:::1 ~all"], "_netblocks3.google.com": ["v=spf1 ip4:2.2.2.2 ~all"] };

describe("counting an SPF record as a mail server does", () => {
  it("counts includes inside includes", async () => {
    const c = await countSpf("acme.com", "v=spf1 include:_spf.google.com a ~all", dns({ ...GOOGLE, "acme.com": [] }).ask);
    expect(c).toMatchObject({ lookups: 5, complete: true, deadEnds: [] });
    expect(c.terms).toEqual([{ term: "include:_spf.google.com", cost: 4, total: 4 }, { term: "a", cost: 1, total: 5 }]);
  });
  it("passes a healthy record and says how much of the ten it uses", async () => {
    const v = await run(GOOGLE, "v=spf1 include:_spf.google.com ~all");
    expect(v.status).toBe("PASS");
    expect(v.detail).toContain("needs 4 of the 10");
    expect(v.detail).toContain("Google Workspace");
  });
  it("ip addresses cost nothing, and nothing after `all` is read", async () => {
    expect((await countSpf("acme.com", "v=spf1 ip4:1.1.1.1 ip6:::1 -all include:gone.example", dns({}).ask))).toMatchObject({ lookups: 0, deadEnds: [] });
  });
  it("follows redirect only when there is no `all`", async () => {
    const zone = { "_spf.host.com": ["v=spf1 mx a -all"], "MX _spf.host.com": ["10 mx.host.com"] };
    expect((await countSpf("acme.com", "v=spf1 redirect=_spf.host.com", dns(zone).ask)).lookups).toBe(3);
    expect((await countSpf("acme.com", "v=spf1 ~all redirect=_spf.host.com", dns(zone).ask)).lookups).toBe(0);
  });
  it("counts the same include twice, as a receiver does, and asks DNS once", async () => {
    const d = dns({ "a.com": ["v=spf1 include:b.com ~all"], "b.com": ["v=spf1 ip4:1.1.1.1 ~all"] });
    expect((await countSpf("acme.com", "v=spf1 include:a.com include:a.com ~all", d.ask)).lookups).toBe(4);
    expect(d.asked.filter((x) => x === "TXT a.com")).toHaveLength(1);
  });

  it("fails past ten, says what each sender costs and which one is lost", async () => {
    const eight = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`n${i}.sendgrid.net`, ["v=spf1 ip4:1.1.1.1 ~all"]]));
    const zone = { ...GOOGLE, ...eight, "sendgrid.net": [`v=spf1 ${Object.keys(eight).map((n) => `include:${n}`).join(" ")} ~all`], "mailgun.org": ["v=spf1 ip4:3.3.3.3 ~all"] };
    const v = await run(zone, "v=spf1 include:_spf.google.com include:sendgrid.net include:mailgun.org ~all");
    expect(v.status).toBe("FAIL");
    expect(v.detail).toContain("needs 13 DNS lookups");
    expect(v.detail).toContain("SendGrid (include:sendgrid.net) costs 8");
    expect(v.detail).toMatch(/mail from SendGrid \(include:sendgrid\.net\), Mailgun \(include:mailgun\.org\) may go to spam/);
  });
  it("fails for an include that leads nowhere with senders after it, and says if anyone could register it", async () => {
    const v = await run(GOOGLE, "v=spf1 include:spf.oldagency.com include:_spf.google.com ~all");
    expect(v.status).toBe("FAIL");
    expect(v.detail).toContain("spf.oldagency.com does not exist");
    expect(v.detail).toContain("oldagency.com, so a stranger could register it");
  });
  it("only warns when the dead one is last and its domain is still held", async () => {
    const v = await run({ ...GOOGLE, "oldagency.com": ["v=verify"] , "spf.oldagency.com": ["just text"] }, "v=spf1 include:_spf.google.com include:spf.oldagency.com ~all");
    expect(v.status).toBe("WARN");
    expect(v.detail).toContain("has no SPF record");
  });
  it("stops at a record that includes itself", async () => {
    const v = await run({ "a.com": ["v=spf1 include:b.com ~all"], "b.com": ["v=spf1 include:a.com ~all"] }, "v=spf1 include:a.com ~all");
    expect(v.detail).toContain("a.com, which a.com includes, includes itself".replace(", which a.com includes,", ""));
    expect(v.status).toBe("FAIL");
  });
  it("cannot say when DNS does not answer, unless it is already over", async () => {
    const v = await run({ ...GOOGLE, "slow.com": "fail" }, "v=spf1 include:_spf.google.com include:slow.com ~all");
    expect(v.status).toBe("INCONCLUSIVE");
    expect(v.detail).toContain("slow.com could not be looked up");
    const over = await run({ "slow.com": "fail", "acme.com": ["x"], "MX acme.com": ["1 a"] }, `v=spf1 include:slow.com ${Array.from({ length: 11 }, (_, i) => `a:h${i}.acme.com`).join(" ")} ~all`);
    expect(over.status).toBe("FAIL");
    expect(over.detail).toContain("at least 12");
  });
  it("does not follow a macro, and says the count is a minimum", async () => {
    const v = await run({}, "v=spf1 include:%{i}._ip.%{h}._ehlo.%{d}._spf.vali.email ~all");
    expect(v.status).toBe("PASS");
    expect(v.detail).toContain("at least 1 of the 10");
  });
  it("is bounded on a hostile zone", async () => {
    let n = 0;
    const ask: DnsAsk = async () => { n++; return { ok: true, status: 0, records: [`v=spf1 ${Array.from({ length: 20 }, (_, i) => `include:x${n}-${i}.evil.com`).join(" ")} ~all`] }; };
    expect((await spfLookupVerdict("acme.com", "v=spf1 include:evil.com ~all", ask)).status).toBe("FAIL");
    expect(n).toBeLessThanOrEqual(61);
  });
  it("joins a long record published in pieces", () => {
    expect(txtValue('"v=spf1 include:a" ".com ~all"')).toBe("v=spf1 include:a.com ~all");
  });
});

describe("the ready-made fix counts the same way", () => {
  it("uses the full count when it is known", () => {
    expect(spfProblems("v=spf1 include:a.com ~all", 14)).toEqual(["needs more than 10 DNS lookups"]);
    expect(spfProblems("v=spf1 include:a.com ~all", 4)).toEqual([]);
  });
  it("ignores terms after `all`, and redirect beside it", () => {
    expect(lookupTerms("v=spf1 a ~all include:b.com redirect=c.com")).toEqual(["a"]);
    expect(lookupTerms("v=spf1 a redirect=c.com")).toEqual(["a", "redirect=c.com"]);
  });
});
