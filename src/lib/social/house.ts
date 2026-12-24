/**
 * What the Social planner knows about Gitwork before anyone has set theirs up (§444).
 *
 * ⚠️ This repo is PUBLIC, and so is every line here: only what gitwork.co.uk already says. What one
 * person may say about themselves or a client goes in their own planner's settings (SocialProfile,
 * in the database), never in this file. Used for Gitwork's workspace only; another business starts
 * empty and writes its own.
 */

import type { SocialProfileDTO } from "@/types/social";

export const GITWORK_PROFILE: SocialProfileDTO = {
  role: "Gitwork",
  voice: "Direct, honest and a bit dry. Speaks to founders who have built something with AI, and to scale-ups who need a squad.",
  topics: ["The last 20%", "Prompt to production", "Launch Pad", "MVP Sprint", "How Gitwork works"],
  facts: [
    "Gitwork takes software from prompt to production. It ships half-built and AI-built apps, builds MVPs and runs squads for scale-ups.",
    "AI gets you to a prototype fast. The last 20% is auth, payments, infrastructure, security and scale.",
    "Launch Pad: finish an AI-built app, typically 2 to 4 weeks, fixed price, from £4,995.",
    "MVP Sprint: idea to MVP in 4 to 6 weeks, fixed price, from £25,000.",
    "Greenfield: squads from £5,000 per developer per month.",
    "Every engagement starts with a free 30-minute audit. Fixed scope and price before any code. The client owns the code, infrastructure and IP.",
    "The team is UK staff plus Gitwork's own Islamabad studio. No random subcontractors. Every release is reviewed and shipped by a UK senior engineer, with one named UK owner.",
    "Gitwork works with code from Lovable, v0, Cursor, Bolt, Replit and Claude Code. Usually most of it stays.",
  ].join("\n"),
  link: "https://gitwork.co.uk",
  brands: [],
  packs: [],
  days: [2, 4],
};

/** Subjects anyone can write about from what they do, offered to someone setting up (§471). */
export const START_TOPICS = ["How I work", "Something I learned", "Working with AI", "Advice for people starting out", "What my job is really like"];

export const EMPTY_PROFILE: SocialProfileDTO = { role: "", voice: "", topics: [], facts: "", link: "", brands: [], packs: [], days: [2, 4] };

/** Gitwork's prices are all "from" prices, so an image never shows one as a flat fee. */
export function fromPrice(s: string): string {
  return s.replace(/(from\s+\*?)?£(4,995|25,000|5,000)\b/gi, (m, already: string | undefined, n: string) => (already ? m : `From £${n}`));
}
