import type { HqPlace } from "@/components/dashboard/hq-header";

/**
 * The HQ cards the demo shows (§354): only places with a /demo page. My work, Analytics and
 * Starters have none, and a card that does nothing when clicked reads as broken in a demo.
 * Kept apart from the component so the link test can import it without React.
 */
export const DEMO_HQ_PLACES: HqPlace[] = ["dashboard", "money"];
