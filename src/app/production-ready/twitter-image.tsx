import { SIZE, CONTENT_TYPE } from "@/lib/og/constants";
import { OG_ALT, renderProductionReadyCard } from "./og-card";

// The same card as opengraph-image.tsx, so X/Twitter gets `twitter:image` explicitly rather
// than relying on its og:image fallback.
export const runtime = "nodejs";
export const alt = OG_ALT;
export const size = SIZE;
export const contentType = CONTENT_TYPE;

export default function TwitterImage() {
  return renderProductionReadyCard();
}
