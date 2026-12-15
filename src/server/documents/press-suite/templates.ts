/**
 * The business suite's document text (§337).
 *
 * One function per template, each returning the cover wording and the body as Press markdown (the
 * house subset `press-body.ts` writes). They are written from the business's identity and the
 * client's record, so a new invoice already carries both parties' names, addresses and VAT numbers.
 * Anything Foundry does not hold is a visible `[placeholder]`.
 *
 * The legal templates (NDA, MSA, DPA) are NOT re-drafted here: their wording is the reviewed Blocks
 * wording, converted (`from-blueprint.ts`). Everything here was written for Press. None of it is
 * legal advice, and the contracts say so in their own small print.
 *
 * Writing rules for anyone adding one: plain English, short sentences, UK spelling; say what
 * happens and who does it; numbers and dates in full; no sales adjectives; a table where the reader
 * compares things, prose where they read an argument.
 */

import { applyMergeVariables } from "@/lib/merge-variables";
import { rebrandValue } from "@/lib/workspace-identity";
import { dsaSectionBlueprints } from "@/lib/templates/dsa";
import { msaSectionBlueprints } from "@/lib/templates/msa";
import { ndaSectionBlueprints } from "@/lib/templates/nda";
import type { SectionBlueprint } from "@/lib/default-template";
import { suiteTotals } from "@/lib/press-billing";
import {
  addDays,
  bankDetails,
  fmtDate,
  gbp,
  payDays,
  vatRate,
  letterhead,
  partiesClause,
  ph,
  signTwo,
  signatureTable,
  them,
  themLegal,
  us,
  type SuiteContext,
} from "@/server/documents/press-suite/context";
import { blueprintToMarkdown } from "@/server/documents/press-suite/from-blueprint";

export interface SuiteDraft {
  /** The document's title: the cover headline and the library card. */
  title: string;
  /** Cover wording, for the `dark` and `light` covers. */
  accentClause?: string;
  standfirst?: string;
  body: string;
}

const PB = "\\pagebreak";
const md = (...parts: string[]) => parts.join("\n");

/** The payment terms every finance document states the same way. */

function latePayment(ctx: SuiteContext): string {
  return `^ ${us(ctx)} may claim statutory interest and fixed compensation on late payment under the Late Payment of Commercial Debts (Interest) Act 1998: interest at 8% a year above the Bank of England base rate, and £40, £70 or £100 depending on the size of the debt.`;
}

function lineItems(ctx: SuiteContext, rows: number, kind: "invoice" | "quote" = "invoice"): string {
  // A quote prices work still to do, so it neither describes what was
  // delivered nor calls its total "due" (§344).
  const first = kind === "quote" ? "What is being quoted for, and when it would be done" : "What was delivered, and the period it covers";
  const totalLabel = kind === "quote" ? "Total quoted (GBP)" : "Total due (GBP)";
  const rate = vatRate(ctx);
  const money = ctx.money;
  if (money && money.items.length) {
    const t = suiteTotals(money.items, rate);
    const cellText = (s: string) => s.replace(/\|/g, "/");
    return md(
      "| Description | Qty | Unit price | Amount |",
      "|------------------------------|----:|-------:|-------:|",
      ...t.lines.map(
        (l) =>
          `| ${cellText(l.item.description)} | ${l.item.quantity.toLocaleString("en-GB")} | ${gbp(l.item.unitPrice)} | ${gbp(l.amount)} |`,
      ),
      `| Subtotal | | | ${gbp(t.subtotal)} |`,
      `| VAT at ${rate}% | | | ${gbp(t.vat)} |`,
      `| **${totalLabel}** | | | **${gbp(t.total)}** |`,
    );
  }
  return md(
    "| Description | Qty | Unit price | Amount |",
    "|------------------------------|----:|-------:|-------:|",
    ...Array.from(
      { length: rows },
      (_, i) =>
        `| ${ph(i === 0 ? first : "Description")} | ${ph("1")} | ${ph("£0.00")} | ${ph("£0.00")} |`,
    ),
    `| Subtotal | | | ${ph("£0.00")} |`,
    `| VAT at ${rate}% | | | ${ph("£0.00")} |`,
    `| **${totalLabel}** | | | **${ph("£0.00")}** |`,
  );
}

// ─────────────────────────────────────────────────────────────── Sales

function proposal(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Proposal for ${them(ctx)}`,
    accentClause: ph("the outcome, in a few words"),
    standfirst: `What we would build for ${them(ctx)}, how we would work, what it costs and how long it takes.`,
    body: md(
      "#### The short version",
      `# What ${them(ctx)} gets`,
      `${ph("Two or three sentences a busy reader can stop after: the problem, what we will do about it, and what it changes for the business.")}`,
      "",
      "| What | When | Investment |",
      "|------------------|----------|----------|",
      `| ${ph("The product or outcome")} | ${ph("12 weeks from kickoff")} | ${ph("£0,000 + VAT")} |`,
      "",
      "## Where you are now",
      `${ph("The situation in the client's own words: what works, what does not, and what it costs them today. Use numbers they gave you.")}`,
      "",
      "## What we propose",
      `${ph("The approach in plain terms. One paragraph per idea; no more than four.")}`,
      "",
      "### In scope",
      `- ${ph("Deliverable")}`,
      `- ${ph("Deliverable")}`,
      `- ${ph("Deliverable")}`,
      "",
      "### Not in scope",
      `- ${ph("What a reader might assume is included but is not")}`,
      "",
      "## How we will work",
      "| Phase | What happens | Length |",
      "|--------------|------------------------------|--------|",
      `| Discovery | ${ph("Workshops, research and a plan everyone signs off")} | ${ph("2 weeks")} |`,
      `| Design | ${ph("Flows and screens, tested with real users")} | ${ph("3 weeks")} |`,
      `| Build | ${ph("Fortnightly releases you can try")} | ${ph("6 weeks")} |`,
      `| Launch | ${ph("Go live, hand over, and support")} | ${ph("1 week")} |`,
      "",
      `You will see working software every two weeks, and a written update every Friday. ${ph("Name")} is your single point of contact.`,
      "",
      "## Who you will work with",
      "| Name | Role | Time on the project |",
      "|------------|------------|------------|",
      `| ${ph("Name")} | ${ph("Lead developer")} | ${ph("Full time")} |`,
      `| ${ph("Name")} | ${ph("Designer")} | ${ph("Three days a week")} |`,
      "",
      "## Investment",
      "| Item | Days | Amount |",
      "|------------------------------|-----:|-------:|",
      `| Discovery | ${ph("10")} | ${ph("£0,000")} |`,
      `| Design and build | ${ph("60")} | ${ph("£0,000")} |`,
      `| Launch and handover | ${ph("5")} | ${ph("£0,000")} |`,
      `| **Total, excluding VAT** | | **${ph("£0,000")}** |`,
      "",
      `Invoiced as a 30% deposit on signing, then monthly in arrears against the work done. Payment is due within ${payDays(ctx)} days of each invoice.`,
      "",
      "## Why us",
      `${ph("Two or three reasons that are true, specific and checkable: similar work, the team, how we de-risk delivery.")}`,
      "",
      "## Next steps",
      `1. Reply with any questions${ctx.identity.legal.email ? ` to [${ctx.identity.legal.email}](mailto:${ctx.identity.legal.email})` : ""}, or book a call to go through this together.`,
      "2. We send the statement of work and our master services agreement to sign.",
      "3. You pay the deposit, and we agree a kickoff date.",
      "",
      `> **This proposal is valid until ${fmtDate(addDays(ctx.date, 30))}.**`,
      `> After that date we will check the plan and the price still hold before you sign.`,
      "",
      `^ ${ctx.documentNumber}  ·  Prepared by ${ctx.author.name} for ${them(ctx)}  ·  ${fmtDate(ctx.date)}`,
    ),
  };
}

