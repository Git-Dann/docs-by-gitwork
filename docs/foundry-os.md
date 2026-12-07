# Foundry OS — the phone recorder

Foundry OS is an Android app (repo `Git-Dann/foundry-os-android`) that records on the phone,
offline, and syncs the recordings here. This page covers Foundry's side. The full plan, steps
1–17, is [`docs/plans/foundry-os-meeting-intelligence.md`](plans/foundry-os-meeting-intelligence.md).

**Status:** step 1 (sign-in + ingest + audio retention). Nothing transcribes yet: an uploaded
recording becomes a meeting that waits as `AWAITING_TRANSCRIPT` until step 3's worker exists.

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
  Settings → MCP as **Foundry OS** and is revoked there.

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

- **Private by default.** The meeting is `source: FOUNDRY_OS`, owned by the recorder, with no
  client, so Portal (which lists a client's meetings) never shows it.
- **Every lookup is by the caller's user and workspace.** Another person's id is a 404.
- `jobId` is the upload id.
- Segment bytes go through `src/server/blob-storage.ts`: the `OsUploadSegment.data` column with
  the default `postgres` driver, the bucket under `os-audio/<workspace>/<upload>/` with `s3`.
  Roughly 115 MB an hour of audio. Turn on the `s3` driver before heavy use.
- The reverse proxy must allow request bodies of at least the phone's segment size.

## Audio retention

`purgeExpiredOsAudio` (`src/server/os/audio-retention.ts`) runs in the daily `RETENTION_SWEEP`
job, beside the Dispatch chat purge. Audio is deleted **30 days after the upload completes**
(`OsUpload.audioDeleteAfter`). The meeting, transcript and analysis stay, and so do the segment
rows (index, size, hash), as the record of what was verified.

## Schema (additive)

- `Meeting.source` (`MeetingSource`, default `GOOGLE_MEET`, so no backfill), `durationMs`, `analysis`.
- `MeetingActionItem.dueDate`.
- New `OsUpload` and `OsUploadSegment`, with `OsUploadStatus`.
