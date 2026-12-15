/**
 * What Demo Co is seeded with (§361). Every name is invented and every address is on an
 * `.example` domain, which never resolves, so nothing here can reach a real person or site.
 * Days are relative to the moment it's seeded, so the demo always has something due today.
 */

export const DEMO_WORKSPACE_SLUG = "demo-co";
export const DEMO_WORKSPACE_NAME = "Demo Co";

export interface DemoWorkspaceStatus {
  exists: boolean;
  id: string | null;
  name: string;
  /** The caller is an active member, so it's in their business switcher. */
  member: boolean;
}

type TaskStatus = "BACKLOG" | "TODO" | "DOING" | "IN_REVIEW" | "DONE";

export interface DemoTaskSpec {
  title: string;
  description?: string;
  status: TaskStatus;
  priority?: "LOW" | "MEDIUM" | "HIGH";
  /** Negative is overdue. Undefined is undated. */
  dueInDays?: number;
  /** Assigned to the person who made Demo Co, so My work and the Desk have something in them. */
  mine?: boolean;
  /** A "what we need from you" ask, shown on the client's Requests page. */
  blockedReason?: string;
}

export interface DemoClientSpec {
  name: string;
  slug: string;
  website: string;
  status?: "ACTIVE" | "LEAD";
  leadStage?: "NEW" | "CONTACTED" | "DISCOVERY" | "PROPOSAL_SENT" | "IN_DISCUSSION";
  leadValue?: number;
  leadSource?: string;
  tasks: DemoTaskSpec[];
}

export const DEMO_CLIENTS: DemoClientSpec[] = [
  {
    name: "Fairway Nine",
    slug: "fairway-nine",
    website: "https://fairwaynine.example",
    tasks: [
      { title: "Tee-time booking: confirm a slot by email", status: "DOING", priority: "HIGH", dueInDays: 1, mine: true },
      { title: "Members' handicap sync with the club system", status: "TODO", dueInDays: 4, mine: true },
      {
        title: "App Store listing",
        status: "TODO",
        dueInDays: 6,
        blockedReason: "We need the club's App Store Connect access and the final app icon.",
      },
      { title: "Course map: tap a hole for its yardage", status: "IN_REVIEW", dueInDays: 2 },
      { title: "Push notification when a booking changes", status: "BACKLOG" },
      { title: "Sign-in with a membership number", status: "DONE" },
    ],
  },
  {
    name: "Northwind Labs",
    slug: "northwind-labs",
    website: "https://northwindlabs.example",
    tasks: [
      { title: "Usage report export as CSV", status: "DOING", dueInDays: -2, mine: true, priority: "HIGH" },
      { title: "Load test the reporting API at 200 requests a second", status: "TODO", dueInDays: 3 },
      { title: "Move background jobs onto the queue", status: "IN_REVIEW", dueInDays: 1, mine: true },
      { title: "Audit log for admin changes", status: "BACKLOG" },
      { title: "Single sign-on with the customer's identity provider", status: "DONE" },
    ],
  },
  {
    name: "Cadenza",
    slug: "cadenza",
    website: "https://cadenza.example",
    tasks: [
      { title: "Lesson booking calendar for teachers", status: "TODO", dueInDays: 5, mine: true },
      { title: "Stripe payouts to teachers", status: "DOING", dueInDays: 2 },
      { title: "Practice log with weekly streaks", status: "BACKLOG" },
      {
        title: "Brand refresh on the marketing site",
        status: "TODO",
        blockedReason: "Waiting on the new logo files and the colour palette from your designer.",
      },
    ],
  },
];

export const DEMO_LEADS: Array<DemoClientSpec & { followUp: { title: string; dueInDays: number } }> = [
  {
    name: "Brightwell",
    slug: "brightwell",
    website: "https://brightwell.example",
    status: "LEAD",
    leadStage: "PROPOSAL_SENT",
    leadValue: 18_000,
    leadSource: "Referral",
    tasks: [],
    followUp: { title: "Chase Brightwell on the proposal", dueInDays: -1 },
  },
  {
    name: "Halden Studio",
    slug: "halden-studio",
    website: "https://haldenstudio.example",
    status: "LEAD",
    leadStage: "DISCOVERY",
    leadValue: 9_500,
    leadSource: "Website",
    tasks: [],
    followUp: { title: "Send Halden the discovery call notes", dueInDays: 0 },
  },
];

export const DEMO_MEETINGS: Array<{
  clientSlug: string;
  title: string;
  daysAgo: number;
  attendees: string[];
  summary: string;
  decisions: string[];
  actions: string[];
}> = [
  {
    clientSlug: "fairway-nine",
    title: "Fairway Nine weekly check-in",
    daysAgo: 2,
    attendees: ["priya@fairwaynine.example", "ops@fairwaynine.example"],
    summary:
      "Booking confirmations are working in testing. The club wants the App Store listing live before the spring open day, which depends on their App Store Connect access. Handicap sync is next.",
    decisions: ["Launch on the App Store before the open day", "Handicap sync runs nightly, not live"],
    actions: ["Send the club the App Store Connect invite steps", "Share a TestFlight build with the committee"],
  },
  {
    clientSlug: "northwind-labs",
    title: "Northwind reporting review",
    daysAgo: 5,
    attendees: ["sam@northwindlabs.example"],
    summary:
      "The CSV export is the most asked-for feature from Northwind's customers. Load testing showed the reporting API slows past 150 requests a second; moving background jobs onto the queue should fix it.",
    decisions: ["Ship the CSV export before the load-test work"],
    actions: ["Run the load test again once the queue change is merged"],
  },
];

export const DEMO_COMMITMENTS: Array<{
  title: string;
  source: "gmail" | "slack" | "meeting";
  quote: string;
  counterpart: string;
  evidenceLabel: string;
  dueInDays: number;
}> = [
  {
    title: "Send Fairway the revised timeline",
    source: "gmail",
    quote: "I'll get the revised timeline over to you by Thursday.",
    counterpart: "Priya at Fairway Nine",
    evidenceLabel: "Your sent email",
    dueInDays: 2,
  },
  {
    title: "Share the load-test results with Northwind",
    source: "meeting",
    quote: "We'll share the numbers as soon as the next run is done.",
    counterpart: "Sam at Northwind Labs",
    evidenceLabel: "Northwind reporting review",
    dueInDays: 4,
  },
];
