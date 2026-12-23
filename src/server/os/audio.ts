// Plays your own recording back on the web (§465). The phone sends WAV pieces of about a minute;
// this serves them as one WAV, reading only the pieces the browser asks for.

import { prisma } from "@/lib/prisma";
import { readStoredUpload } from "@/server/blob-storage";
import type { OsActor } from "@/server/os/auth";
import { OsIngestError } from "@/server/os/ingest";
import { ownOsMeetings } from "@/server/os/meetings";

const HEADER = 44;

/** Where the sound starts in a WAV file, and what it is. Null when it isn't PCM WAV. */
export function readWav(b: Buffer): { offset: number; length: number; fmt: Buffer } | null {
  if (b.length < HEADER || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WAVE") return null;
  let fmt: Buffer | null = null;
  for (let at = 12; at + 8 <= b.length; ) {
    const id = b.toString("latin1", at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === "fmt " && size >= 16) fmt = b.subarray(at + 8, at + 24);
    // A recording cut short can claim more than it holds.
    if (id === "data") return fmt && fmt.readUInt16LE(0) === 1 ? { offset: at + 8, length: Math.min(size, b.length - at - 8), fmt } : null;
    at += 8 + size + (size % 2);
  }
  return null;
}

export function wavHeader(fmt: Buffer, bytes: number): Buffer {
  const h = Buffer.alloc(HEADER);
  h.write("RIFF", 0, "latin1");
  h.writeUInt32LE(36 + bytes, 4);
  h.write("WAVEfmt ", 8, "latin1");
  h.writeUInt32LE(16, 16);
  fmt.copy(h, 20, 0, 16);
  h.write("data", 36, "latin1");
  h.writeUInt32LE(bytes, 40);
  return h;
}

/** `bytes=0-99`, `bytes=100-` or `bytes=-100` within [size]. Null for none; "bad" when it can't be met. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null | "bad" {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start > end || start >= size ? "bad" : { start, end };
}

/** Your own recording's sound, or the part of it [range] asks for. */
export async function osRecordingAudio(actor: OsActor, meetingId: string, range: string | null): Promise<Response> {
  const m = await prisma.meeting.findFirst({
    where: { id: meetingId, ...ownOsMeetings(actor) },
    select: { osUpload: { select: { audioDeletedAt: true, segments: { select: { id: true, bytes: true }, orderBy: { index: "asc" } } } } },
  });
  if (!m) throw new OsIngestError("Unknown recording.", 404);
  const segments = m.osUpload?.segments ?? [];
  if (!segments.length || m.osUpload?.audioDeletedAt) throw new OsIngestError("This recording's audio has been deleted.", 410);

  const load = async (id: string) => {
    const row = await prisma.osUploadSegment.findUnique({ where: { id }, select: { storageKey: true, data: true } });
    const b = row ? await readStoredUpload({ storageKey: row.storageKey, bytes: row.data }) : null;
    if (!b) throw new OsIngestError("This recording's audio can't be read just now.", 502);
    return b;
  };
  const first = await load(segments[0].id);
  const wav = readWav(first);
  if (!wav) throw new OsIngestError("This recording's audio isn't in a form that plays here.", 415);

  // Every piece comes from the same writer, so its header is the same length as the first's.
  const pieces = segments.map((s) => ({ id: s.id, length: Math.max(0, s.bytes - wav.offset) }));
  const sound = pieces.reduce((n, p) => n + p.length, 0);
  const size = HEADER + sound;
  const want = parseRange(range, size);
  const headers: Record<string, string> = { "content-type": "audio/wav", "accept-ranges": "bytes", "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
  if (want === "bad") return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
  const { start, end } = want ?? { start: 0, end: size - 1 };

  async function* parts() {
    if (start < HEADER) yield wavHeader(wav!.fmt, sound).subarray(start, Math.min(HEADER, end + 1));
    let at = HEADER;
    for (const p of pieces) {
      const from = Math.max(start, at) - at;
      const to = Math.min(end + 1, at + p.length) - at;
      if (to > from) {
        const b = p.id === pieces[0].id ? first : await load(p.id);
        yield b.subarray(wav!.offset + from, wav!.offset + to);
      }
      at += p.length;
      if (at > end) return;
    }
  }
  const it = parts();
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        const { value, done } = await it.next();
        if (done) c.close();
        else c.enqueue(new Uint8Array(value));
      } catch (e) {
        c.error(e);
      }
    },
    async cancel() {
      await it.return(undefined);
    },
  });
  headers["content-length"] = String(end - start + 1);
  if (want) headers["content-range"] = `bytes ${start}-${end}/${size}`;
  return new Response(body, { status: want ? 206 : 200, headers });
}