function quote(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Quote ${ctx.documentNumber}`,
    body: md(
      letterhead(ctx, "Quote", [
        ["Quote no.", ctx.documentNumber],
        ["Date", fmtDate(ctx.date)],
        ["Valid until", fmtDate(addDays(ctx.date, 30))],
      ]),
      "## What is included",
      lineItems(ctx, 4, "quote"),
      "",
      "## Assumptions",
      `- ${ph("What this price depends on: content supplied by you, one round of revisions, access to your systems by a date")}`,
      `- Anything not listed above is out of scope and would be quoted separately.`,
      "",
      "## Terms",
      `- ${us(ctx)} invoices a 50% deposit on acceptance and the balance on delivery, each payable within ${payDays(ctx)} days.`,
      `- Work starts once the deposit is paid. The start date is agreed when you accept.`,
      `- Our terms of business apply unless a signed agreement between us says otherwise.`,
      "",
      "## Accepting this quote",
      `Sign below and return a copy, or reply to say you accept. Either way, quote **${ctx.documentNumber}**.`,
      "",
      signatureTable([{ party: `Accepted for ${themLegal(ctx)}` }]),
    ),
  };
}

function sow(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Statement of work for ${them(ctx)}`,
    accentClause: ph("the project name"),
    standfirst: `The scope, deliverables, timeline and fees for one piece of work, under the master services agreement between ${us(ctx)} and ${them(ctx)}.`,
    body: md(
      "## 1. About this statement of work",
      `1.1 This statement of work (**SOW**) is made under the master services agreement between ${us(ctx)} and ${themLegal(ctx)} dated ${ph("date of the MSA")} (the **Agreement**). Terms defined in the Agreement have the same meaning here.`,
      "1.2 If this SOW and the Agreement conflict, the Agreement wins, unless this SOW says expressly which clause of the Agreement it changes.",
      "",
      "## 2. Background and objectives",
      `2.1 ${ph("Why the work is happening: the business problem, in two or three sentences.")}`,
      `2.2 The work succeeds if: ${ph("measurable outcomes, e.g. checkout conversion above 3%, page load under 2 seconds")}.`,
      "",
      "## 3. Scope",
      "3.1 The Supplier will:",
      `(a) ${ph("Activity")};`,
      `(b) ${ph("Activity")}; and`,
      `(c) ${ph("Activity")}.`,
      "3.2 The following are out of scope, and would need a change order:",
      `(a) ${ph("Item a reader might assume is included")};`,
      `(b) ongoing hosting, support and maintenance after the warranty period, which a support agreement covers.`,
      "",
      "## 4. Deliverables",
      "| # | Deliverable | Acceptance criteria |",
      "|---|----------------------|------------------------------|",
      `| D1 | ${ph("Deliverable")} | ${ph("What must be true for it to be accepted")} |`,
      `| D2 | ${ph("Deliverable")} | ${ph("What must be true for it to be accepted")} |`,
      `| D3 | ${ph("Deliverable")} | ${ph("What must be true for it to be accepted")} |`,
      "",
      "## 5. Timeline",
      "| Milestone | Deliverables | Target date |",
      "|----------------------|-----------|-----------|",
      `| Kickoff | | ${ph("date")} |`,
      `| ${ph("Milestone")} | D1 | ${ph("date")} |`,
      `| ${ph("Milestone")} | D2, D3 | ${ph("date")} |`,
      `| Launch | All | ${ph("date")} |`,
      "",
      "5.1 Dates assume the Client meets its dependencies in clause 7 on time. A delay on the Client's side moves later dates by at least the same amount.",
      "",
      "## 6. Fees and payment",
      "| Payment | Due | Amount (excl. VAT) |",
      "|----------------------|----------------|-----------:|",
      `| Deposit | On signing this SOW | ${ph("£0,000")} |`,
      `| ${ph("Milestone payment")} | On acceptance of D1 | ${ph("£0,000")} |`,
      `| Final payment | On acceptance of all deliverables | ${ph("£0,000")} |`,
      `| **Total** | | **${ph("£0,000")}** |`,
      "",
      `6.1 Invoices are payable within ${payDays(ctx)} days. VAT is added at the rate in force.`,
      "6.2 Reasonable expenses agreed in writing in advance are charged at cost.",
      "",
      "## 7. Client dependencies",
      "7.1 The Client will:",
      `(a) name a decision-maker who can approve work within ${ph("3")} working days;`,
      `(b) provide content, brand assets and access to systems by ${ph("date")}; and`,
      "(c) attend the fortnightly review.",
      "",
      "## 8. Acceptance",
      `8.1 When a deliverable is ready, the Supplier notifies the Client, who has ${ph("5")} working days to accept it or to list, in writing, where it does not meet its acceptance criteria.`,
      "8.2 The Supplier fixes what is listed and resubmits. A deliverable is accepted when the Client says so, when the review period passes without a written list, or when the Client uses it in production.",
      "",
      "## 9. Changes",
      "9.1 Either party may ask for a change. The Supplier sets out its effect on scope, timeline and fees in a change order, and no change takes effect until both parties sign it.",
      "",
      "## 10. Warranty",
      `10.1 For ${ph("30")} days after launch, the Supplier fixes, at no charge, any defect where a deliverable does not meet its acceptance criteria.`,
      "",
      PB,
      "## Signed by the parties",
      signTwo(ctx),
    ),
  };
}

