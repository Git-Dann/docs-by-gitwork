import { createHash } from "node:crypto";

/**
 * The cache key for a dashboard meeting summary (/api/integrations/meeting-summary): a hash of
 * the inputs that change what the summary says, so a change regenerates it.
 *
 * §430: the summary is shared by everyone on the call, but each viewer's calendar lists the
 * attendees without themselves and gives the start in their own timezone, so every viewer had a
 * different key and paid for a summary of their own. The viewer is added back to the attendees
 * (lowercased, de-duplicated, sorted) and the date is read as an instant, written in UTC.
 */
export function meetingSummaryInputsHash(input: {
  eventTitle: string;
  eventDate: string;
  attendees: string[];
  viewerEmail?: string | null;
  channelIds: string[];
  model: string;
}): string {
  const people = new Set(
    [...input.attendees, ...(input.viewerEmail ? [input.viewerEmail] : [])].map((a) => a.trim().toLowerCase()).filter(Boolean),
  );
  const when = new Date(input.eventDate);
  const payload = JSON.stringify({
    title: input.eventTitle,
    date: Number.isNaN(when.getTime()) ? input.eventDate : when.toISOString(),
    attendees: [...people].sort(),
    channels: [...new Set(input.channelIds)].sort(),
    model: input.model,
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 32);
}
