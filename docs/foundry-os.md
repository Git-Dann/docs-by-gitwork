# Foundry OS — the phone recorder

Foundry OS is an Android app (repo `Git-Dann/foundry-os-android`) that records on the phone,
offline, and syncs the recordings here. This page covers Foundry's side. The full plan, steps
1–17, is [`docs/plans/foundry-os-meeting-intelligence.md`](plans/foundry-os-meeting-intelligence.md).

**Status:** steps 1, 3, 4, 12–15 and 17 are built (sign-in, ingest, retention, the transcription
worker, Claude analysis, the assistant with tools, memory, briefings, remote agents). The worker
container is not started by a deploy: it waits for the capacity benchmark (below).

## Sign-in

The phone uses the existing OAuth 2.1 server (`src/server/oauth.ts`), PKCE, no secret.

| | |
|---|---|
| `client_id` | `foundry-os-android` (`FOUNDRY_OS_CLIENT_ID`) |
| Redirect URIs | `uk.co.gitwork.foundry.os:/oauth/callback`, `uk.co.gitwork.foundry.os.dev:/oauth/callback` |
| Scope | `os`, and only `os` |
| Authorize / token / revoke | `/api/oauth/authorize`, `/api/oauth/token`, `/api/oauth/revoke` |

- The client row is **created on first lookup** (`ensureFirstPartyClient`); there is no seed step.
  It is not dynamically registered: `/api/oauth/register` only takes https and loopback
  redirects, and handing out an app's custom scheme to any registrant would be a hole.
- **Scopes keep the two token kinds apart.** `parseScope` gives the OS client `os` whatever it
  asks for, and never gives `os` to anyone else. `/api/mcp` now refuses a token without `mcp`;
  `/api/os` refuses one without `os` or from another client.
- Same gates as MCP for now: the workspace needs MCP enabled, and the person needs
  `mcp.connect`. Re-checked on every call, as §110 does for MCP. The connection appears in
  Settings → Claude (MCP) as **Foundry OS** and is revoked there.

## Ingest: `/api/os/v1`

Contract: `docs/api/foundry-os-ingest-v1.openapi.yaml` in the Android repo. Handlers in
`src/app/api/os/v1/**`, logic in `src/server/os/ingest.ts`. In the middleware's
`PUBLIC_API_PATHS` (own bearer auth, never `API_KEY`).

| Route | Does |
|---|---|
| `POST uploads` | Create, or resume by `idempotencyKey` (201 / 200). Same key, different segments → 409 |
| `PUT uploads/{id}/segments/{i}` | One WAV segment. Body SHA-256 must equal `X-Content-SHA256` and the manifest (422 otherwise). 201 stored, 200 already held. Over 50 MB → 413 before the body is read |
| `POST uploads/{id}/complete` | 409 until every segment is held, then creates the meeting. Idempotent (202, same `jobId`) |
| `GET jobs/{id}` | `queued` (retry in 5 min), `processing`, `completed` with the result, or `failed` |
| `POST uploads/{id}/transcript` | A transcript the phone made itself (§443), in the worker's shape. Taken while the upload is QUEUED or FAILED, then analysed as usual. 409 once it is claimed or done, 422 with no words |
| `GET today` | The phone's home screen (§443): the caller's own calendar (yesterday to the day after tomorrow, for the phone to cut in its own timezone), dated tasks, and open action items from their recordings |
| `GET clients` | The clients this person can open in Portal, to file a recording under (§449) |
| `PUT uploads/{id}/client` | `{clientId}`, or null to take it back (§449). 403 for a client they can't open, 404 for someone else's upload, 409 until it is complete |
| `PATCH uploads/{id}` | `{title}`: rename the recording it became (§449) |
| `DELETE uploads/{id}` | The recording for good, finished uploading or not (§449). `{deleted: false}` when there is nothing of theirs to delete, so it is safe to ask twice |
| `PATCH` / `DELETE meetings/{id}` | The same by meeting id. `PATCH` takes `{title}`, `{clientId}` or both |