function changeOrder(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Change order for ${them(ctx)}`,
    body: md(
      `| Change order no.  **${ctx.documentNumber}** | Date  **${fmtDate(ctx.date)}** |`,
      `| Changes  **${ph("SOW number and title")}** | Requested by  **${ph("Name, organisation")}** |`,
      "",
      "## 1. The change",
      `${ph("What changes, in plain terms. Be specific enough that both sides would describe it the same way in six months.")}`,
      "",
      "## 2. Why",
      `${ph("The reason: new requirement, a dependency that moved, something discovered during the work.")}`,
      "",
      "## 3. Effect on scope",
      "| | Before | After |",
      "|--------------|----------------------|----------------------|",
      `| Added | | ${ph("Deliverable or activity")} |`,
      `| Removed | ${ph("Deliverable or activity")} | |`,
      "",
      "## 4. Effect on cost",
      "| | Amount (excl. VAT) |",
      "|------------------------------|-----------:|",
      `| Original SOW value | ${ph("£0,000")} |`,
      `| This change | ${ph("+ £0,000")} |`,
      `| **Revised SOW value** | **${ph("£0,000")}** |`,
      "",
      `The cost of this change is invoiced ${ph("with the next milestone / on signing")}, payable within ${payDays(ctx)} days.`,
      "",
      "## 5. Effect on timeline",
      "| Milestone | Was | Now |",
      "|----------------------|-----------|-----------|",
      `| ${ph("Milestone")} | ${ph("date")} | ${ph("date")} |`,
      `| Launch | ${ph("date")} | ${ph("date")} |`,
      "",
      "## 6. Everything else",
      "Every other term of the statement of work and the master services agreement is unchanged. Work on this change starts once both parties have signed below.",
      "",
      signTwo(ctx),
    ),
  };
}

// ─────────────────────────────────────────────────────────────── Finance

function invoice(ctx: SuiteContext, opts: { deposit?: boolean } = {}): SuiteDraft {
  const due = fmtDate(addDays(ctx.date, payDays(ctx)));
  return {
    title: `${opts.deposit ? "Deposit invoice" : "Invoice"} ${ctx.documentNumber}`,
    body: md(
      letterhead(
        ctx,
        opts.deposit ? "Deposit invoice" : "Invoice",
        [
          ["Invoice no.", ctx.documentNumber],
          ["Invoice date", fmtDate(ctx.date)],
          ["Tax point", fmtDate(ctx.date)],
          ["Due", due],
          ["Your ref.", ph("PO number")],
          ...(ctx.money?.fromQuote ? ([["Quote", ctx.money.fromQuote]] as [string, string][]) : []),
        ],
        { forInvoice: true, toLabel: "Bill to" },
      ),
      opts.deposit
        ? md(
            "| Description | Amount |",
            "|----------------------------------------|-------:|",
            `| Deposit of ${ph("30")}% against ${ph("proposal or SOW number")}, ${ph("project name")}, total value ${ph("£0,000")} excluding VAT | ${ph("£0.00")} |`,
            `| Subtotal | ${ph("£0.00")} |`,
            `| VAT at ${vatRate(ctx)}% | ${ph("£0.00")} |`,
            `| **Total due (GBP)** | **${ph("£0.00")}** |`,
            "",
            "Work is scheduled once this deposit is received. It is deducted from the final invoice for the work.",
          )
        : lineItems(ctx, 3),
      "",
      bankDetails(ctx),
      `Payment is due by **${due}** (${payDays(ctx)} days from the invoice date). Questions about this invoice: ${ctx.identity.legal.email || ph("accounts email")}.`,
      "",
      latePayment(ctx),
    ),
  };
}

/** Money cell: the figure when the invoice it is raised from had lines, else a placeholder. */
const sumOr = (n: number | null) => (n === null ? ph("£0.00") : gbp(n));

function creditNote(ctx: SuiteContext): SuiteDraft {
  const inv = ctx.against;
  const t = inv && inv.items.length ? suiteTotals(inv.items, inv.vatRate) : null;
  const rate = inv?.vatRate ?? vatRate(ctx);
  const invNo = inv?.number ?? ph("INV-0000-000");
  return {
    title: `Credit note ${ctx.documentNumber}`,
    body: md(
      letterhead(
        ctx,
        "Credit note",
        [
          ["Credit note no.", ctx.documentNumber],
          ["Date", fmtDate(ctx.date)],
          ["Against invoice", invNo],
        ],
        { forInvoice: true, toLabel: "Credit to" },
      ),
      "| Description | Amount |",
      "|----------------------------------------|-------:|",
      ...(t
        ? t.lines.map((l) => `| ${l.item.description.replace(/\|/g, "/")} | ${gbp(l.amount)} |`)
        : [`| ${ph("What is credited, and why: e.g. two days not delivered in March")} | ${ph("£0.00")} |`]),
      `| Subtotal | ${sumOr(t?.subtotal ?? null)} |`,
      `| VAT at ${rate}% | ${sumOr(t?.vat ?? null)} |`,
      `| **Total credited (GBP)** | **${sumOr(t?.total ?? null)}** |`,
      "",
      ...(t
        ? [
            `^ The lines credited from invoice ${invNo}. Foundry's Billing counts these lines as they were when this note was written, so to credit something different, write a new credit note.`,
            "",
          ]
        : []),
      `This credit is ${ph("deducted from your next invoice / refunded to the account you paid from within 14 days")}. The VAT shown reduces the VAT charged on invoice ${invNo}; keep this note with that invoice for your VAT records.`,
    ),
  };
}

function receipt(ctx: SuiteContext): SuiteDraft {
  const inv = ctx.against;
  const total = inv && inv.items.length ? suiteTotals(inv.items, inv.vatRate).total : null;
  return {
    title: `Receipt ${ctx.documentNumber}`,
    body: md(
      letterhead(
        ctx,
        "Receipt",
        [
          ["Receipt no.", ctx.documentNumber],
          ["Date received", inv ? fmtDate(ctx.date) : ph(fmtDate(ctx.date))],
          ["Method", ph("Bank transfer")],
        ],
        { forInvoice: true, toLabel: "Received from" },
      ),
      "| Invoice | Invoice date | Amount paid |",
      "|----------------------|----------------|-----------:|",
      `| ${inv?.number ?? ph("INV-0000-000")} | ${inv ? fmtDate(inv.date) : ph("date")} | ${sumOr(total)} |`,
      `| **Total received (GBP)** | | **${sumOr(total)}** |`,
      "",
      `> **Paid in full.** Thank you. Nothing further is owed on the invoices listed above.`,
    ),
  };
}

