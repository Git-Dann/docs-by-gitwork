import { SocialPlanner } from "@/components/social/social-planner";

/**
 * The Social planner (§444): LinkedIn posts with matching images, one planner per person. Reached
 * from HQ's cards and ⌘K. No module permission: /api/social only returns the caller's own planner
 * (an Admin can open a colleague's). Internal only (INTERNAL_ONLY_PREFIXES in module-gate.ts), and
 * only for a business with Labs. The title bar and header come from the (hq) layout (§286).
 */
export default function SocialPage() {
  return <SocialPlanner />;
}
