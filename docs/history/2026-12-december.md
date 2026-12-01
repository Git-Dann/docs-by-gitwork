# December 2026

Foundry by Gitwork — what changed, and what it cost to learn. Split out of `CLAUDE.md`
so the rules stay small enough to read. The section numbers continue November's, because the
code cites them. `CLAUDE.md` indexes every section here.

---

## 176. Recent Changes (December 2026) — A client's DESIGN.md: the brand's rules for people and LLMs

Dan, 1 Dec, on Campfire's Design System page: "we need … a strict design.md file for campfire.
This must be the golden rule set that they can use for their llms and building."

- **`buildDesignMd(tokens)`** (`src/lib/design-system/design-md.ts`, tested) writes it from the
  client's own design tokens, so it can't drift from the page. Pure and deterministic like
  `guidelines-content.ts`: every value is quoted from the tokens, and a group the tokens don't
  carry is left out, never invented.
- **Written for an LLM to obey:** a "how to use this file" preamble (MUST/NEVER, "stop and ask"
  rather than invent a value), numbered golden rules (palette only, named fonts and sizes only,
  spacing scale, radii, shadows, button variants, WCAG 2.2 AA, logo, UK English when the brand
  voice says so), then the tables (colour, ramps, gradients, type scale, spacing, radius,
  shadows, buttons, inputs, badges, alerts, empty states, logo), do/don't, the `:root` CSS
  variables, "Still to confirm" for any token group imported at LOW/MEDIUM confidence, and a
  ship checklist.
- **Where it is:** a **DESIGN.md** button beside Download on every client's Design System page
  (and **Copy DESIGN.md** in its ⋯ menu, to paste into an assistant), a **↓ DESIGN.md** button on
  the shared brand page and the client's wiki view, and `DESIGN.md` at the root of the
  "Download" ZIP, named in its README.
- Tests: `design-md.test.ts` (values quoted, rules phrased as constraints, low-confidence groups
  flagged, a `|` in a value can't break a table row, empty groups omitted with no `undefined`,
  deterministic, and the ZIP carries it).