function paymentReminder(ctx: SuiteContext): SuiteDraft {
  const inv = ctx.against;
  const total = inv && inv.items.length ? suiteTotals(inv.items, inv.vatRate).total : null;
  const name = ctx.client?.primaryContactName?.trim().split(/\s+/)[0];
  return {
    title: `Payment reminder for ${them(ctx)}`,
    body: md(
      letterhead(ctx, "Payment reminder", [
        ["Our ref.", ctx.documentNumber],
        ["Date", fmtDate(ctx.date)],
      ], { forInvoice: true }),
      `Dear ${name || ph("name")},`,
      "",
      `Our records show the invoice below is now overdue. If you have already paid it, thank you, and please ignore this letter; if not, please arrange payment within 7 days, by **${fmtDate(addDays(ctx.date, 7))}**.`,
      "",
      "| Invoice | Invoice date | Due date | Amount outstanding |",
      "|------------------|-----------|-----------|-----------:|",
      `| ${inv?.number ?? ph("INV-0000-000")} | ${inv ? fmtDate(inv.date) : ph("date")} | ${inv?.dueAt ? fmtDate(inv.dueAt) : ph("date")} | ${sumOr(total)} |`,
      `| **Total outstanding** | | | **${sumOr(total)}** |`,
      "",
      bankDetails({ ...ctx, documentNumber: inv?.number ?? ph("invoice number") }),
      "If something about the invoice is wrong, or you would like to agree a payment plan, reply to this letter and we will sort it out with you.",
      "",
      `If the invoice is not paid or discussed by that date, ${us(ctx)} may claim statutory interest and compensation under the Late Payment of Commercial Debts (Interest) Act 1998, at 8% a year above the Bank of England base rate, from the date the payment was due.`,
      "",
      "Yours sincerely,",
      "",
      "",
      `**${ctx.author.name}**`,
      `${us(ctx)}`,
    ),
  };
}

// ─────────────────────────────────────────────────────────────── Legal

function fromBlueprint(ctx: SuiteContext, blueprints: SectionBlueprint[], title: string, preface: string): SuiteDraft {
  const vars = { client_name: themLegal(ctx), date: fmtDate(ctx.date) };
  const rebranded = rebrandValue(blueprints, ctx.identity);
  const fill = (v: unknown): unknown =>
    typeof v === "string"
      ? applyMergeVariables(v, vars)
      : Array.isArray(v)
        ? v.map(fill)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]))
          : v;
  const { markdown } = blueprintToMarkdown(fill(rebranded) as SectionBlueprint[], vars, {
    ours: ctx.identity.legal.legalName || us(ctx),
    theirs: themLegal(ctx),
  });
  // A Gitwork URL the rebrand cannot map (the DPA's sub-processor list lives on gitwork.io) becomes a
  // gap for the business to fill, rather than a link to Gitwork's own page.
  const body = ctx.identity.isGitwork ? markdown : markdown.replace(/https?:\/\/(?:www\.)?gitwork\.[a-z.]+[^\s)]*?(?=[.,;]?(?:\s|$))/gi, ph("link"));
  return {
    title,
    body: md(preface, "", body, "", `^ This template is a starting point, not legal advice. Have it reviewed before it is signed.`),
  };
}

function sla(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Service level agreement for ${them(ctx)}`,
    body: md(
      partiesClause(ctx, "the Supplier", "the Client"),
      "## 1. What this agreement covers",
      `1.1 This agreement sets the service levels for the support and maintenance of ${ph("the system, e.g. the Client's web platform and iOS app")} (the **Service**), under the master services agreement between the parties.`,
      `1.2 It starts on ${ph("date")} and runs for 12 months, then renews for 12 months at a time unless either party gives 60 days' written notice.`,
      "",
      "## 2. Availability",
      `2.1 The Supplier targets availability of **${ph("99.9")}%** for the production Service each calendar month, measured by its external monitoring at one-minute intervals.`,
      "2.2 Availability excludes planned maintenance announced at least 48 hours in advance and carried out between 22:00 and 06:00 UK time, and the exclusions in clause 7.",
      "",
      "## 3. Support hours and contact",
      "3.1 Support hours are 09:00 to 17:30 UK time, Monday to Friday, excluding bank holidays in England.",
      `3.2 Issues are raised through ${ph("the support channel, e.g. the client portal or support@…")}. Priority 1 issues are also raised by phone on ${ph("number")}, which is answered 24 hours a day.`,
      "",
      "## 4. Priorities, response and resolution",
      "| Priority | Meaning | Response | Target resolution |",
      "|----------|------------------------------|----------|----------|",
      "| P1 Critical | The Service is down, or a core function fails for all users, or data is at risk | 30 minutes, 24/7 | 4 hours |",
      "| P2 High | A core function fails for some users, or is badly degraded, with no workaround | 2 support hours | 1 working day |",
      "| P3 Medium | A function is impaired but a workaround exists | 1 working day | 5 working days |",
      "| P4 Low | A cosmetic issue, question or request for change | 2 working days | Next planned release |",
      "",
      "4.1 **Response** means a named engineer has acknowledged the issue and started work. **Resolution** means the issue is fixed or a workaround is in place that brings it down to a lower priority.",
      "4.2 The Supplier sets the priority on the Client's description and may change it as the facts become clear, telling the Client why.",
      "",
      "## 5. Service credits",
      "5.1 If monthly availability falls below the target, the Client may claim a credit against that month's support fee:",
      "| Monthly availability | Credit |",
      "|----------------------|----------|",
      `| Below ${ph("99.9")}% | 5% |`,
      "| Below 99.5% | 10% |",
      "| Below 99.0% | 25% |",
      "",
      "5.2 Credits must be claimed in writing within 30 days of the end of the month. They are the Client's sole financial remedy for missed availability, and together are capped at 25% of the month's fee.",
      "",
      "## 6. Reporting",
      "6.1 The Supplier sends a monthly report covering availability, issues raised and resolved by priority, response times achieved, and any credits due.",
      "",
      "## 7. Exclusions",
      "7.1 Service levels do not apply to failures caused by:",
      "(a) the Client's own systems, content or changes made without the Supplier's agreement;",
      "(b) third-party services outside the Supplier's control, such as app stores, payment providers and the Client's chosen hosting where the Supplier does not manage it;",
      "(c) an event outside the Supplier's reasonable control; or",
      "(d) the Client's failure to give access or information the Supplier reasonably needs.",
      "",
      "## 8. Fees",
      `8.1 The support fee is **${ph("£0,000")}** a month plus VAT, invoiced monthly in advance and payable within ${payDays(ctx)} days. It includes ${ph("16")} hours of work a month; further work is charged at the day rate in the master services agreement.`,
      "",
      PB,
      "## Signed by the parties",
      signTwo(ctx),
      "",
      `^ This template is a starting point, not legal advice. Have it reviewed before it is signed.`,
    ),
  };
}

