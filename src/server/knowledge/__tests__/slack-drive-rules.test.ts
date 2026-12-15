import { describe, expect, it } from "vitest";
import {
  channelRefusal,
  channelsToIndex,
  daySignature,
  daysOf,
  indexableChannel,
  isPersonMessage,
  readFrom,
  readWindows,
  slackDayText,
  slackDayTitle,
  slackSourceId,
  type RawMessage,
} from "../slack-rules";
import { driveCandidates, driveSourceId, driveTextPlan, driveTitle } from "../drive-rules";

/**
 * Slack and Drive in the knowledge layer (§373): which channel and folder may be indexed, which
 * messages and files count, and how a channel-day reads.
 */

const link = (over: Partial<Parameters<typeof indexableChannel>[0]> = {}) => ({
  clientId: "c1",
  internalChannelId: null,
  legacyChannelId: null,
  externalChannelId: null,
  ...over,
});

describe("which Slack channel is indexed", () => {
  it("is the client's internal channel, falling back to the legacy one, exactly as read_slack reads", () => {
    expect(indexableChannel(link({ internalChannelId: "C1", legacyChannelId: "C0" }))).toBe("C1");
    expect(indexableChannel(link({ legacyChannelId: "C0" }))).toBe("C0");
    expect(indexableChannel(link())).toBeNull();
  });

  it("is never the shared channel with the client, nor a DM", () => {
    expect(indexableChannel(link({ internalChannelId: "C9", externalChannelId: "C9" }))).toBeNull();
    expect(indexableChannel(link({ internalChannelId: "D123" }))).toBeNull();
    // The shared channel is never read just because it's linked.
    expect(channelsToIndex([link({ externalChannelId: "CEXT" })])).toEqual([]);
  });

  it("refuses a channel Slack says is shared with another organisation, or a DM", () => {
    expect(channelRefusal({ is_ext_shared: true })).toMatch(/another organisation/);
    expect(channelRefusal({ is_pending_ext_shared: true })).toMatch(/another organisation/);
    expect(channelRefusal({ is_im: true })).toMatch(/direct message/);
    expect(channelRefusal({ is_mpim: true })).toMatch(/direct message/);
    expect(channelRefusal({})).toBeNull();
  });

  it("indexes a channel two clients share for one of them only", () => {
    const out = channelsToIndex([link({ clientId: "b", internalChannelId: "C1" }), link({ clientId: "a", internalChannelId: "C1" }), link({ clientId: "c", internalChannelId: "C2" })]);
    expect(out).toEqual([
      { clientId: "a", channelId: "C1" },
      { clientId: "c", channelId: "C2" },
    ]);
  });
});

describe("which Slack messages count", () => {
  it("keeps what people wrote and drops bots, Foundry's own posts, joins and empty messages", () => {
    expect(isPersonMessage({ ts: "1", user: "U1", text: "hi" })).toBe(true);
    expect(isPersonMessage({ ts: "1", user: "U1", text: "hi", subtype: "thread_broadcast" })).toBe(true);
    expect(isPersonMessage({ ts: "1", user: "UBOT", text: "Daily update", bot_id: "B1" })).toBe(false);
    expect(isPersonMessage({ ts: "1", user: "UFOUNDRY", text: "posted" }, "UFOUNDRY")).toBe(false);
    expect(isPersonMessage({ ts: "1", user: "U1", text: "joined", subtype: "channel_join" })).toBe(false);
    expect(isPersonMessage({ ts: "1", user: "U1", text: "  " })).toBe(false);
  });
});

describe("a channel-day as text", () => {
  // 14 Dec 2026, 10:00 and 10:05 UTC.
  const t1 = String(Date.UTC(2026, 11, 14, 10, 0) / 1000);
  const t2 = String(Date.UTC(2026, 11, 14, 10, 5) / 1000);
  const t3 = String(Date.UTC(2026, 11, 14, 11, 0) / 1000);
  const names = new Map([
    ["U1", "Dan Lindsay"],
    ["U2", "Syed Ali"],
  ]);

  it("writes each message with its time and author, mentions as names, threads under their message", () => {
    const messages: RawMessage[] = [
      { ts: t2, user: "U2", text: "Agreed, <@U1>. Launch on 14 March." },
      { ts: t1, user: "U1", text: "Shall we launch loyalty in March?", reply_count: 1, thread_ts: t1 },
      { ts: t3, bot_id: "B1", user: "UBOT", text: "Foundry daily update" },
    ];
    const replies = new Map([[t1, [{ ts: t1, user: "U1", text: "parent" }, { ts: t3, user: "U2", text: "Yes, 14 March &amp; not before." }]]]);
    const text = slackDayText(messages, replies, names, "UFOUNDRY");
    expect(text).toBe(
      ["10:00 Dan Lindsay: Shall we launch loyalty in March?", "  ↳ 11:00 Syed Ali: Yes, 14 March & not before.", "10:05 Syed Ali: Agreed, @Dan Lindsay. Launch on 14 March."].join("\n"),
    );
    expect(text).not.toContain("daily update");
  });

  it("keeps people's replies to an app's post, without the post, and gives null for a day of bots", () => {
    const parent = { ts: t1, bot_id: "B1", text: "Release v2 is out", reply_count: 1 };
    const out = slackDayText([parent], new Map([[t1, [{ ts: t2, user: "U1", text: "Great, ship it" }]]]), names);
    expect(out).toBe("10:00 In a thread on an app's post:\n  ↳ 10:05 Dan Lindsay: Great, ship it");
    expect(out).not.toContain("Release v2");
    expect(slackDayText([parent], new Map(), names)).toBeNull();
  });

  it("names someone it couldn't look up rather than dropping the line", () => {
    expect(slackDayText([{ ts: t1, user: "U404", text: "hello" }], new Map(), names)).toBe("10:00 Someone: hello");
  });

  it("has a stable id and a dated title", () => {
    expect(slackSourceId("C1", "2026-12-14")).toBe("C1:2026-12-14");
    expect(slackDayTitle("acme-team", "2026-12-14")).toBe("#acme-team, Monday 14 December 2026");
  });

  it("changes its signature when a message is edited or a thread gets a reply, and not otherwise", () => {
    const base: RawMessage[] = [{ ts: t1, user: "U1", text: "a", reply_count: 1, latest_reply: t2 }];
    expect(daySignature(base)).toBe(daySignature([...base]));
    expect(daySignature([{ ...base[0], reply_count: 2, latest_reply: t3 }])).not.toBe(daySignature(base));
    expect(daySignature([{ ...base[0], edited: { ts: t3 } }])).not.toBe(daySignature(base));
  });
});

