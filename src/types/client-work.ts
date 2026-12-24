import type { IntegrationProviderId } from "@/lib/integrations/providers";
import type { WorkCounts, WorkGroup } from "@/lib/tasks/client-work";
import type { TaskPriority, TaskStatus } from "@/types/tasks";

export interface ClientWorkItem {
  id: string;
  clientId: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  group: WorkGroup;
  /** Days late, waiting, stuck or left, by group. */
  days: number;
  /** Days past its due date, whichever group it's in. */
  late: number;
  /** What the client was asked for, when it's waiting on them or they've replied. */
  ask: string | null;
  people: { id: string; name: string; avatarUrl: string | null }[];
  /** The client's own tool it's linked to, and its key there ("ABC-12"). */
  tool: { provider: IntegrationProviderId; key: string | null } | null;
}

export interface ClientWorkClient {
  id: string;
  name: string;
  slug: string;
  open: number;
  counts: WorkCounts;
  /** Connected tools, and anything wrong with one. Problems only for Admins, who can fix them. */
  tools: { provider: IntegrationProviderId; problem: string | null; reviews: number }[];
}

export interface ClientWorkResponse {
  clients: ClientWorkClient[];
  items: ClientWorkItem[];
  /** More needed a look than are listed. The counts cover them all. */
  more: number;
}