function termsOfBusiness(ctx: SuiteContext): SuiteDraft {
  const u = us(ctx);
  return {
    title: `${u} terms of business`,
    body: md(
      `# Terms of business`,
      `These terms apply to every quote, proposal and piece of work ${u} (**we**, **us**) does for a client (**you**), unless we have both signed a separate agreement that says otherwise. Effective ${fmtDate(ctx.date)}.`,
      "",
      "## 1. How we agree work",
      "1.1 We agree each piece of work in a quote, proposal or statement of work. It becomes binding when you accept it in writing or pay the deposit.",
      "1.2 If these terms and a quote conflict, the quote wins for that piece of work.",
      "",
      "## 2. What we do",
      "2.1 We do the work with reasonable skill and care, using suitably experienced people, and to the timeline we agreed.",
      "2.2 We tell you promptly if something puts the timeline or the budget at risk.",
      "",
      "## 3. What you do",
      "3.1 You give us the information, content, access and decisions we need, when we need them. If you are late, the timeline moves and we may charge for time lost.",
      "3.2 You make sure anything you give us is yours to use and does not infringe anyone else's rights.",
      "",
      "## 4. Fees and payment",
      `4.1 Our fees are set out in each quote. Unless the quote says otherwise, we invoice a 50% deposit on acceptance and the balance on delivery, and invoices are payable within ${payDays(ctx)} days.`,
      "4.2 Prices exclude VAT, which we add at the rate in force.",
      "4.3 If you pay late we may pause the work, and we may claim interest and compensation under the Late Payment of Commercial Debts (Interest) Act 1998.",
      "",
      "## 5. Changes",
      "5.1 Changes to agreed work are quoted separately. We start them once you have accepted that quote.",
      "",
      "## 6. Ownership",
      "6.1 Once you have paid in full, you own the work we created specifically for you.",
      "6.2 We keep our own tools, code libraries, methods and know-how that existed before the work or are not specific to you, and give you a perpetual, royalty-free licence to use them as part of what we delivered.",
      "6.3 Open-source components stay under their own licences.",
      "6.4 Unless you tell us not to, we may describe the work in our portfolio once it is public.",
      "",
      "## 7. Confidentiality and data",
      "7.1 Each of us keeps the other's confidential information confidential and uses it only for the work.",
      "7.2 Where we process personal data for you, we do so only on your instructions and under a data processing agreement.",
      "",
      "## 8. Liability",
      "8.1 Nothing in these terms limits liability for death or personal injury caused by negligence, for fraud, or for anything else that cannot be limited by law.",
      "8.2 Otherwise, neither of us is liable for indirect or consequential loss, or for loss of profit, revenue or data, and our total liability for each piece of work is limited to the fees paid for it in the 12 months before the claim.",
      "",
      "## 9. Ending the work",
      "9.1 Either of us may end a piece of work on 30 days' written notice. You pay for the work done up to the end date.",
      "9.2 Either of us may end it straight away if the other seriously breaches these terms and does not put it right within 14 days of being asked, or becomes insolvent.",
      "",
      "## 10. General",
      "10.1 Neither of us is liable for delay caused by events outside our reasonable control.",
      "10.2 These terms are governed by the law of England and Wales, and the courts of England and Wales have exclusive jurisdiction.",
      "",
      `^ ${[ctx.identity.legal.legalName, ctx.identity.legal.companyNumber ? `Company no. ${ctx.identity.legal.companyNumber}` : "", ctx.identity.legal.address].filter(Boolean).join("  ·  ")}`,
      `^ This template is a starting point, not legal advice. Have it reviewed before you rely on it.`,
    ),
  };
}

// ─────────────────────────────────────────────────────────────── People

