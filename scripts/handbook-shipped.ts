#!/usr/bin/env tsx
/**
 * Records the built-in Handbook articles' fingerprints for the current HANDBOOK_SEED_VERSION in
 * `src/server/handbook-shipped.json`. The seeder compares a live article against every recorded
 * version to tell "never edited" (safe to refresh) from "edited in the app" (kept), so a version
 * that has shipped is history: this only ever writes the current one.
 *
 *   npm run handbook:shipped     # after editing a built-in article AND bumping the version
 */
import { writeFileSync } from "node:fs";
import { HANDBOOK_BODIES } from "../src/server/handbook-bodies";
import {
  HANDBOOK_SEED,
  HANDBOOK_SEED_VERSION,
  HANDBOOK_SHIPPED,
  handbookFingerprint,
} from "../src/server/handbook-catalog";

const current = Object.fromEntries(
  HANDBOOK_SEED.map((a) => [a.slug, handbookFingerprint({ ...a, content: HANDBOOK_BODIES[a.slug] })]),
);
writeFileSync(
  "src/server/handbook-shipped.json",
  JSON.stringify({ ...HANDBOOK_SHIPPED, [HANDBOOK_SEED_VERSION]: current }, null, 2) + "\n",
);
console.log(`handbook-shipped.json: version ${HANDBOOK_SEED_VERSION}, ${HANDBOOK_SEED.length} articles`);