describe("what a run reads", () => {
  const now = new Date("2026-12-15T09:30:00Z");

  it("backfills 90 days on a first run, then re-reads two days before the cursor", () => {
    expect(readFrom(null, now).toISOString()).toBe("2026-09-16T00:00:00.000Z");
    expect(readFrom(new Date("2026-12-15T09:20:00Z"), now).toISOString()).toBe("2026-12-13T00:00:00.000Z");
    // Never further back than the backfill.
    expect(readFrom(new Date("2025-01-01T00:00:00Z"), now).toISOString()).toBe("2026-09-16T00:00:00.000Z");
  });

  it("reads in week windows ending at midnight UTC, the last one at now, covering every day once", () => {
    const windows = readWindows(new Date("2026-12-01T00:00:00Z"), now);
    expect(windows.map((w) => [w.oldest.toISOString().slice(0, 10), w.latest.toISOString()])).toEqual([
      ["2026-12-01", "2026-12-08T00:00:00.000Z"],
      ["2026-12-08", "2026-12-15T00:00:00.000Z"],
      ["2026-12-15", "2026-12-15T09:30:00.000Z"],
    ]);
    const days = windows.flatMap(daysOf);
    expect(days[0]).toBe("2026-12-01");
    expect(days.at(-1)).toBe("2026-12-15");
    expect(new Set(days).size).toBe(15);
    expect(days).toHaveLength(15);
  });
});

describe("which Drive files and folders are indexed", () => {
  it("reads Docs, Sheets, Slides, text and Markdown, and nothing else", () => {
    expect(driveTextPlan("application/vnd.google-apps.document", "Brief", null)).toEqual({ how: "export", mime: "text/plain" });
    expect(driveTextPlan("application/vnd.google-apps.spreadsheet", "Plan", null)).toEqual({ how: "export", mime: "text/csv" });
    expect(driveTextPlan("application/vnd.google-apps.presentation", "Pitch", null)).toEqual({ how: "export", mime: "text/plain" });
    expect(driveTextPlan("text/markdown", "AGENTS.md", 2000)).toEqual({ how: "download" });
    expect(driveTextPlan("application/octet-stream", "notes.txt", 2000)).toEqual({ how: "download" });
    expect(driveTextPlan("application/pdf", "contract.pdf", 2000)).toBeNull();
    expect(driveTextPlan("image/png", "logo.png", 2000)).toBeNull();
    expect(driveTextPlan("application/vnd.google-apps.form", "Survey", null)).toBeNull();
  });

  it("leaves out a text file too big to read, one with no size, and screenshots", () => {
    expect(driveTextPlan("text/plain", "dump.txt", 5_000_000)).toBeNull();
    expect(driveTextPlan("text/plain", "dump.txt", null)).toBeNull();
    expect(driveTextPlan("application/vnd.google-apps.document", "Screenshot 2026-12-01", null)).toBeNull();
  });

  it("indexes a client's folder only while its wiki's Drive section is on, with a reader and a folder", () => {
    const rows = [
      { clientId: "on", driveEnabled: true, driveReaderUserId: "u1", rootId: "F1" },
      { clientId: "off", driveEnabled: false, driveReaderUserId: "u1", rootId: "F2" },
      { clientId: "no-reader", driveEnabled: true, driveReaderUserId: null, rootId: "F3" },
      { clientId: "no-folder", driveEnabled: true, driveReaderUserId: "u1", rootId: null },
    ];
    expect(driveCandidates(rows)).toEqual([{ clientId: "on", rootId: "F1", readerUserId: "u1" }]);
  });

  it("keys a file by client, so one file in two folders is two sources, and titles it by its path", () => {
    expect(driveSourceId("c1", "f1")).not.toBe(driveSourceId("c2", "f1"));
    expect(driveTitle("Designs / Round 2", "Brief")).toBe("Designs / Round 2 / Brief");
    expect(driveTitle(null, "Brief")).toBe("Brief");
  });
});
