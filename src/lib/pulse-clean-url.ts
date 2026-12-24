// An address copied from a search result or an advert carries who sent it (`srsltid`, `utm_…`,
// `gclid`). Scanning it as given measures the same page, but shows the tag in every report and
// can miss the site's cache. What the page itself reads (`?id=12`) is left exactly as it was.

const TRACKING = new Set([
  "srsltid", "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "gad_source", "gad_campaignid", "msclkid", "ttclid", "twclid", "li_fat_id", "igshid", "igsh",
  "yclid", "mc_eid", "mc_cid", "_hsenc", "_hsmi", "__hssc", "__hstc", "__hsfp", "hsctatracking", "mkt_tok", "_ga", "_gl", "vero_id", "_kx", "epik", "rdt_cid",
]);
const isTracking = (name: string) => TRACKING.has(name.toLowerCase()) || /^utm_/i.test(name);

/** The address without tracking tags. Anything that is not a web address comes back unchanged. */
export function withoutTracking(address: string): string {
  const q = address.indexOf("?");
  if (q < 0) return address;
  const hash = address.indexOf("#");
  if (hash >= 0 && hash < q) return address;
  const query = address.slice(q + 1, hash < 0 ? undefined : hash);
  const kept = query.split("&").filter((pair) => pair !== "" && !isTracking(decode(pair.split("=")[0]!)));
  // Nothing to take out: hand back the very same text, so no other character changes.
  if (kept.length === query.split("&").filter((pair) => pair !== "").length) return address;
  return address.slice(0, q) + (kept.length > 0 ? `?${kept.join("&")}` : "") + (hash < 0 ? "" : address.slice(hash));
}

function decode(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