function contractorAgreement(ctx: SuiteContext): SuiteDraft {
  const u = ctx.identity.legal.legalName || us(ctx);
  return {
    title: `Contractor agreement: ${ph("contractor name")}`,
    body: md(
      `This agreement is made on ${fmtDate(ctx.date)} between:`,
      "",
      `(a) ${u}${ctx.identity.legal.companyNumber ? `, a company registered under number ${ctx.identity.legal.companyNumber}` : ""} (the **Company**); and`,
      `(b) ${ph("contractor's company name")}, a company registered under number ${ph("number")}, whose registered office is at ${ph("address")} (the **Contractor**), acting through ${ph("individual's name")} (the **Individual**).`,
      "",
      "## 1. The services",
      `1.1 The Contractor will provide ${ph("services, e.g. senior front-end development")} (the **Services**) as described in each work order the parties agree in writing.`,
      `1.2 This agreement starts on ${ph("date")} and continues until either party ends it under clause 10.`,
      "",
      "## 2. How the services are provided",
      "2.1 The Contractor decides how, when and where it performs the Services, working to the deliverables and deadlines agreed. It is not subject to the Company's supervision, direction or control as to the manner of the work.",
      "2.2 The Contractor provides its own equipment, except where security requires the Company's systems to be used.",
      "2.3 The Contractor may send a suitably qualified substitute instead of the Individual, at its own cost, provided the Company is satisfied, acting reasonably, that the substitute has the skills required and agrees to confidentiality terms equivalent to these. The Company may refuse a substitute only on those grounds.",
      "2.4 The Company is not obliged to offer work, and the Contractor is not obliged to accept it.",
      "",
      "## 3. Status and tax",
      "3.1 The Contractor is an independent business. Nothing in this agreement makes the Contractor or the Individual an employee, worker or agent of the Company.",
      "3.2 The Contractor is responsible for all tax and National Insurance on its fees, and indemnifies the Company against any that HMRC claims from the Company in respect of the Services.",
      "3.3 Where the off-payroll working rules (Chapter 10, Part 2 ITEPA 2003) apply to the Company, it will assess the engagement and give the Contractor a status determination statement with its reasons, before the Services start and whenever the arrangement changes materially. The Contractor may dispute it in writing, and the Company will respond within 45 days.",
      "",
      "## 4. Fees",
      `4.1 The Company pays **${ph("£000")}** per ${ph("day")} plus VAT if the Contractor is VAT registered. A day is ${ph("7.5")} hours of work.`,
      `4.2 The Contractor invoices monthly in arrears, with a timesheet or a summary of the work done. The Company pays within ${payDays(ctx)} days of a valid invoice.`,
      "4.3 Expenses are paid only if agreed in writing in advance.",
      "",
      "## 5. Intellectual property",
      "5.1 Everything the Contractor creates in providing the Services belongs to the Company from creation. The Contractor assigns, with full title guarantee, all rights in it, including future copyright, and waives (and will procure the Individual waives) moral rights in it.",
      "5.2 The Contractor keeps rights in its own pre-existing tools and know-how, and grants the Company a perpetual, royalty-free licence to use any it builds into the deliverables.",
      "",
      "## 6. Confidentiality",
      "6.1 The Contractor keeps confidential all information about the Company and its clients that it learns through the Services, during this agreement and afterwards, and uses it only to provide the Services.",
      "6.2 At the end of this agreement, or whenever asked, the Contractor returns or securely deletes the Company's information and confirms in writing that it has done so.",
      "",
      "## 7. Data protection",
      "7.1 Where the Contractor processes personal data for the Company, it does so only on the Company's documented instructions, keeps it secure, does not transfer it outside the UK without consent, and helps the Company meet its obligations under UK data protection law.",
      "",
      "## 8. Insurance",
      `8.1 The Contractor holds professional indemnity insurance of at least ${ph("£1,000,000")} and public liability insurance of at least ${ph("£1,000,000")}, and provides evidence on request.`,
      "",
      "## 9. Non-solicitation",
      "9.1 For 6 months after this agreement ends, the Contractor will not provide services directly to any client of the Company it worked for under this agreement in the previous 12 months, in competition with the Company.",
      "",
      "## 10. Ending the agreement",
      `10.1 Either party may end this agreement on ${ph("2 weeks'")} written notice.`,
      "10.2 Either party may end it straight away if the other seriously breaches it, or becomes insolvent.",
      "",
      "## 11. General",
      "11.1 This agreement is the whole agreement between the parties about the Services. Changes must be in writing and signed by both.",
      "11.2 It is governed by the law of England and Wales, and the courts of England and Wales have exclusive jurisdiction.",
      "",
      PB,
      "## Signed by the parties",
      signatureTable([{ party: `For and on behalf of ${u}` }, { party: `For and on behalf of ${ph("contractor's company name")}` }]),
      "",
      `^ This template is a starting point, not legal advice. Have it reviewed, and check the engagement's IR35 status, before it is signed.`,
    ),
  };
}

function offerLetter(ctx: SuiteContext): SuiteDraft {
  const u = us(ctx);
  return {
    title: `Offer of employment: ${ph("candidate name")}`,
    body: md(
      `| ${ph("Candidate name")}<br>${ph("Address")} | Date  **${fmtDate(ctx.date)}**<br>Ref.  **${ctx.documentNumber}** |`,
      "",
      `Dear ${ph("first name")},`,
      "",
      `# An offer to join ${u}`,
      `I am delighted to offer you the role of **${ph("job title")}**. Everyone you met was impressed, and we would love you to join us. The main terms are below; your contract of employment, which you will receive before your first day, sets them out in full.`,
      "",
      "| Term | Detail |",
      "|--------------------|------------------------------|",
      `| Job title | ${ph("Job title")} |`,
      `| Reporting to | ${ph("Name, title")} |`,
      `| Start date | ${ph("date")} |`,
      `| Salary | ${ph("£00,000")} a year, paid monthly |`,
      `| Hours | ${ph("37.5")} hours a week, ${ph("Monday to Friday")} |`,
      `| Place of work | ${ph("Office, hybrid or remote")} |`,
      `| Holiday | ${ph("25")} days a year plus bank holidays |`,
      `| Pension | Workplace pension under auto-enrolment, with employer contributions of ${ph("3")}% of qualifying earnings |`,
      `| Probation | ${ph("3")} months, with one week's notice on either side |`,
      `| Notice after probation | ${ph("1 month")} on either side |`,
      "",
      "## Conditions",
      "This offer depends on:",
      "- proof of your right to work in the UK, which we check before your first day;",
      `- ${ph("two")} references we find satisfactory; and`,
      `- ${ph("any other condition, e.g. a basic DBS check, or delete this line")}.`,
      "",
      "## Next steps",
      `Please let me know by **${fmtDate(addDays(ctx.date, 7))}** whether you accept, by signing below or replying to this letter. If you have any questions at all, call me on ${ph("number")}.`,
      "",
      "I look forward to working with you.",
      "",
      "Yours sincerely,",
      "",
      "",
      `**${ctx.author.name}**`,
      `${ph("Title")}, ${u}`,
      "",
      "---",
      "#### Acceptance",
      `I accept the offer of employment with ${u} on the terms above.`,
      "",
      signatureTable([{ party: ph("Candidate name") }]),
    ),
  };
}

function letter(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Letter to ${them(ctx)}`,
    body: md(
      `| ${[`**${ctx.client ? themLegal(ctx) : ph("Recipient")}**`, ph("Address")].join("<br>")} | Date  **${fmtDate(ctx.date)}**<br>Our ref.  **${ctx.documentNumber}** |`,
      "",
      `Dear ${ph("name")},`,
      "",
      `## ${ph("Subject")}`,
      `${ph("Say why you are writing in the first sentence. Keep to one subject.")}`,
      "",
      `${ph("The detail.")}`,
      "",
      `${ph("What happens next, and what you need from them, by when.")}`,
      "",
      "Yours sincerely,",
      "",
      "",
      `**${ctx.author.name}**`,
      `${us(ctx)}`,
    ),
  };
}

// ─────────────────────────────────────────────────────────────── Delivery

