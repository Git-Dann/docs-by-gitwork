#!/usr/bin/env node
/**
 * audit-ui-standards.mjs — static gate for the field + layout standards in
 * `DESIGN.md` and `docs/mobile-playbook.md`.
 *
 * WHY THIS EXISTS ALONGSIDE `audit-clipping.mjs`
 * ----------------------------------------------
 * The clipping audit drives a real page in Chromium, which makes it the better
 * detector — but it can only see pages it can reach, and every `/app` page is
 * auth-gated with no staging environment (see `docs/mobile-playbook.md` §3a).
 * So the defects Dan keeps finding by hand — a value tucked under a select's
 * chevron, copy jammed against the top edge of a textarea, a fixed pixel width
 * that pushes a phone sideways — have no gate at all on the pages where most of
 * them live.
 *
 * This script reads the SOURCE instead, so it covers every screen including the
 * gated ones, and runs with no browser and no server. It is deliberately narrow:
 * every rule below is a defect that has actually shipped in this repo at least
 * once, and each one is written to fire only when the markup can't be correct.
 *
 * Usage:
 *   node scripts/audit-ui-standards.mjs            # audit src/**, exit 1 on any error
 *   npm run audit:ui
 *   npm run audit:ui -- --warn-only                # report, always exit 0
 *   npm run audit:ui -- --self-test                # prove each rule still fires
 *   npm run audit:ui -- --rule=SELECT-CHEVRON      # run one rule
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const WARN_ONLY = argv.includes("--warn-only");
const SELF_TEST = argv.includes("--self-test");
const ONLY_RULE = argv.find((a) => a.startsWith("--rule="))?.slice("--rule=".length) ?? null;

/* ── Tailwind spacing → px, for the padding rules ─────────────────────────── */

const STEP_PX = {
  "0": 0, px: 1, "0.5": 2, "1": 4, "1.5": 6, "2": 8, "2.5": 10, "3": 12,
  "3.5": 14, "4": 16, "5": 20, "6": 24, "7": 28, "8": 32, "9": 36, "10": 40,
  "11": 44, "12": 48, "14": 56, "16": 64, "20": 80, "24": 96,
};

/** Resolve a Tailwind spacing token (`3`, `2.5`, `px`, `[18px]`) to px, or null. */
function spacingPx(token) {
  if (token in STEP_PX) return STEP_PX[token];
  const arb = /^\[(\d+(?:\.\d+)?)(px|rem)]$/.exec(token);
  if (arb) return arb[2] === "rem" ? Number(arb[1]) * 16 : Number(arb[1]);
  return null;
}

/**
 * Largest padding applied on one edge by a class string. Checks the specific
 * edge, then the axis, then the all-sides shorthand — the same precedence
 * Tailwind resolves them in when they don't collide.
 */
function paddingPx(classes, edge) {
  const axis = edge === "l" || edge === "r" ? "x" : "y";
  for (const prefix of [`p${edge}`, `p${axis}`, "p"]) {
    // Only unprefixed utilities — a `sm:px-3` says nothing about the base width.
    const re = new RegExp(`(?:^|\\s)${prefix}-(\\[[^\\]]+]|[\\d.]+|px)(?=\\s|$)`, "g");
    let best = null;
    let m;
    while ((m = re.exec(classes))) {
      const px = spacingPx(m[1]);
      if (px !== null && (best === null || px > best)) best = px;
    }
    if (best !== null) return best;
  }
  return null;
}

/* ── JSX scanning ─────────────────────────────────────────────────────────── */

/**
 * Blank out comments, preserving offsets so reported line numbers stay true.
 * Without this a prose mention of `<select>` in a comment reads as markup — the
 * comment in pulse-new-scan-form.tsx explaining why it avoids a native select
 * was the first thing this audit "found".
 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, p1) => p1 + " ".repeat(m.length - p1.length));
}

/**
 * Every opening tag for `name`, spanning newlines. Walks forward from the tag
 * name balancing braces and quotes so a `>` inside an arrow function or a
 * string doesn't end the tag early.
 */
function openingTags(src, name) {
  const out = [];
  const re = new RegExp(`<${name}(?=[\\s/>])`, "g");
  let m;
  while ((m = re.exec(src))) {
    let i = m.index + name.length + 1;
    let depth = 0;
    let quote = null;
    while (i < src.length) {
      const c = src[i];
      if (quote) {
        if (c === quote && src[i - 1] !== "\\") quote = null;
      } else if (c === '"' || c === "'" || c === "`") {
        quote = c;
      } else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
      i++;
    }
    out.push({ index: m.index, text: src.slice(m.index, i + 1) });
  }
  return out;
}

