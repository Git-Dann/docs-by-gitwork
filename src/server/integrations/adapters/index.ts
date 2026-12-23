/** Every adapter, by provider. A provider with no entry here is a type error (CLAUDE.md §443). */

import type { IntegrationProviderId } from "@/lib/integrations/providers";
import type { ProviderAdapter } from "@/server/integrations/adapters/types";
import { aiAdapter } from "@/server/integrations/adapters/ai";
import { asanaAdapter } from "@/server/integrations/adapters/asana";
import { clickupAdapter } from "@/server/integrations/adapters/clickup";
import { feedAdapter } from "@/server/integrations/adapters/feed";
import { githubAdapter } from "@/server/integrations/adapters/github";
import { jiraAdapter } from "@/server/integrations/adapters/jira";
import { linearAdapter } from "@/server/integrations/adapters/linear";
import { trelloAdapter } from "@/server/integrations/adapters/trello";

export const ADAPTERS: Record<IntegrationProviderId, ProviderAdapter> = {
  JIRA: jiraAdapter,
  LINEAR: linearAdapter,
  GITHUB: githubAdapter,
  TRELLO: trelloAdapter,
  ASANA: asanaAdapter,
  CLICKUP: clickupAdapter,
  FEED: feedAdapter,
  AI: aiAdapter,
};
