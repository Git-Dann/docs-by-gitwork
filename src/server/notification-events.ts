/**
 * Notification event registry. Add new events here as modules grow.
 *
 * `events` keys in `NotificationPreference.events` and `Workspace.channelRoutes` reference
 * these IDs. Keep them stable — changing an ID orphans existing user preferences.
 */

/**
 * `push` is **browser** Web Push (VAPID). `mobile` is the Foundry **app on a phone**
 * (APNs). They are deliberately separate channels rather than one "push".
 *
 * ⚠️ Keeping them separate is what makes a phone quiet by default. Bridging APNs onto
 * the existing `push` channel would have turned on a phone notification for every event
 * already routed to it — which for an admin is ~51 a month, none of which anyone had
 * read. A phone is the most interrupting surface Foundry has, so an event reaches it
 * only by being listed explicitly below.
 */
export const NOTIFICATION_CHANNELS = ["email", "push", "slack", "inApp", "mobile"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_EVENTS = [
  // Pulse
  "pulse.scan_failed",
  "pulse.monitor_drift",
  // Study
  "study.report_ready",
  // Care
  "care.ticket_created",
  // A customer on one client's desk has been waiting past Care's own threshold (src/server/care-alerts.ts)
  "care.waiting_too_long",
  // A client's Care channel has stopped delivering, or started again (src/server/support-sync.ts)
  "care.connector_failing",
  // Docs
  "docs.viewed_by_client",
  "docs.signed",
  "docs.accepted",
  "docs.declined",
  // Team
  "team.member_added",
  // Tasks
  "tasks.assigned",
  "tasks.status_changed",
  "tasks.commented",
  "tasks.mentioned",
  "tasks.blocker_response",
  "tasks.client_request",
  "tasks.client_feedback",
  // Backstage
  "backstage.leave_submitted",
  "backstage.leave_decided",
  "backstage.expense_submitted",
  "backstage.expense_decided",
  // Scribe / meetings
  "meetings.notes_ready",
  // Portal / clients
  "clients.onboarded",
  // A client data feed Foundry pulls on a schedule has stopped working (src/server/wedge-course-feed.ts)
  "clients.feed_failing",
  // A client's uptime monitor went down / came back, or monitors stopped being checked (src/server/wiki-monitors.ts)
  "clients.monitor_alert",
  // You were @mentioned in a reply on a client's request (src/server/wiki-intake-reply-notify.ts)
  "wiki.request_mention",
  // A client changed their own Board or plan: renamed or moved a release, hid or deleted a card,
  // added or removed a page. One row per client per day, in-app only (§285,
  // src/server/board-activity-notify.ts). A NEW request or card is still tasks.client_request.
  "wiki.board_activity",
  // Foreman (daily delivery-risk watchdog)
  "foreman.digest",
  // Provenance: a kept-current countermark was re-examined and its grade changed, or the
  // re-examination failed / paused (src/server/provenance/recheck.ts)
  "provenance.recheck",
  // HR's Monday digest: what's coming up, to check and incomplete (src/server/hr/digest.ts)
  "hr.weekly_digest",
  // A message a person wrote and addressed to you (src/server/team-messages.ts)
  "team.message",
  // The platform needs a look: a scheduled job stopped, the disk is filling, a backup failed
  // (src/server/ops-alert.ts)
  "system.ops_alert",
  // AI spend has crossed 50/80/95% of the budget in Dispatch → Settings (src/server/dispatch/assistant/budget.ts)
  "ai.budget_alert",
  // A business's own Slack or GitHub stopped accepting Foundry's access: once per break, to its
  // Super Admins (src/server/connections/health-alerts.ts, §424). Never Gitwork.
  "integrations.needs_reconnect",
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

/**
 * Default per-event channel routing. The single source of truth for both the dispatcher
 * (`src/server/notifications.ts`) and the preferences route's lazy-create. A user's saved
 * `NotificationPreference.events` overrides this per event.
 *
 * Channels: `inApp` (the bell + feed), `push` (native Web Push, VAPID) and `slack` are wired.
 * EVERY event includes `inApp` — it's the baseline that always works. `push` is added
 * to directed/actionable events (someone assigned you work, decided your request, a client
 * needs something) so devs are interrupted only when it matters; informational events stay
 * in-app. `email` routing through the dispatcher is still deferred (listing it is harmless —
 * the dispatcher no-ops on unwired channels); some approval events keep an `email` hint for
 * when it lands. A user's saved `events` override this per event.
 *
 * `slack` is the exception to that override: it posts ONCE to `Workspace.channelRoutes[event]`
 * and is read from THIS map only, never from a user's preferences — a shared channel is a
 * workspace decision, not a personal one. Adding `slack` to an event with no configured route
 * is a no-op, so it's safe to declare ahead of the channel being picked.
 */
export const DEFAULT_EVENT_ROUTING: Record<NotificationEvent, NotificationChannel[]> = {
  "pulse.scan_failed": ["inApp", "push", "email"],
  "pulse.monitor_drift": ["inApp", "push", "email"],
  "study.report_ready": ["inApp", "email"],
  "care.ticket_created": ["inApp", "push"],
  // Care measured this all along and said nothing: LONG_WAIT_HOURS is its own alarm threshold and
  // nothing was attached to it, so the chip went amber on a screen nobody had open. Once per
  // outage, to whoever may run Care — not a channel, because one client's queue is not news.
  "care.waiting_too_long": ["inApp", "push"],
  // A channel that has stopped delivering makes an empty queue look like a quiet week, which is
  // the thing a support desk most needs to be wrong about never. Follows clients.monitor_alert:
  // posts to channelRoutes["care.connector_failing"] as well as admins' devices, and is a
  // documented silent no-op until a channel is configured.
  "care.connector_failing": ["inApp", "push", "slack"],
  "docs.viewed_by_client": ["inApp"],
  "docs.signed": ["inApp", "email"],
  "docs.accepted": ["inApp", "push"],
  "docs.declined": ["inApp", "push"],
  "team.member_added": ["inApp"],
  "tasks.assigned": ["inApp", "push"],
  "tasks.status_changed": ["inApp", "push"],
  "tasks.commented": ["inApp", "push"],
  "tasks.mentioned": ["inApp", "push"],
  "tasks.blocker_response": ["inApp", "push"],
  "tasks.client_request": ["inApp", "push"],
  "tasks.client_feedback": ["inApp", "push"],
  "backstage.leave_submitted": ["inApp", "email"],
  "backstage.leave_decided": ["inApp", "push"],
  "backstage.expense_submitted": ["inApp", "email"],
  "backstage.expense_decided": ["inApp", "push"],
  "meetings.notes_ready": ["inApp"],
  "clients.onboarded": ["inApp"],
  // Fires ONCE per outage (when a feed goes from healthy to failing), not every hour it
  // stays down. A client's data silently not arriving is the failure this exists to end —
  // Big Wedge's course requests stopped for two months and the client had to tell us.
  "clients.feed_failing": ["inApp", "push"],
  // A client's service is down (or back), or monitoring itself has stopped. Fellas Loaded was
  // down with Google Cloud in Oct 2026 and the client told us first. Posts to
  // channelRoutes["clients.monitor_alert"] (Gitwork's ops channel) as well as admins' devices.
  "clients.monitor_alert": ["inApp", "push", "slack"],
  // To admins only, once per problem and once when it clears. The Slack copy goes through
  // SLACK_OPS_WEBHOOK_URL (src/server/ops-alert.ts), not a channel route.
  "system.ops_alert": ["inApp", "push"],
  // To Super Admins only (spend is theirs to see), once per level per budget period.
  "ai.budget_alert": ["inApp", "push"],
  // In-app + push, and an email sent directly by the health check (the dispatcher's email channel
  // is still deferred, so "email" is not listed here, or it would one day send twice).
  "integrations.needs_reconnect": ["inApp", "push"],
  // Directed at one person, by name, in a conversation a client may be waiting on —
  // the same weight as being @mentioned on a task.
  "wiki.request_mention": ["inApp", "push"],
  // The client tidying their own plan is worth knowing, not worth a ping: in-app only, grouped
  // to one row a client a day, and in the bell's Clients tab, not For you (§285).
  "wiki.board_activity": ["inApp"],
  // Directed at admins each morning — in-app feed + a native push so it lands on the phone,
  // plus a single post to `channelRoutes["foreman.digest"]` when one is configured, so the
  // delivery picture shows up where the team already is rather than only inside Foundry.
  "foreman.digest": ["inApp", "push", "slack"],
  // To holders of provenance.issue. In-app + push: a grade change or a failed re-examination
  // needs someone to look before the old mark lapses. Never Slack: it names client software.
  "provenance.recheck": ["inApp", "push"],
  // In-app only: the same digest is also emailed directly by src/server/hr/digest.ts (the
  // dispatcher's email channel is still deferred), so listing "email" here would one day
  // send it twice. Never Slack: it names people and what their records lack.
  "hr.weekly_digest": ["inApp"],
  // ⚠️ The ONLY event routed to `mobile`, and the reason that channel exists.
  //
  // Everything else in this table is something the system noticed. This is the one
  // thing a person deliberately wrote, addressed to named people, and chose to send —
  // so it is the one case where interrupting a phone is the point rather than a side
  // effect. It keeps `inApp` too: an alert that is swiped away must still be readable
  // afterwards, which for a weekly summary is most of its value.
  //
  // Adding `mobile` to anything else is a decision, not a tweak — see
  // src/server/__tests__/mobile-channel-quiet.test.ts.
  "team.message": ["inApp", "push", "mobile"],
};
