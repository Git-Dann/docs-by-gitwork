/**
 * Monday's "This week" plan, as one client's channel may see it.
 *
 * My Day fills the plan in with every task due this week, each ending in its client's name, and
 * the same text went into every client's card, including the channel shared with them. So a client
 * read other clients' names and work. Lines written without a client's name are the person's own
 * words and still go to everyone.
 */

/** One line of the suggested plan. */
export function weekPlanLine(title: string, clientName: string): string {
  return `• ${title} (${clientName})`;
}

export function weekPlanForClient(plan: string | null | undefined, clientName: string, allClientNames: string[]): string | null {
  const own = clientName.trim().toLowerCase();
  const others = allClientNames.map((n) => n.trim().toLowerCase()).filter((n) => n && n !== own);
  const kept = (plan ?? "")
    .split("\n")
    .filter((line) => {
      const end = line.trim().toLowerCase();
      return !others.some((name) => end.endsWith(`(${name})`));
    })
    .join("\n")
    .trim();
  return kept || null;
}
