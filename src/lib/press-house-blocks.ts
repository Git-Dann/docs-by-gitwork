/**
 * Insert → House blocks (§344): the Gitwork design system's components, ready to drop into a Press
 * document at the cursor. Each is HTML the editor's paste parser turns into styled Word runs, so it
 * stays an ordinary, editable part of the .docx afterwards.
 *
 * Taken from the design system artifact: Fraunces bold headings with one bold italic accent phrase
 * in signal purple; Inter body; JetBrains Mono eyebrows, uppercase and tracked; Playfair Display
 * italic step numerals; → bullets in signal; totals "excluding VAT". Every figure and quote is a
 * `[bracketed]` placeholder: nothing here is a number or a person we hold (house rule: no invented
 * metrics, and `[` is what the style check looks for before a document goes out).
 */

const SIGNAL = "#6B52FF";
const INK = "#0C0C18";
const MUTED = "#5A5648";

const eyebrow = (text: string) =>
  `<p style="font-family:'JetBrains Mono';font-size:8pt;color:${SIGNAL};letter-spacing:0.2em"><strong>${text.toUpperCase()}</strong></p>`;
const body = (text: string) => `<p style="font-family:Inter;font-size:10.5pt;color:${INK}">${text}</p>`;
const cell = (inner: string, width: string, align = "left") =>
  `<td style="width:${width};vertical-align:top;text-align:${align};border:none">${inner}</td>`;

export type PressHouseBlock = "heading" | "stats" | "steps" | "quote" | "arrows" | "totals";

export const PRESS_HOUSE_BLOCKS: { value: PressHouseBlock; label: string; icon: string }[] = [
  { value: "heading", label: "House: eyebrow and heading", icon: "format_paragraph" },
  { value: "stats", label: "House: three figures", icon: "view_column" },
  { value: "steps", label: "House: steps i. to iv.", icon: "format_list_numbered" },
  { value: "quote", label: "House: pull quote", icon: "format_quote" },
  { value: "arrows", label: "House: arrow list", icon: "navigate_next" },
  { value: "totals", label: "House: price table", icon: "table_rows" },
];

export function houseBlockHtml(block: PressHouseBlock): string {
  switch (block) {
    case "heading":
      return (
        eyebrow("[Section label]") +
        `<h2 style="font-family:Fraunces;font-size:24pt;color:${INK}"><strong>[Say the point plainly,] <em style="color:${SIGNAL}">[then the accent]</em></strong></h2>` +
        `<p style="font-family:Inter;font-size:13pt;color:${MUTED}">[One or two sentences that set up the section.]</p>`
      );
    case "stats": {
      const stat = () =>
        `<p style="font-family:Fraunces;font-size:36pt;color:${INK}"><strong>[0]</strong></p>` +
        `<p style="font-family:'JetBrains Mono';font-size:8pt;color:${MUTED};letter-spacing:0.2em">[WHAT IT COUNTS, AND WHERE IT IS FROM]</p>`;
      return `<table style="width:100%;border-collapse:collapse"><tr>${cell(stat(), "33%")}${cell(stat(), "33%")}${cell(stat(), "34%")}</tr></table><p></p>`;
    }
    case "steps": {
      const step = (n: string) =>
        `<p><span style="font-family:'Playfair Display';font-size:20pt;color:${SIGNAL}"><em>${n}</em></span>&nbsp;&nbsp;<span style="font-family:Inter;font-size:11pt;color:${INK}"><strong>[Step]</strong></span></p>` +
        body("[What happens, who does it, and what the client gets at the end of it.]");
      return ["i.", "ii.", "iii.", "iv."].map(step).join("");
    }
    case "quote":
      return (
        `<p style="font-family:Fraunces;font-size:20pt;color:${INK}"><em>“[The client’s own words, quoted exactly.]”</em></p>` +
        `<p style="font-family:'JetBrains Mono';font-size:8pt;color:${MUTED};letter-spacing:0.2em">[NAME, ROLE, COMPANY]</p>`
      );
    case "arrows":
      return ["[First point]", "[Second point]", "[Third point]"]
        .map((t) => `<p style="font-family:Inter;font-size:10.5pt;color:${INK}"><span style="color:${SIGNAL}">→</span>&nbsp;&nbsp;${t}</p>`)
        .join("");
    case "totals": {
      const head = (t: string, align = "left") =>
        `<td style="text-align:${align};border:none;border-bottom:1px solid #D9D5CC"><span style="font-family:'JetBrains Mono';font-size:8pt;color:${MUTED};letter-spacing:0.2em"><strong>${t}</strong></span></td>`;
      const row = (a: string, b: string, strong = false) => {
        const w = (t: string) => (strong ? `<strong>${t}</strong>` : t);
        const top = strong ? `border-top:2px solid ${INK}` : "border-bottom:1px solid #D9D5CC";
        return `<tr><td style="border:none;${top}"><span style="font-family:Inter;font-size:10pt">${w(a)}</span></td><td style="text-align:right;border:none;${top}"><span style="font-family:Inter;font-size:10pt">${w(b)}</span></td></tr>`;
      };
      return (
        `<table style="width:100%;border-collapse:collapse"><tr>${head("ITEM")}${head("PRICE", "right")}</tr>` +
        row("[What is included]", "[£0]") +
        row("[What is included]", "[£0]") +
        row("Total, excluding VAT", "[£0]", true) +
        `</table><p></p>`
      );
    }
  }
}
