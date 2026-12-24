import { describe, expect, it } from "vitest";
import { findSwallowed, swallowedErrorsCheck } from "../swallowed-errors";

const found = (code: string, file = "src/a.ts") => findSwallowed(new Map([[file, code]])).found;
const SAVE = "await prisma.order.create({ data });";

describe("a save that fails quietly", () => {
  it("finds it in an empty catch, with the line", () => {
    expect(found(`async function f() {\n  try {\n    ${SAVE}\n  } catch (e) {}\n  toast("Saved");\n}`)).toEqual([{ file: "src/a.ts", line: 4, what: "save" }]);
    for (const [code, what] of [["await stripe.refunds.create({ charge });", "payment"], ["await resend.emails.send(message);", "email"], ["await db.insert(orders).values(row);", "save"], ['await fetch("/api/orders", { method: "POST", body });', "save"], ['await supabase.from("orders").insert(row);', "save"], ["await order.save();", "save"]])
      expect(found(`try { ${code} } catch {}`).map((f) => f.what), code).toEqual([what]);
  });
  it("finds one thrown away on a promise", () => {
    expect(found("await stripe.refunds.create({ charge }).catch(() => {});")).toHaveLength(1);
    expect(found("await prisma.order.create({ data }).catch(() => undefined);")).toHaveLength(1);
  });
  it("reads Python too", () => {
    expect(found("def f():\n    try:\n        order.save()\n    except Exception:\n        pass\n", "a.py")).toEqual([{ file: "a.py", line: 4, what: "save" }]);
    expect(found("try:\n    order.save()\nexcept IntegrityError:\n    pass\n", "a.py")).toEqual([]);
  });
});

describe("what is left alone", () => {
  it.each([
    ["a comment that says why", `try { ${SAVE} } catch { /* a second click: it is there already */ }`],
    ["a note above it", `// Best effort: the job retries.\ntry { ${SAVE} } catch {}`],
    ["one that is handled", `try { ${SAVE} } catch (e) { report(e); }`],
    ["success leaves early", `try { ${SAVE} return ok; } catch {} return failed;`],
    ["the result is noted", `let done = false; try { ${SAVE} done = true; } catch {} if (!done) fail();`],
    ["reading JSON", "try { data = JSON.parse(text); } catch {}"],
    ["browser storage", 'try { localStorage.setItem("a", b); } catch {}'],
    ["logging", "try { await prisma.auditLog.create({ data }); } catch {}"],
    ["counting", 'try { await fetch("/api/track", { method: "POST" }); } catch {}'],
    ["a time stamp", "await prisma.user.update({ where, data: { notifiedAt: new Date() } }).catch(() => {});"],
    ["a kept value", "const row = await prisma.order.create({ data }).catch(() => null); if (!row) fail();"],
    ["a fetch that only reads", 'try { await fetch("/api/orders"); } catch {}'],
    ["text that looks like code", "const help = `try { await order.save(); } catch {}`;"],
  ])("%s", (_, code) => expect(found(code)).toEqual([]));
  it("tests and seeds", () => { for (const f of ["src/__tests__/a.ts", "prisma/seed.ts", "scripts/x.ts"]) expect(found(`try { ${SAVE} } catch {}`, f)).toEqual([]); });
});

describe("the check", () => {
  const check = (code: string, whole = true) => swallowedErrorsCheck(new Map([["src/a.ts", code]]), whole);
  it("warns, passes, or says it did not see everything", () => {
    expect(check(`try { ${SAVE} } catch {}`)).toMatchObject({ status: "WARN", evidence: "src/a.ts:1 (save)" });
    expect(check(SAVE)!.status).toBe("PASS");
    expect(check(SAVE, false)!.status).toBe("INCONCLUSIVE");
    expect(check("export const a = 1;")).toBeNull();
  });
  it("stays quick on hostile code", () => {
    const start = Date.now();
    for (const s of ["try { ", "catch (", ".catch(() => {})", "await x.y(", "prisma.a.b."]) check(s.repeat(30_000));
    expect(Date.now() - start).toBeLessThan(5000);
  });
});
