#!/usr/bin/env node
/**
 * Writes the Docs demo's Press documents (§367) to `public/demo/press/<id>.docx`, from the
 * fixtures in `src/lib/demo/demo-press.ts`, with the real business-suite builder (§337).
 *
 *   npx tsx scripts/build-demo-press.ts
 *
 * Run it when a fixture or a suite template changes; commit what it writes. The demo is mock and
 * never reaches a server module, so the files are made here rather than on request.
 *
 * The embedded fonts are taken out again: they are about 200KB of every file, and the browser
 * viewer draws the same families from the web. A file downloaded from the demo opens in Word with
 * its substitutes, which is acceptable for an example.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { buildSuiteDocument, draftSuiteDocument } from "../src/server/documents/press-suite/build";
import type { SuiteContext } from "../src/server/documents/press-suite/context";
import type { SuiteDraft } from "../src/server/documents/press-suite/templates";
import { workspaceIdentity } from "../src/lib/workspace-identity";
import { DEMO_PRESS_AUTHOR, DEMO_PRESS_DOCS, DEMO_PRESS_ISSUER, type DemoPressDoc } from "../src/lib/demo/demo-press";

const OUT_DIR = join(process.cwd(), "public", "demo", "press");

/**
 * What the writer would have typed over the template's `[placeholders]`, in order: each pair
 * replaces the first placeholder still matching, so a repeated one (`[Name]`) takes the next value.
 * Bank details are left as placeholders on purpose (see `demo-press.ts`). A pair that matches
 * nothing stops the build, so a reworded template is noticed rather than shipped half filled.
 */
const FILLS: Record<string, [string, string][]> = {
  "press-proposal": [
    ["[the outcome, in a few words]", "a course app learners finish"],
    [
      "[Two or three sentences a busy reader can stop after: the problem, what we will do about it, and what it changes for the business.]",
      "Learners start Cadenza courses on their phones and finish fewer than a third of them. We would rebuild the mobile course player around short lessons, offline progress and reminders that respect the learner's time, so more of them reach the end and renew.",
    ],
    ["[The product or outcome]", "A rebuilt mobile course player"],
    ["[12 weeks from kickoff]", "12 weeks from kickoff"],
    ["[£0,000 + VAT]", "£48,750 + VAT"],
    [
      "[The situation in the client's own words: what works, what does not, and what it costs them today. Use numbers they gave you.]",
      "Your courses are well reviewed and your web player works. On mobile, 31% of learners who start a course finish it, against 58% on the web. Most drop off in the first week, when lessons are long and progress is lost without a signal.",
    ],
    [
      "[The approach in plain terms. One paragraph per idea; no more than four.]",
      "We would split lessons into pieces of five minutes or less, so a course fits into a commute. Progress is kept on the device and synced when the learner is back online, so nothing is lost on a train.\n\nReminders are set by the learner, not by us, and stop when they ask. We measure completion every fortnight and show you the numbers as we go.",
    ],
    ["[Deliverable]", "The mobile course player for iOS and Android"],
    ["[Deliverable]", "Offline lessons and progress sync"],
    ["[Deliverable]", "Learner-set reminders and a completion dashboard for your team"],
    ["[What a reader might assume is included but is not]", "Rewriting course content, which stays with your authors"],
    ["[Workshops, research and a plan everyone signs off]", "Interviews with ten learners and a plan everyone signs off"],
    ["[2 weeks]", "2 weeks"],
    ["[Flows and screens, tested with real users]", "Lesson and progress screens, tested with learners"],
    ["[3 weeks]", "3 weeks"],
    ["[Fortnightly releases you can try]", "Fortnightly releases to your test group"],
    ["[6 weeks]", "6 weeks"],
    ["[Go live, hand over, and support]", "Store release, handover and a month of support"],
    ["[1 week]", "1 week"],
    ["[Name]", "Alex Rivera"],
    ["[Name]", "Alex Rivera"],
    ["[Lead developer]", "Lead developer"],
    ["[Full time]", "Full time"],
    ["[Name]", "Marco Bianchi"],
    ["[Designer]", "Product designer"],
    ["[Three days a week]", "Three days a week"],
    ["[10]", "10"],
    ["[£0,000]", "£6,500"],
    ["[60]", "60"],
    ["[£0,000]", "£39,000"],
    ["[5]", "5"],
    ["[£0,000]", "£3,250"],
    ["[£0,000]", "£48,750"],
    [
      "[Two or three reasons that are true, specific and checkable: similar work, the team, how we de-risk delivery.]",
      "We built your component library, so the player starts from parts your team already knows. You see working software every two weeks, and the plan is checked against completion figures, not against our own estimate.",
    ],
  ],
  "press-quote": [
    [
      "[What this price depends on: content supplied by you, one round of revisions, access to your systems by a date]",
      "Access to your booking provider's sandbox by 9 December 2026, and one round of revisions",
    ],
  ],
  "press-invoice-due": [["[PO number]", "NW-PO-2291"]],
  "press-invoice-overdue": [["[PO number]", "FN-0412"]],
  "press-invoice-paid": [["[PO number]", "CAD-PO-118"]],
};

