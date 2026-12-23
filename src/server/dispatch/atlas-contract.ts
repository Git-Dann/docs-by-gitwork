// Shared by the app gateway and the outbound Work process. No credentials or data access.
export type Dict = Record<string, unknown>;
export function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Read unavailable");
}
export function object(o: unknown): asserts o is Dict {
  check(
    o &&
      typeof o === "object" &&
      !Array.isArray(o) &&
      Object.getPrototypeOf(o) === Object.prototype,
  );
}
export function exact(o: unknown, fields: string): asserts o is Dict {
  object(o);
  const names = fields.split(" ");
  check(Object.keys(o).length === names.length && names.every((k) => Object.hasOwn(o, k)));
}
export function slug(x: unknown): asserts x is string {
  check(typeof x === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(x));
}
export function jobId(x: unknown): asserts x is string {
  check(
    typeof x === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x),
  );
}
export const periods = {
  today: 1,
  yesterday: 1,
  week: 7,
  lastWeek: 7,
  month: 28,
  quarter: 90,
} as const;
export type Period = keyof typeof periods;
export function period(x: unknown): asserts x is Period {
  check(typeof x === "string" && Object.hasOwn(periods, x));
}
export function selected(x: unknown, length: number): asserts x is number[] {
  check(
    Array.isArray(x) &&
      x.length <= 3 &&
      new Set(x).size === x.length &&
      x.every((n) => Number.isInteger(n) && n >= 1 && n <= length),
  );
}
const day = (d: string, n: number) =>
  new Date(Date.parse(d + "T12:00Z") + n * 86400000).toISOString().slice(0, 10);
function count(x: unknown): x is number {
  return typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x <= 2147483647;
}
function span(v: unknown, start: string, end: string, n: number, boards: number) {
  exact(v, "start end span mailDays mail created done clients balance");
  check(v.start === start && v.end === end && v.span === n && count(v.mailDays) && v.mailDays <= n);
  check(v.mailDays === n ? count(v.mail) : v.mail === null);
  check(
    boards > 0
      ? count(v.created) &&
          count(v.done) &&
          count(v.clients) &&
          v.clients <= boards &&
          v.clients <= v.created + v.done &&
          v.balance === v.created - v.done
      : v.created === null && v.done === null && v.clients === null && v.balance === null,
  );
  return v;
}
// Refuse unknown fields on both sides. In particular, a named dashboard breakdown
// is never valid here. A null reading means missing coverage.
export function figures(data: unknown, p: Period, withDays: boolean, now = Date.now()) {
  period(p);
  exact(data, "version timeZone period current previous open coverage" + (withDays ? " days" : ""));
  check(data.version === 1 && data.period === p && data.timeZone === "Europe/London");
  const h = data.coverage;
  exact(h, "flowBoards openBoards all missing foundryAt mailAt mailState");
  check(
    count(h.flowBoards) &&
      count(h.openBoards) &&
      count(h.all) &&
      h.flowBoards <= h.openBoards &&
      h.openBoards <= h.all &&
      count(h.missing),
  );
  check(h.openBoards ? count(data.open) : data.open === null);
  check(
    [h.foundryAt, h.mailAt].every(
      (x) => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x <= now + 30000,
    ),
  );
  check(
    typeof h.mailState === "string" &&
      ["ready", "waiting", "loading", "retry", "off"].includes(h.mailState),
  );
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" }).format(now);
  const offset = (new Date(today + "T12:00Z").getUTCDay() + 6) % 7;
  const n = periods[p],
    end = day(today, p === "today" || p === "quarter" ? 0 : p === "lastWeek" ? -1 - offset : -1),
    start = day(end, 1 - n);
  const c = span(data.current, start, end, n, h.flowBoards);
  if (p === "today" || p === "quarter") check(data.previous === null);
  else span(data.previous, day(start, -n), day(start, -1), n, h.flowBoards);
  if (withDays) {
    check(Array.isArray(data.days) && data.days.length === n);
    let mails = 0,
      mailDays = 0,
      created = 0,
      done = 0,
      peak = 0,
      clientDays = 0;
    for (const [i, r] of data.days.entries()) {
      exact(r, "date mail created done clients");
      check(r.date === day(start, i));
      if (r.mail !== null) {
        check(count(r.mail));
        mailDays++;
        mails += r.mail;
      }
      if (h.flowBoards) {
        check(
          count(r.created) &&
            count(r.done) &&
            count(r.clients) &&
            r.clients <= h.flowBoards &&
            r.clients <= r.created + r.done,
        );
        created += r.created;
        done += r.done;
        peak = Math.max(peak, r.clients);
        clientDays += r.clients;
      } else check(r.created === null && r.done === null && r.clients === null);
    }
    check(mailDays === c.mailDays && (c.mail === null || mails === c.mail));
    if (h.flowBoards)
      check(
        c.created === created &&
          c.done === done &&
          count(c.clients) &&
          c.clients >= peak &&
          c.clients <= clientDays,
      );
  }
  return data;
}
export const kinds = ["meeting", "wiki", "page", "task", "document", "slack", "drive"] as const;
export type Kind = (typeof kinds)[number];
export function kind(x: unknown): asserts x is Kind {
  check(typeof x === "string" && (kinds as readonly string[]).includes(x));
}

// The shared rolling year is aggregate only. No client names, identifiers or text.
export function year(data: unknown, now = Date.now()) {
  exact(data, "version timeZone first through checked boards partial missing months");
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" }).format(now);
  const until = day(today, 1);
  const back = until.slice(5) === "02-29" ? "02-28" : until.slice(5);
  const first = String(+until.slice(0, 4) - 1) + "-" + back;
  check(
    data.version === 1 &&
      data.timeZone === "Europe/London" &&
      data.first === first &&
      data.through === today,
  );
  check(
    typeof data.checked === "number" &&
      Number.isSafeInteger(data.checked) &&
      data.checked <= now + 30000 &&
      data.checked > now - 26 * 3600000,
  );
  check(
    count(data.boards) &&
      data.boards > 0 &&
      count(data.partial) &&
      data.partial <= data.boards &&
      count(data.missing),
  );
  check(Array.isArray(data.months) && data.months.length >= 12 && data.months.length <= 13);
  let start = first;
  for (const row of data.months) {
    exact(row, "start until mail created done clients");
    const next = new Date(Date.UTC(+start.slice(0, 4), +start.slice(5, 7), 1))
      .toISOString()
      .slice(0, 10);
    const stop = next < until ? next : until;
    check(start < stop && row.start === start && row.until === stop);
    check(row.mail === null || count(row.mail));
    check(
      count(row.created) &&
        count(row.done) &&
        count(row.clients) &&
        row.clients <= data.boards &&
        row.clients <= row.created + row.done,
    );
    start = stop;
  }
  check(start === until);
  return data;
}