/** File-level `const NAME = "…"` / `= \`…\`` string constants, for className indirection. */
function localStringConsts(src) {
  const map = new Map();
  const re = /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*([^;]+);/g;
  let m;
  while ((m = re.exec(src))) {
    const literals = [...m[2].matchAll(/["'`]([^"'`]*)["'`]/g)].map((x) => x[1]);
    if (literals.length) map.set(m[1], literals.join(" "));
  }
  return map;
}

/**
 * The class string a tag effectively carries. Takes every string literal in the
 * `className` expression (so `cn("a", cond && "b")` and template literals both
 * contribute) and inlines any local constant referenced by name.
 *
 * Union-of-branches on purpose: for these rules a class present on any branch
 * means the author thought about it, and a rule that fires on one arm of a
 * ternary would be noise.
 */
function classNameOf(tagText, consts) {
  const at = tagText.indexOf("className");
  if (at === -1) return { classes: "", found: false };
  const after = tagText.slice(at + "className".length).replace(/^\s*=\s*/, "");

  // A plain `className="a b"` is already the class list; a `className={…}`
  // expression needs its string literals pulled out and its identifiers resolved.
  let expr = null;
  let parts = [];
  if (after.startsWith("{")) {
    let depth = 0;
    let i = 0;
    let quote = null;
    for (; i < after.length; i++) {
      const c = after[i];
      if (quote) {
        if (c === quote && after[i - 1] !== "\\") quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) break;
    }
    expr = after.slice(1, i);
    parts = [...expr.matchAll(/["'`]([^"'`]*)["'`]/g)].map((x) => x[1]);
  } else {
    const q = after[0];
    if (q === '"' || q === "'") parts = [after.slice(1, after.indexOf(q, 1))];
  }

  if (expr !== null) {
    for (const [name, value] of consts) {
      if (new RegExp(`\\b${name}\\b`).test(expr)) parts.push(value);
    }
  }
  return { classes: ` ${parts.join(" ")} `.replace(/\s+/g, " "), found: true };
}

const lineOf = (src, index) => src.slice(0, index).split("\n").length;

/* ── The rules ────────────────────────────────────────────────────────────── */

/**
 * Field classes whose padding + chevron are guaranteed by `globals.css`.
 * `app-input` is included because `select.app-input` is a real selector there
 * (it sets appearance:none, the chevron image and padding-right: 38px).
 */
const CSS_SELECT_CLASSES = /\b(app-select|app-select-compact|app-input|app-input-compact|proposal-field-compact|proposal-form-theme)\b/;
const CSS_FIELD_CLASSES = /\b(app-input|app-input-compact|app-select|app-select-compact|app-textarea|proposal-field-compact|proposal-form-theme)\b/;

/** Text-ish inputs only — a checkbox/radio/range/color has no text box to pad. */
const NON_TEXT_INPUT = /type=\s*["'](checkbox|radio|range|file|color|hidden|submit|button|image|reset)["']/;

/**
 * A word in the returned object that tells the reader this was a failure. Matched against
 * the whole literal, not just its top-level keys: `collectorError`, a nested
 * `diagnostics: { errors }` and a `summary: "Synthesis unavailable"` all speak.
 */
const SAYS_IT_FAILED =
  /error|\bok\b|status|outcome|unreadable|fail|reason|\bwhy\b|fellBack|skipped|configured|degraded|unavailable|diagnostics|warning/i;

/**
 * Catches that return an ordinary answer because the thing really did succeed.
 * ⚠️ An entry must say why the return is HONEST, not what the function does. Keyed on the
 * start of the returned literal rather than a line number, so it does not rot on an edit.
 */
const SILENT_CATCH_EXEMPT = [
  {
    file: "src/server/staff.ts",
    returns: "{ recordId: raced }",
    why: "Not a failure: a second click raced this one and won on the memberId unique index. The record exists, and this hands back the one the other request made.",
  },
  {
    file: "src/server/avatar-response.ts",
    returns: "{ mime, body }",
    why: "Not a failure the caller must know about: an image sharp cannot resize is served as STORED, so the viewer gets the real photo rather than a placeholder. Returning the original bytes is the honest answer.",
  },
  {
    file: "src/server/wiki-monitors/http.ts",
    returns: "{}",
    why: "Corrupt stored headers are logged above this line, and probing without them makes the monitor fail its own check, so the operator is told loudly. The signature promises a plain record and never throws.",
  },
  {
    file: "src/server/study-agents/researcher.ts",
    returns: "{ followUps: [] }",
    why: "The model is asked for 0 or 1 follow-up question, so none is a real answer. 'No follow-up' and 'could not read one' lead to the same next step by design, and neither is stored.",
  },
];

/** Index of the `}` closing the `{` at `open`, or -1. */
function matchBrace(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const RULES = [
  {
    id: "SELECT-CHEVRON",
    title: "<select> without the house chevron treatment",
    why:
      "A native <select> paints the OS chevron INSIDE the box with no reserved " +
      "padding, so a long value runs underneath it (this is the Deck bug in " +
      "CLAUDE.md §30). Add `app-select` / `app-select-compact`, or " +
      "`app-select-chevron` plus `pr-6`.",
    run(file, src, consts, report) {
      for (const tag of openingTags(src, "select")) {
        const { classes } = classNameOf(tag.text, consts);
        if (CSS_SELECT_CLASSES.test(classes)) continue;
        if (/\bapp-select-chevron\b/.test(classes)) continue;
        // An explicitly reset select drawing its own arrow is the author's call.
        if (/\bappearance-none\b/.test(classes)) continue;
        report(file, lineOf(src, tag.index), classes.trim() || "(no className)");
      }
    },
  },
  {
    id: "SELECT-PAD",
    title: "<select> chevron with too little right padding",
    why:
      "`app-select-chevron` draws the arrow from 7px to 20px in from the right " +
      "edge, so the value needs pr-6 (24px) or more to clear it. Anything less " +
      "and the text sits under the chevron.",
    run(file, src, consts, report) {
      for (const tag of openingTags(src, "select")) {
        const { classes } = classNameOf(tag.text, consts);
        const drawsOwnChevron = /\bapp-select-chevron\b/.test(classes);
        if (!drawsOwnChevron) continue; // app-select* set padding-right in CSS
        const pr = paddingPx(classes, "r");
        if (pr === null) {
          report(file, lineOf(src, tag.index), "app-select-chevron with no pr-* at all");
        } else if (pr < 24) {
          report(file, lineOf(src, tag.index), `app-select-chevron with only ${pr}px right padding (needs 24px)`);
        }
      }
    },
  },
  {
    id: "TEXTAREA-PAD",
    title: "<textarea> with no vertical padding",
    why:
      "A textarea is multi-line: with horizontal padding only, the first line " +
      "sits flush against the top border. `globals.css` guards the app-* field " +
      "classes; a hand-rolled one needs its own py-*.",
    run(file, src, consts, report) {
      for (const tag of openingTags(src, "textarea")) {
        const { classes, found } = classNameOf(tag.text, consts);
        if (!found) continue; // unstyled or style={{…}} — out of scope
        if (CSS_FIELD_CLASSES.test(classes)) continue;
        if (/\bstyle=/.test(tag.text)) continue; // inline padding is opaque here
        const py = paddingPx(classes, "t");
        const px = paddingPx(classes, "l");
        if (py === null && px !== null) {
          report(file, lineOf(src, tag.index), `${px}px horizontal padding but no vertical padding`);
        } else if (py === 0) {
          report(file, lineOf(src, tag.index), "vertical padding explicitly zeroed");
        }
      }
    },
  },
  {
    id: "INPUT-PAD",
    title: "text input with no horizontal padding",
    why:
      "Text sits flush against the border, which is the single most common " +
      "'padding in the text boxes' complaint. Use `app-input` or give it px-3.",
    run(file, src, consts, report) {
      for (const tag of openingTags(src, "input")) {
        if (NON_TEXT_INPUT.test(tag.text)) continue;
        const { classes, found } = classNameOf(tag.text, consts);
        if (!found) continue;
        if (CSS_FIELD_CLASSES.test(classes)) continue;
        if (/\bstyle=/.test(tag.text)) continue;
        // A borderless input inside an already-padded shell is a real pattern
        // (search rows, inline table cells) — only flag one drawing its own box.
        // `border-0` is explicitly the borderless case, so it must not count.
        if (/\bborder-0\b/.test(classes)) continue;
        if (!/\bborder\b|\bborder-\[|\brounded/.test(classes)) continue;
        const px = paddingPx(classes, "l");
        if (px === null || px === 0) {
          report(file, lineOf(src, tag.index), classes.trim().slice(0, 90) || "(empty className)");
        }
      }
    },
  },
  {
    id: "FIXED-WIDTH",
    title: "unprefixed fixed width wider than a phone",
    why:
      "An unprefixed `w-[420px]` / `min-w-[400px]` is applied at every width, so " +
      "it pushes the page sideways on a 390px phone — the PAGE-X defect from " +
      "docs/mobile-playbook.md. Make it responsive (`sm:w-[420px]`) or cap it " +
      "with max-w-full.",
    run(file, src, consts, report) {
      // 380px: narrower than the 390px iPhone viewport minus the shell's px-6.
      // The lookbehind keeps `sm:w-[…]` (responsive, fine) and `max-w-[…]`
      // (a cap, not a floor) out, while still catching a bare `min-w-[…]`.
      const re = /(?<![:\w-])(min-w|w)-\[(\d+)px]/g;
      const lines = src.split("\n");
      let m;
      while ((m = re.exec(src))) {
        const px = Number(m[2]);
        if (px < 380) continue;
        const line = lineOf(src, m.index);
        const lineText = lines[line - 1] ?? "";
        // Three legitimate ways a fixed width is already safe on a phone:
        //  1. capped on the same element (`max-w-[94vw]`, `max-w-full`, w-full);
        //  2. inside a horizontal scroller — the correct pattern for wide
        //     tables and matrices per the playbook, so the floor is reachable;
        //  3. desktop-only markup (`hidden … lg:block`) that a phone never renders.
        if (/max-w-|w-full/.test(lineText)) continue;
        if (/\bhidden\b[^"'`]*\b(sm|md|lg|xl):(block|flex|grid|table)\b/.test(lineText)) continue;
        const before = src.slice(Math.max(0, m.index - 400), m.index);
        if (/overflow-x-auto|overflow-auto|overflow-x-scroll/.test(before)) continue;
        report(file, line, `${m[0]} with no responsive prefix, cap, or scroll container`);
      }
    },
  },
  {
    id: "TABLE-SCROLL",
    title: "un-shrinkable <table> with no scrollable wrapper",
    why:
      "Tables do not reflow — they scroll (docs/mobile-playbook.md §2). This " +
      "fires only when the table CANNOT shrink (a px `min-w`, fixed-px <col> " +
      "widths, or nowrap cells) and nothing above it scrolls. `overflow-hidden` " +
      "is not a scroller — it clips the overflow away unreachably.",
    run(file, src, consts, report, ctx) {
      for (const tag of openingTags(src, "table")) {
        const end = src.indexOf("</table>", tag.index);
        const body = src.slice(tag.index, end === -1 ? src.length : end);
        const { classes } = classNameOf(tag.text, consts);

        // Can this table shrink to a phone? A percentage colgroup or a plain
        // `w-full` table reflows; a px floor or a nowrap cell cannot.
        const pxFloor = /(?<![:\w-])min-w-\[(\d+)px]/.exec(classes);
        const fixedCols = /<col\b[^>]*\bw-\[\d+px]/.test(body);
        const nowrapCells = /<t[dh]\b[^>]*whitespace-nowrap/.test(body);
        const reason = pxFloor
          ? `min-w-[${pxFloor[1]}px]`
          : fixedCols
            ? "fixed-px <col> widths"
            : nowrapCells
              ? "whitespace-nowrap cells"
              : null;
        if (!reason) continue;

        // A scroller may be a Tailwind utility on an ancestor, or a CSS class
        // that declares overflow itself (e.g. `.endpoint-body` on /api-docs).
        const before = src.slice(Math.max(0, tag.index - 600), tag.index);
        if (/overflow-x-auto|overflow-auto|overflow-x-scroll|overflowX/.test(before)) continue;
        if ((ctx?.cssScrollers ?? []).some((cls) => before.includes(cls))) continue;

        report(file, lineOf(src, tag.index), `${reason}, no scrollable ancestor`);
      }
    },
  },
  {
    id: "MODEL-LITERAL",
    title: "hardcoded model id in server code",
    why:
      "CLAUDE.md §8 and the in-app handbook both say the fallback models live in " +
      "exactly one place — `DEFAULT_MODELS` in `src/server/ai-provider.ts`. A " +
      "duplicated `?? \"claude-sonnet-5\"` silently keeps the old default when " +
      "that table is bumped, so a workspace pays for the wrong model. Import " +
      "`DEFAULT_MODELS` instead.",
    // Server + API only, and skipping the places a model-shaped string is data
    // rather than a call target: `ai-provider.ts` owns the table, `ai-pricing.ts`
    // is a per-model rate card, `settings/models` enumerates each provider's
    // catalogue (its `gpt-4` is a prefix filter), Pulse's checks sniff for these
    // names in scanned HTML, and the starters catalog uses `claude-*` slugs as
    // tags and build refs. Tests are skipped too: a model id there is a fixture (the pricing
    // tests need a real one to look up its rate), not a call target.
    files: (rel) =>
      /^src\/(server|app\/api)\//.test(rel) &&
      !/ai-provider\.ts$|ai-pricing\.ts$|api\/settings\/models\/|pulse-checks\/|starters-catalog\.ts$|handbook|__tests__\/|\.test\.tsx?$/.test(rel),
    run(file, src, consts, report) {
      // Real model-id shapes only. `claude-` must be followed by a family name
      // or a version digit, so product slugs like "claude-design-2-0" and
      // crawler names like "claude-web" don't read as models.
      const re = /"(claude-(?:opus|sonnet|haiku|fable|instant|\d)[a-z0-9.-]*|gpt-4o[a-z0-9.-]*|gpt-[45][a-z0-9.-]*|gemini-\d[a-z0-9.-]*|llama\d[a-z0-9.-]*)"/g;
      let m;
      while ((m = re.exec(src))) {
        report(file, lineOf(src, m.index), `"${m[1]}" — use DEFAULT_MODELS instead`);
      }
    },
  },
  {
    id: "WEAK-PRIVILEGE",
    title: "requireAuthedUserOrDefault used to prove a privilege",
    why:
      "`requireAuthedUserOrDefault` falls back to the DEFAULT WORKSPACE OWNER when no " +
      "per-user identity resolves, and that owner is a Super Admin — so proving a role " +
      "from its result PASSES for an identity-less caller instead of returning 401. Its " +
      "own docstring forbids exactly this ('Do NOT use where a specific privilege must " +
      "be proven'). Use `requireAuthedUser`, which throws 401 with no identity, then " +
      "assert. A real defect, found in api/dev/sync-bigwedge-status in July 2026.",
    run(file, src, consts, report) {
      const decl = /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+requireAuthedUserOrDefault\s*\(/g;
      let m;
      while ((m = decl.exec(src))) {
        const v = m[1];
        const proves = new RegExp(
          "isAtLeast\\(\\s*" + v + "\\.role" +
            "|assertSuperAdmin\\(\\s*" + v + "\\b" +
            "|assertAtLeastAdmin\\(\\s*" + v + "\\b" +
            "|assertCan\\(\\s*[A-Za-z_$][\\w$]*\\s*,\\s*" + v + "\\b",
        );
        if (proves.test(src)) {
          report(file, lineOf(src, m.index), '"' + v + '" comes from requireAuthedUserOrDefault and is used to prove a role');
        }
      }
    },
  },
  {
    id: "ROBOTS-DISALLOW-ALL",
    title: "robots route disallowing the whole site",
    why:
      "A bare `disallow: \"/\"` de-indexes the entire origin, and it also flips Pulse's " +
      "`aeo_ai_crawlers_allowed` from PASS to WARN because every AI crawler then counts " +
      "as fully blocked. Use path-scoped entries and keep `allow: \"/\"` as the base " +
      "rule. One character between 'tidy crawl rules' and 'invisible to search'.",
    run(file, src, consts, report) {
      if (!/MetadataRoute\.Robots/.test(src)) return;
      const re = /disallow\s*:\s*(?:"\/"|'\/'|\[\s*(?:"\/"|'\/')\s*,?\s*\])/g;
      let m;
      while ((m = re.exec(src))) {
        report(file, lineOf(src, m.index), 'disallow: "/" blocks the entire site');
      }
    },
  },
  {
    id: "UNDEFINED-CLASS",
    title: "house class name that globals.css does not define",
    why:
      "A misspelt or invented class is the one UI defect NOTHING else catches: `tsc`, " +
      "`eslint` and `vitest` never see class strings, and the clipping audit needs a " +
      "reachable page. It shipped exactly this way — DESIGN.md documented `button-primary` " +
      "while the implementation was `app-button app-button-primary`, so every button in the " +
      "Provenance register rendered with no background, no border, no padding, and icons " +
      "stacked above their labels, because the missing base class is what supplies " +
      "`inline-flex`. Scoped to our own `app-*` / `widget-*` / `button-*` prefixes so " +
      "Tailwind utilities are never flagged.",
    run(file, src, consts, report, ctx) {
      const re = /className=(?:"([^"]*)"|\{`([^`]*)`\})/g;
      let m;
      while ((m = re.exec(src))) {
        const raw = m[1] ?? m[2] ?? "";
        for (const cls of raw.split(/\s+/)) {
          // Template holes and conditional fragments leave stray tokens; skip anything
          // that is not a plain class token.
          if (!/^(app|widget|button)-[a-z0-9-]+$/.test(cls)) continue;
          if (ctx.definedClasses.has(cls)) continue;
          report(file, lineOf(src, m.index), `"${cls}" is not defined in globals.css`);
        }
      }
    },
  },
  {
    id: "BUTTON-NO-BASE",
    title: "app-button variant with no `app-button` base class",
    why:
      "The sibling of UNDEFINED-CLASS, and it catches what that rule cannot: every class " +
      "here EXISTS, so nothing flags it. `.app-button-secondary` supplies only colour — " +
      "`inline-flex`, the border, the font weight and (via a size class) the height, " +
      "padding and radius all come from `.app-button` plus `.app-button-{xs,sm,md,lg}`. " +
      "A variant on its own therefore renders a 16px-tall, square, unpadded control that " +
      "looks almost right in a screenshot and is an unusable touch target. Shipped twice: " +
      "the Golf Data console's Retry button, and this rule's own author, whose dialog " +
      "footer measured 18px tall with `padding: 0`. Hand-rolled `px-`/`py-` utilities count " +
      "as a size, because several existing call sites legitimately set their own.",
    run(file, src, consts, report) {
      const re = /className=(?:"([^"]*)"|\{`([^`]*)`\})/g;
      let m;
      while ((m = re.exec(src))) {
        const raw = m[1] ?? m[2] ?? "";
        const tokens = raw.split(/\s+/);
        const variant = tokens.find((t) =>
          /^app-button-(primary|secondary|tertiary)$/.test(t),
        );
        if (!variant) continue;
        if (!tokens.includes("app-button")) {
          report(file, lineOf(src, m.index), `"${variant}" without the "app-button" base`);
          continue;
        }
        const sized =
          // ⚠️ `app-button-icon-sm` / `-icon-md` are size classes too. The first cut of
          // this regex missed them and reported nine perfectly correct icon buttons —
          // the rule was wrong, not the call sites.
          tokens.some((t) => /^app-button-(xs|sm|md|lg|icon-[a-z]+)$/.test(t)) ||
          // A hand-padded button is setting its own geometry on purpose.
          tokens.some((t) => /^(sm:|md:|lg:|xl:)?p[xy]?-/.test(t));
        if (!sized) {
          report(
            file,
            lineOf(src, m.index),
            `"${variant}" with no size class — no height, padding or radius`,
          );
        }
      }
    },
  },
  {
    id: "SILENT-CATCH",
    title: "a catch that returns a confident answer",
    why:
      "CLAUDE.md §35 and §53.5: a catch that answers with a plausible object turns " +
      '"we could not look" into "it is not there". It has cost this codebase a client-' +
      "facing bug six times — 389 junk course requests on a wiki, Pulse reporting files " +
      "a repo plainly contains, Care writing other/NORMAL/NEUTRAL over a failed triage. " +
      "Return something that SAYS it failed: an error, ok:false, outcome, reason, or " +
      "nothing at all. Of the 83 catch-returns-an-object sites in src/server, 77 already " +
      "do.",
    // Server-side only: this is about what gets persisted or reported, not about markup.
    files: (rel) => /^src\/server\//.test(rel) && !rel.includes("__tests__"),
    run(file, src, consts, report) {
      const re = /\bcatch\s*(?:\([^)]*\))?\s*\{/g;
      let m;
      while ((m = re.exec(src))) {
        const close = matchBrace(src, m.index + m[0].length - 1);
        if (close === -1) continue;
        const body = src.slice(m.index, close);
        const rr = /\breturn\s*\{/g;
        let r;
        while ((r = rr.exec(body))) {
          const objEnd = matchBrace(body, rr.lastIndex - 1);
          if (objEnd === -1) continue;
          const obj = body.slice(rr.lastIndex - 1, objEnd + 1);
          if (SAYS_IT_FAILED.test(obj)) continue;
          const flat = obj.replace(/\s+/g, " ").trim();
          if (SILENT_CATCH_EXEMPT.some((e) => file === e.file && flat.startsWith(e.returns))) continue;
          report(file, lineOf(src, m.index + r.index), `${flat.slice(0, 70)} — nothing here says it failed`);
        }
      }
    },
  },
];

/* ── Runner ───────────────────────────────────────────────────────────────── */

function walk(dir, exts, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, exts, out);
    else if (exts.some((e) => entry.endsWith(e))) out.push(full);
  }
  return out;
}

/**
 * Class names that declare their own horizontal overflow, from `globals.css`
 * and from the inline `<style>` blocks the public pages use. A table under one
 * of these is already scrollable without a Tailwind wrapper.
 */
function findCssScrollers() {
  const found = new Set();
  const re = /\.([\w-]+)\s*\{[^}]*overflow(?:-x)?\s*:\s*(?:auto|scroll)/g;
  for (const full of walk(join(ROOT, "src"), [".css", ".tsx", ".ts"])) {
    const src = readFileSync(full, "utf8");
    let m;
    while ((m = re.exec(src))) found.add(m[1]);
  }
  return [...found];
}


/**
 * Every class name our own CSS defines — `globals.css` plus the inline `<style>` blocks the
 * standalone public pages use. Feeds UNDEFINED-CLASS. Deliberately a plain selector scrape:
 * it over-collects rather than under-collects, so the rule can only ever be too lenient,
 * never falsely accuse a class that really is styled somewhere.
 */
function findDefinedClasses() {
  const found = new Set();
  const re = /\.(-?[_a-zA-Z][\w-]*)/g;
  for (const full of walk(join(ROOT, "src"), [".css", ".tsx", ".ts"])) {
    const src = readFileSync(full, "utf8");
    let m;
    while ((m = re.exec(src))) found.add(m[1]);
  }
  return found;
}

/**
 * Which files a rule looks at. Markup rules only need `.tsx`; `MODEL-LITERAL`
 * declares its own predicate because it lives in plain `.ts` server code.
 */
const defaultScope = (rel) => rel.endsWith(".tsx");

function audit(files, rules, ctx) {
  const findings = new Map(rules.map((r) => [r.id, []]));
  for (const full of files) {
    const rel = relative(ROOT, full).split("\\").join("/");
    const applicable = rules.filter((r) => (r.files ?? defaultScope)(rel));
    if (applicable.length === 0) continue;
    const src = stripComments(readFileSync(full, "utf8"));
    const consts = localStringConsts(src);
    for (const rule of applicable) {
      rule.run(
        rel,
        src,
        consts,
        (file, line, detail) => findings.get(rule.id).push({ file, line, detail }),
        ctx,
      );
    }
  }
  return findings;
}

/* Deliberately broken + deliberately fine markup, so a rule that silently stops
   firing is caught. Mirrors `audit-clipping.mjs --self-test`. */
const SELF_TEST_CASES = {
  // `bad` is the shape Care's triage agent really had before §53.5: a failed AI call written
  // down as a confident classification. `good` is what the other 77 sites in src/server do.
  "SILENT-CATCH": {
    bad: `try { a(); } catch { return { sentiment: "NEUTRAL", issueType: "other", priority: "NORMAL" }; }`,
    good: `try { a(); } catch (e) { return { ok: false, error: String(e) }; }
           try { b(); } catch { return { checks: [], collectorError: "the page could not be loaded" }; }
           try { c(); } catch { return { tree: null, unreadable: "the token cannot see this repo" }; }
           try { d(); } catch { return { outcome: "error", links: [], reason: "not an address Pulse may connect to" }; }
           try { e2(); } catch { return null; }
           try { f(); } catch { return; }`,
  },
  "SELECT-CHEVRON": {
    bad: `const a = <select className="w-full rounded border px-3 py-2" />;`,
    good: `const a = <select className="app-select w-full" />;
           const b = <select className="app-input" />;
           const c = <select className="app-select-chevron pr-6" />;`,
  },
  "SELECT-PAD": {
    bad: `const a = <select className="app-select-chevron pr-2" />;`,
    good: `const a = <select className="app-select-chevron pr-6" />;
           const b = <select className="app-select-chevron pr-[28px]" />;`,
  },
  "TEXTAREA-PAD": {
    bad: `const a = <textarea className="w-full rounded border px-3" />;`,
    good: `const a = <textarea className="w-full rounded border px-3 py-2" />;
           const b = <textarea className="app-textarea" />;
           const c = <textarea className="app-input min-h-[80px]" />;`,
  },
  "INPUT-PAD": {
    bad: `const a = <input className="w-full rounded border text-sm" />;`,
    good: `const a = <input className="w-full rounded border px-3 text-sm" />;
           const b = <input className="app-input" />;
           const c = <input className="flex-1 bg-transparent text-sm" />;
           const d = <input type="checkbox" className="rounded border" />;`,
  },
  "FIXED-WIDTH": {
    bad: `const a = <div className="min-w-[420px]" />;`,
    good: `const a = <div className="sm:min-w-[420px]" />;
           const b = <div className="w-full max-w-full min-w-[420px]" />;
           const c = <div className="min-w-[280px]" />;
           const d = <div className="max-w-[94vw] w-[760px]" />;
           const e = <div className="hidden w-[380px] lg:block" />;
           const f = <div className="overflow-x-auto"><div className="min-w-[560px]" /></div>;`,
  },
  "TABLE-SCROLL": {
    bad: `const a = <div className="mt-4"><table className="min-w-[998px]" /></div>;
          const b = <div className="overflow-hidden"><table className="min-w-[560px]" /></div>;`,
    good: `const a = <div className="overflow-x-auto"><table className="min-w-[998px]" /></div>;
           const b = <div className="overflow-hidden"><table className="w-full" /></div>;
           const c = <div className="mt-4"><table className="w-full"><colgroup><col className="w-[22%]" /></colgroup></table></div>;`,
  },
  "WEAK-PRIVILEGE": {
    bad: `const user = await requireAuthedUserOrDefault(req);
          if (!isAtLeast(user.role, "ADMIN")) return apiError("Admin only", 403);`,
    good: `const user = await requireAuthedUser(req);
           if (!isAtLeast(user.role, "ADMIN")) return apiError("Admin only", 403);
           const me = await requireAuthedUserOrDefault(req);
           const rows = await listMyExpenses(me.id);`,
  },
  "ROBOTS-DISALLOW-ALL": {
    bad: `const r: MetadataRoute.Robots = { rules: [{ userAgent: "*", disallow: "/" }] };`,
    good: `const r: MetadataRoute.Robots = { rules: [{ userAgent: "*", allow: "/", disallow: ["/app", "/api/"] }] };`,
  },
  "UNDEFINED-CLASS": {
    bad: `const a = <button className="button-primary" />;
          const b = <div className="widget-cardd" />;
          const c = <span className="app-buton app-buton-sm" />;`,
    // Real house classes, plus Tailwind utilities and arbitrary values — the rule must stay
    // silent on all of them, or it would fire on most of the codebase.
    good: `const a = <button className="app-button app-button-primary app-button-sm" />;
           const b = <div className="widget-card" />;
           const c = <div className="widget-header"><span className="widget-header-label" /></div>;
           const d = <div className="flex items-center gap-2 px-3 text-sm" />;
           const e = <div className="min-w-[420px] sm:grid-cols-2" />;
           const f = <input className="app-input" />;`,
  },
  "BUTTON-NO-BASE": {
    bad: `const a = <button className="app-button-secondary mt-3" />;
          const b = <button className="app-button app-button-primary text-xs" />;`,
    // A size class, a hand-padded button, and a non-variant helper must all stay quiet.
    good: `const a = <button className="app-button app-button-secondary app-button-xs" />;
           const b = <button className="app-button app-button-primary px-4 py-2 text-sm" />;
           const c = <button className="app-button app-button-link app-button-xs" />;
           const d2 = <button className="app-button app-button-tertiary app-button-icon-sm" />;
           const d = <div className="flex items-center gap-2" />;`,
  },
  "MODEL-LITERAL": {
    bad: `const m = workspace.anthropicModel ?? "claude-sonnet-5";`,
    good: `const m = workspace.anthropicModel ?? DEFAULT_MODELS.ANTHROPIC;
           const tag = s.tags.includes("claude-design-2-0");`,
  },
};

function selfTest(rules) {
  let failures = 0;
  for (const rule of rules) {
    const cases = SELF_TEST_CASES[rule.id];
    if (!cases) {
      console.log(`  ✗ ${rule.id}: no self-test case defined`);
      failures++;
      continue;
    }
    const hits = (raw) => {
      const src = stripComments(raw);
      const found = [];
      rule.run("selftest.tsx", src, localStringConsts(src), (f, l, d) => found.push(d), {
        cssScrollers: [],
        // The real set, not a stub: UNDEFINED-CLASS's `good` case only proves something if
        // `app-button-primary` genuinely resolves, and its `bad` case only proves something
        // if `button-primary` genuinely does not.
        definedClasses: findDefinedClasses(),
      });
      return found;
    };
    const onBad = hits(cases.bad);
    const onGood = hits(cases.good);
    if (onBad.length === 0) {
      console.log(`  ✗ ${rule.id}: did NOT fire on broken markup`);
      failures++;
    } else if (onGood.length > 0) {
      console.log(`  ✗ ${rule.id}: fired on correct markup — ${onGood.join("; ")}`);
      failures++;
    } else {
      console.log(`  ✓ ${rule.id}`);
    }
  }
  console.log(
    failures === 0
      ? "\nSelf-test passed — every rule fires on the defect and stays quiet on the fix."
      : `\nSelf-test FAILED — ${failures} rule(s) are not trustworthy.`,
  );
  return failures === 0 ? 0 : 1;
}

const rules = ONLY_RULE ? RULES.filter((r) => r.id === ONLY_RULE) : RULES;
if (ONLY_RULE && rules.length === 0) {
  console.error(`Unknown rule "${ONLY_RULE}". Known: ${RULES.map((r) => r.id).join(", ")}`);
  process.exit(2);
}

if (SELF_TEST) {
  console.log("UI standards audit — self-test\n");
  process.exit(selfTest(rules));
}

const files = walk(join(ROOT, "src"), [".tsx", ".ts"]);
const findings = audit(files, rules, {
  cssScrollers: findCssScrollers(),
  definedClasses: findDefinedClasses(),
});
let total = 0;

console.log(`UI standards audit — ${files.length} source files under src/\n`);
for (const rule of rules) {
  const rows = findings.get(rule.id);
  total += rows.length;
  if (rows.length === 0) {
    console.log(`✓ ${rule.id.padEnd(15)} clean`);
    continue;
  }
  console.log(`✗ ${rule.id.padEnd(15)} ${rows.length} — ${rule.title}`);
  console.log(`  ${rule.why.replace(/\s+/g, " ")}`);
  for (const row of rows) console.log(`    ${row.file}:${row.line}  ${row.detail}`);
  console.log("");
}

console.log(`\n${total} finding(s).`);
if (total > 0 && !WARN_ONLY) process.exit(1);