function kickoffBrief(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Project brief: ${them(ctx)}`,
    accentClause: ph("the project name"),
    standfirst: "What we are building, why, for whom, by when, and how we will work together. Agreed at kickoff, and the reference we return to.",
    body: md(
      "## Why we are doing this",
      `${ph("The problem and the opportunity, in the client's words.")}`,
      "",
      "## What success looks like",
      "| Measure | Today | Target | By |",
      "|----------------------|----------|----------|----------|",
      `| ${ph("e.g. Weekly active users")} | ${ph("1,200")} | ${ph("2,000")} | ${ph("date")} |`,
      `| ${ph("Measure")} | | | |`,
      "",
      "## Who it is for",
      `- **${ph("Primary user")}**: ${ph("who they are, and the job they need done")}`,
      `- **${ph("Secondary user")}**: ${ph("who they are, and the job they need done")}`,
      "",
      "## Scope",
      "### In",
      `- ${ph("Item")}`,
      "### Out",
      `- ${ph("Item")}`,
      "",
      "## People",
      "| Name | Organisation | Role | Decides on |",
      "|------------|------------|------------|------------|",
      `| ${ph("Name")} | ${them(ctx)} | Product owner | Scope, priorities, sign-off |`,
      `| ${ph("Name")} | ${us(ctx)} | Delivery lead | Plan, team, risks |`,
      "",
      "## Timeline",
      "| Milestone | Date |",
      "|------------------------------|----------|",
      `| Kickoff | ${fmtDate(ctx.date)} |`,
      `| ${ph("Milestone")} | ${ph("date")} |`,
      `| Launch | ${ph("date")} |`,
      "",
      "## How we will work",
      `- Fortnightly sprints, each ending with a demo on ${ph("day and time")}.`,
      `- A written update every Friday, and day-to-day chat in ${ph("Slack channel")}.`,
      "- Decisions are recorded in the project's change log, with who made them and when.",
      "",
      "## Risks",
      "| Risk | Likelihood | Impact | What we will do |",
      "|----------------------|----------|----------|----------------------|",
      `| ${ph("Risk")} | ${ph("Medium")} | ${ph("High")} | ${ph("Mitigation")} |`,
      "",
      "## Open questions",
      `1. ${ph("Question, and who will answer it by when")}`,
    ),
  };
}

function statusReport(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Status report: ${them(ctx)}, ${fmtDate(ctx.date)}`,
    body: md(
      "| Overall | Scope | Timeline | Budget |",
      "|----------|----------|----------|----------|",
      `| ${ph("Green")} | ${ph("Green")} | ${ph("Amber")} | ${ph("Green")} |`,
      "",
      "## Summary",
      `${ph("Three sentences: where the project is, what changed since the last report, and the one thing the reader needs to know.")}`,
      "",
      "## Done this period",
      `- ${ph("Shipped item, linked to the release")}`,
      "",
      "## Next period",
      `- ${ph("Planned item")}`,
      "",
      "## Milestones",
      "| Milestone | Planned | Forecast | Status |",
      "|----------------------|----------|----------|----------|",
      `| ${ph("Milestone")} | ${ph("date")} | ${ph("date")} | ${ph("On track")} |`,
      "",
      "## Budget",
      "| | Days | Amount |",
      "|----------------------|-----:|-------:|",
      `| Agreed | ${ph("0")} | ${ph("£0")} |`,
      `| Used to date | ${ph("0")} | ${ph("£0")} |`,
      `| **Remaining** | **${ph("0")}** | **${ph("£0")}** |`,
      "",
      "## Risks and issues",
      "| Item | Owner | Action | Due |",
      "|----------------------|----------|----------------------|----------|",
      `| ${ph("Risk or issue")} | ${ph("Name")} | ${ph("Action")} | ${ph("date")} |`,
      "",
      "## Decisions needed",
      `> **${ph("The decision, the options, our recommendation, and the date it is needed by.")}**`,
    ),
  };
}

function meetingMinutes(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Minutes: ${ctx.client ? `${them(ctx)}, ` : ""}${fmtDate(ctx.date)}`,
    body: md(
      `# ${ph("Meeting name")}${ctx.client ? `: ${them(ctx)}` : ""}`,
      `| Date  **${fmtDate(ctx.date)}**<br>Time  **${ph("10:00 to 11:00")}**<br>Where  **${ph("Google Meet")}** | Attendees  **${ph("names, organisations")}**<br>Apologies  **${ph("names")}**<br>Minutes by  **${ctx.author.name}** |`,
      "",
      "## Agenda",
      `1. ${ph("Item")}`,
      `2. ${ph("Item")}`,
      "",
      "## Discussion",
      `### 1. ${ph("Item")}`,
      `${ph("What was discussed, in a few sentences. Record the reasoning, not a transcript.")}`,
      "",
      "## Decisions",
      `- ${ph("Decision, and who made it")}`,
      "",
      "## Actions",
      "| Action | Owner | Due |",
      "|------------------------------|----------|----------|",
      `| ${ph("Action")} | ${ph("Name")} | ${ph("date")} |`,
      "",
      `^ Next meeting: ${ph("date and time")}. Corrections to these minutes to ${ctx.author.email || ph("email")} within 5 working days.`,
    ),
  };
}

