import { SIZE, CONTENT_TYPE } from "@/lib/og/constants";
import { OG_ALT, renderProductionReadyCard } from "./og-card";

export const runtime = "nodejs";
export const alt = OG_ALT;
export const size = SIZE;
export const contentType = CONTENT_TYPE;

export default function OgImage() {
  return renderProductionReadyCard();
}