- **Private by default.** The meeting is `source: FOUNDRY_OS`, owned by the recorder, with no
  client, so Portal (which lists a client's meetings) never shows it. The recorder reads it on the
  phone or at `/app/recordings` (§449).
- **Filing it under a client is the recorder's choice.** `PUT uploads/{id}/client` from the phone,
  or the Recordings page. Then everyone who can open that client in Portal reads the notes and
  transcript. The client's wiki still needs someone to share it, and moving or taking it back
  takes it off the wiki.
- **Every lookup is by the caller's user and workspace.** Another person's id is a 404.
- `jobId` is the upload id.
- Segment bytes go through `src/server/blob-storage.ts`: the `OsUploadSegment.data` column with
  the default `postgres` driver, the bucket under `os-audio/<workspace>/<upload>/` with `s3`.
  Roughly 115 MB an hour of audio. Turn on the `s3` driver before heavy use.
- The phone sends 60-second segments (about 1.9 MB), well inside nginx's 25 MB limit.

**The main Foundry apps** (iPhone and Android) send recordings to `/api/recordings/uploads` (§491):
the same steps and bodies, on the app's ordinary sign-in. `complete` answers `{uploadId, recordingId}`.
They read them back through `/api/recordings`, and ask about one at `POST /api/recordings/{id}/ask`.
A transcript with no words marks the recording "Nothing heard" but leaves the upload queued for the
worker. Bookmarks are sent to `PATCH /api/recordings/{id}` as `bookmarks: [ms, …]` (all of them), and
come back as `bookmarks: [{ at, words }]` (§492).

## Audio retention

`purgeExpiredOsAudio` (`src/server/os/audio-retention.ts`) runs in the daily `RETENTION_SWEEP`
job, beside the Dispatch chat purge. Audio is deleted **30 days after the upload completes**
(`OsUpload.audioDeleteAfter`). The meeting, transcript and analysis stay, and so do the segment
rows (index, size, hash), as the record of what was verified.

## Schema (additive)

- `Meeting.source` (`MeetingSource`, default `GOOGLE_MEET`, so no backfill), `durationMs`, `analysis`.
- `MeetingActionItem.dueDate`.
- New `OsUpload` and `OsUploadSegment`, with `OsUploadStatus`.

## Transcription worker (step 3)

`deploy/os-worker/` (whisper.cpp + pyannote community-1, CPU). It holds no database credentials
and no AI key, only `FOUNDRY_URL` and `OS_WORKER_SECRET`, and talks to `/api/os/v1/worker/*`:
`claim` (oldest queued upload, compare-and-set, a 3-hour-old claim is taken again; it returns a
`claimToken` that the worker sends back as `X-Foundry-OS-Claim` on segment, transcript and fail
calls, and a call from a claim that was taken over gets 409, §430),
`uploads/{id}/segments/{i}` (WAV bytes), `uploads/{id}/transcript` (timed text + speaker turns),
`uploads/{id}/fail` (back to the queue, FAILED after 3 attempts), and `tick` when idle (retries
failed analyses, backed off like Scribe's). Foundry merges speakers by largest overlap
(`src/server/os/transcript.ts`, "Speaker 1, 2…" in order of appearance).

To run it on the VPS, in this order:

1. Add `OS_WORKER_SECRET` (32+ random characters, `openssl rand -hex 32`) to the VPS `.env`.
2. Accept the pyannote community-1 terms on Hugging Face with the account whose token you use.
3. `HF_TOKEN=… docker build --secret id=hf_token,env=HF_TOKEN -t foundry-os-worker ./deploy/os-worker`
   (plain `docker build`: the VPS's Compose has no `build --secret`).
4. Benchmark: `docker compose --profile os-worker run --rm -v /path/sample.wav:/s.wav os-worker python bench.py /s.wav`.
   It times the first 5 minutes (a few minutes' run; add a number of minutes, or 0 for the whole file).
   Add `-e WHISPER_MODEL=/opt/whisper/models/ggml-small-q5_1.bin` to time the faster model.
   Above about 1 minute per audio minute, set `OS_WORKER_MODEL=small-q5_1` and/or raise
   `OS_WORKER_CPUS` and `OS_WORKER_THREADS` in `.env`, or move the worker off the box.
5. `docker compose --profile os-worker up -d os-worker`. Capped at `OS_WORKER_CPUS` (default 4) and 6 GB.

## Analysis (step 4)

`src/server/os/analysis.ts`. After the transcript lands, Claude (the workspace's model and key,
via `completeText`, logged as SCRIBE `analyseOsMeeting`) returns summary, decisions, action items
(owner, ISO due date, confidence), people with evidence, dates, follow-ups and open questions.
`normaliseAnalysis` drops anything malformed. No key → the meeting says "AI is off for this
workspace", never a fallback. Over 1.5M characters fails plainly rather than being cut. The Google
summariser's retry now skips `FOUNDRY_OS` meetings. Phone reads: `GET meetings`, `GET meetings/{id}`,
`PATCH action-items/{id}` `{done}`.

## Assistant, memory, briefings (steps 12–15)

`src/server/os/assistant.ts`. `POST assistant` `{messages:[{role,text}]}` runs one turn with the
workspace's Anthropic key and model (adaptive thinking, server-side fallback), logged as SCRIBE
`osAssistant`. With no Anthropic key it runs on OpenAI (GPT-5) or Gemini (Pro), through the same
`src/server/assistant-model/` as Dispatch (§397), with the same tools and approval rule.

- **Tools:** 14 read-only MCP tools run as the person (their permissions apply): tasks, clients,
  meetings, projects, documents, wiki, members, releases, monitors, and `search_knowledge`, the
  same search Dispatch uses (§375). Also `search_my_recordings`, `remember` and `forget`.
- **Approvals:** `create_task`, `update_task` and `comment_task` stop the turn and return a
  `pendingAction`. `POST assistant/actions/{id}` `{approve}` runs or declines it and carries on.
  Single use (claimed in one write), expires after 10 minutes.
- **Phone actions:** `set_reminder` and `start_recording` come back as `phoneActions`; the phone
  confirms before acting.
- **Memory:** `GET/POST memories`, `DELETE memories/{id}`. Since §375 these are the person's
  Dispatch memories (`DispatchMemory`), per person and per business, so the phone, the Dispatch
  panel and Slack remember the same things. The contract is unchanged: `GET` newest first, `POST`
  returns the saved row (or the one already kept, for the same note again), `DELETE` 404s for
  anyone else's. Dispatch's rules apply: at most 30, each cut to 300 characters, credentials
  hidden. A full list is a 409, an empty note a 400. The phone's old `OsMemory` rows move across
  once, on the person's first read. Fed into the system prompt as before.
- **Briefing:** `GET briefing`, read-only lookups only. The phone asks once a morning if opted in.

## Remote agents (step 17)

`src/server/os/agent.ts`, the production relay for the Android repo's agent contract v1, under
`/api/os/v1/agent/*`. Device routes use the phone's `os` token. Host routes use a **per-host
token** issued from the phone (`POST agent/hosts {name}`, shown once, stored as a SHA-256,
revoked with `DELETE agent/hosts/{id}`). A host only sees its own sessions; approvals are single
use and expire after 10 minutes. Foundry runs nothing.

## Push (UnifiedPush)
The phone has no Google push service on GrapheneOS, so Foundry uses UnifiedPush, which speaks
WebPush. `GET /api/os/v1/push` returns the VAPID public key (or `null`); the phone registers
with its distributor (ntfy or similar) and `POST`s the endpoint plus its P-256 key and auth secret.
`DELETE` with `{ endpoint }` forgets it.

Foundry sends `meeting_ready` when analysis finishes and `approval_needed` when an agent asks.
Payloads are `{ type, id, title }`, encrypted aes128gcm (RFC 8291), so the distributor can't read
them. The endpoint is client-chosen: https only, checked by the SSRF guard at registration and sent
through `fetchScannableUrl` with redirects off. 404/410 marks it dead. Five per person at most.
VAPID keys are optional; without them most distributors still accept the message.
Code: `src/server/os/push.ts`. Table: `OsPushSubscription` (additive).