function prd(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Product requirements: ${ph("feature name")}`,
    accentClause: ph("the feature, in a few words"),
    standfirst: "What we are building and why, who it is for, what it must do, and how we will know it worked.",
    body: md(
      "| Owner | Status | Last updated |",
      "|----------|----------|----------|",
      `| ${ctx.author.name} | ${ph("Draft")} | ${fmtDate(ctx.date)} |`,
      "",
      "## Problem",
      `${ph("The user problem, with evidence: research, support tickets, analytics.")}`,
      "",
      "## Goals",
      `- ${ph("Goal, measurable")}`,
      "### Non-goals",
      `- ${ph("What this deliberately does not try to do")}`,
      "",
      "## Users and stories",
      `- As a **${ph("user")}**, I want to **${ph("action")}** so that **${ph("outcome")}**.`,
      "",
      "## Requirements",
      "| # | Requirement | Priority | Notes |",
      "|----|------------------------------|----------|----------|",
      `| R1 | ${ph("The system must…")} | Must | |`,
      `| R2 | ${ph("The system should…")} | Should | |`,
      `| R3 | ${ph("The system could…")} | Could | |`,
      "",
      "## Design",
      `${ph("Link to the designs, and the key flows in words.")}`,
      "",
      "## Success metrics",
      "| Metric | Baseline | Target | Measured by |",
      "|----------------------|----------|----------|----------|",
      `| ${ph("Metric")} | | | ${ph("Tool")} |`,
      "",
      "## Release plan",
      `${ph("Phases, feature flags, who gets it first.")}`,
      "",
      "## Open questions",
      `1. ${ph("Question, owner, due")}`,
    ),
  };
}

function techSpec(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Technical specification: ${ph("system or feature")}`,
    accentClause: ph("the system, in a few words"),
    standfirst: "How we will build it: the design, the data, the interfaces, the risks, and how it ships.",
    body: md(
      "| Author | Reviewers | Status | Last updated |",
      "|----------|----------|----------|----------|",
      `| ${ctx.author.name} | ${ph("Names")} | ${ph("In review")} | ${fmtDate(ctx.date)} |`,
      "",
      "## Context",
      `${ph("What exists today and why it needs to change. Link the PRD.")}`,
      "",
      "## Goals and non-goals",
      `- ${ph("Goal")}`,
      `- Not: ${ph("non-goal")}`,
      "",
      "## Design",
      `${ph("The architecture: components, how they talk, where it runs. A diagram if it helps.")}`,
      "",
      "### Data model",
      "| Entity | Field | Type | Notes |",
      "|----------|----------|----------|----------|",
      `| ${ph("Entity")} | ${ph("field")} | ${ph("type")} | |`,
      "",
      "### Interfaces",
      "| Method | Path | Purpose | Auth |",
      "|----------|----------------------|----------------------|----------|",
      `| ${ph("GET")} | ${ph("/api/…")} | ${ph("Purpose")} | ${ph("Session")} |`,
      "",
      "## Security and privacy",
      `- ${ph("Personal data touched, where it is stored, who can read it, how long it is kept")}`,
      `- ${ph("Threats considered and how each is handled")}`,
      "",
      "## Testing",
      `${ph("Unit, integration and end-to-end coverage, and what is tested by hand.")}`,
      "",
      "## Rollout and rollback",
      `${ph("Migrations, feature flags, monitoring, and how to undo it.")}`,
      "",
      "## Alternatives considered",
      "| Option | Why not |",
      "|----------------------|------------------------------|",
      `| ${ph("Option")} | ${ph("Reason")} |`,
      "",
      "## Risks and open questions",
      `1. ${ph("Item")}`,
    ),
  };
}

function handover(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Handover: ${them(ctx)}`,
    accentClause: ph("the project name"),
    standfirst: `Everything ${them(ctx)} needs to run, change and support what we built.`,
    body: md(
      "## What was delivered",
      `${ph("A short description of the system, and the version handed over.")}`,
      "",
      "| Item | Where |",
      "|------------------------------|------------------------------|",
      `| Source code | ${ph("repository URL")} |`,
      `| Production | ${ph("URL")} |`,
      `| Staging | ${ph("URL")} |`,
      `| Designs | ${ph("Figma link")} |`,
      `| Documentation | ${ph("link")} |`,
      "",
      "## Access",
      `> **No passwords in this document.** Credentials are shared through ${ph("the password manager")}. Each account below has been transferred to, or created for, ${them(ctx)}.`,
      "",
      "| Service | Account owner | Transferred |",
      "|----------------------|----------------------|----------|",
      `| ${ph("Hosting")} | ${ph("Name")} | ${ph("Yes, date")} |`,
      `| ${ph("Domain and DNS")} | ${ph("Name")} | ${ph("Yes, date")} |`,
      `| ${ph("App Store Connect")} | ${ph("Name")} | ${ph("Yes, date")} |`,
      "",
      "## How it is built and deployed",
      `1. ${ph("How to run it locally")}`,
      `2. ${ph("How a change reaches production")}`,
      `3. ${ph("How to roll back")}`,
      "",
      "## Monitoring and running costs",
      "| Service | What it does | Monthly cost |",
      "|----------------------|----------------------|----------:|",
      `| ${ph("Service")} | ${ph("Purpose")} | ${ph("£0")} |`,
      "",
      "## Known issues",
      `- ${ph("Issue, its impact, and the suggested fix")}`,
      "",
      "## Support after handover",
      `${ph("The warranty period, how to raise an issue, and the support agreement if there is one.")}`,
      "",
      PB,
      "## Sign-off",
      `By signing, ${them(ctx)} confirms it has received everything listed above.`,
      "",
      signTwo(ctx),
    ),
  };
}

function feedback(ctx: SuiteContext): SuiteDraft {
  return {
    title: `Project feedback: ${them(ctx)}`,
    body: md(
      `# How did we do?`,
      `#### ${them(ctx)}  ·  ${ph("project name")}`,
      `Thank you for working with ${us(ctx)}. This takes five minutes, and we read every answer. Score each line from 1 (poor) to 5 (excellent).`,
      "",
      "| | Score (1–5) | Comment |",
      "|------------------------------|----------|------------------------------|",
      "| The quality of what we delivered | | |",
      "| Delivering on time | | |",
      "| Staying within budget | | |",
      "| Communication and updates | | |",
      "| Understanding your business | | |",
      "| How easy we were to work with | | |",
      "",
      "## What went well?",
      "",
      "",
      "## What should we do differently?",
      "",
      "",
      "## How likely are you to recommend us, from 0 to 10?",
      "",
      "## May we quote you?",
      "If yes, write a sentence or two we can use on our website and in proposals, with your name and title as you would like them shown.",
      "",
      "",
      `^ Return this to ${ctx.author.email || ctx.identity.legal.email || ph("email")}. Your answers stay within ${us(ctx)}.`,
    ),
  };
}

// ─────────────────────────────────────────────────────────────── The table

export const SUITE_BUILDERS: Record<string, (ctx: SuiteContext) => SuiteDraft> = {
  proposal,
  quote,
  sow,
  "change-order": changeOrder,
  invoice: (ctx) => invoice(ctx),
  "deposit-invoice": (ctx) => invoice(ctx, { deposit: true }),
  "credit-note": creditNote,
  receipt,
  "payment-reminder": paymentReminder,
  nda: (ctx) =>
    fromBlueprint(ctx, ndaSectionBlueprints, `Mutual NDA with ${them(ctx)}`, `# Mutual non-disclosure agreement`),
  msa: (ctx) =>
    fromBlueprint(ctx, msaSectionBlueprints, `Master services agreement with ${them(ctx)}`, `# Master services agreement`),
  sla,
  dpa: (ctx) =>
    fromBlueprint(ctx, dsaSectionBlueprints, `Data processing agreement with ${them(ctx)}`, `# Data processing agreement`),
  "terms-of-business": termsOfBusiness,
  "contractor-agreement": contractorAgreement,
  "offer-letter": offerLetter,
  letter,
  "kickoff-brief": kickoffBrief,
  "status-report": statusReport,
  "meeting-minutes": meetingMinutes,
  prd,
  "tech-spec": techSpec,
  handover,
  feedback,
};