function fill(id: string, draft: SuiteDraft): SuiteDraft {
  let { accentClause, standfirst, body } = draft;
  for (const [from, to] of FILLS[id] ?? []) {
    if (accentClause?.includes(from)) accentClause = accentClause.replace(from, to);
    else if (standfirst?.includes(from)) standfirst = standfirst.replace(from, to);
    else if (body.includes(from)) body = body.replace(from, to);
    else throw new Error(`${id}: nothing left to fill with "${from}". Has the template changed?`);
  }
  return { ...draft, accentClause, standfirst, body };
}

export function demoPressContext(doc: DemoPressDoc): SuiteContext {
  return {
    identity: workspaceIdentity({
      slug: DEMO_PRESS_ISSUER.slug,
      name: DEMO_PRESS_ISSUER.name,
      branding: { companyName: DEMO_PRESS_ISSUER.name, legal: { ...DEMO_PRESS_ISSUER.legal } },
    }),
    client: doc.client,
    documentNumber: doc.documentNumber,
    date: new Date(doc.issuedOn),
    author: { ...DEMO_PRESS_AUTHOR },
    money: doc.money,
  };
}

/** Take the embedded font parts out of a .docx, leaving a file every reader still opens. */
export function stripEmbeddedFonts(docx: Uint8Array): Uint8Array {
  const zip = unzipSync(docx);
  for (const name of Object.keys(zip)) if (name.startsWith("word/fonts/")) delete zip[name];
  const edit = (path: string, fn: (xml: string) => string) => {
    if (zip[path]) zip[path] = strToU8(fn(strFromU8(zip[path])));
  };
  edit("word/fontTable.xml", (xml) => xml.replace(/<w:embed(?:Regular|Bold|Italic|BoldItalic)\b[^>]*\/>/g, ""));
  edit("word/settings.xml", (xml) => xml.replace("<w:embedTrueTypeFonts/>", ""));
  edit("word/_rels/document.xml.rels", (xml) => xml.replace(/<Relationship Id="rIdFont\d+"[^>]*\/>/g, ""));
  edit("[Content_Types].xml", (xml) => xml.replace(/<Default Extension="odttf"[^>]*\/>/, ""));
  return zipSync(zip, { level: 9 });
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const doc of DEMO_PRESS_DOCS) {
    const ctx = demoPressContext(doc);
    const draft = draftSuiteDocument(doc.template, ctx);
    if (draft.title !== doc.title) throw new Error(`${doc.id}: the suite calls it "${draft.title}", the fixture "${doc.title}".`);
    const bytes = stripEmbeddedFonts(await buildSuiteDocument(doc.template, ctx, fill(doc.id, draft)));
    writeFileSync(join(OUT_DIR, `${doc.id}.docx`), bytes);
    console.log(`${doc.id}.docx  ${(bytes.length / 1024).toFixed(0)}KB`);
  }
}

if (process.argv[1]?.endsWith("build-demo-press.ts")) void main();
