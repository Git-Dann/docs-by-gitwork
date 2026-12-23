/** Every adapter, by provider. A provider with no entry here is a type error (CLAUDE.md §445). */

import type { IntegrationProviderId } from "@/lib/integrations/providers";
import type { ProviderAdapter } from "@/server/integrations/adapters/types";
import { aiAdapter } from "@/server/integrations/adapters/ai";
import { airtableAdapter } from "@/server/integrations/adapters/airtable";
import { asanaAdapter } from "@/server/integrations/adapters/asana";
import { clickupAdapter } from "@/server/integrations/adapters/clickup";
import { feedAdapter } from "@/server/integrations/adapters/feed";
import { githubAdapter } from "@/server/integrations/adapters/github";
import { gitlabAdapter } from "@/server/integrations/adapters/gitlab";
import { jiraAdapter } from "@/server/integrations/adapters/jira";
import { linearAdapter } from "@/server/integrations/adapters/linear";
import { mondayAdapter } from "@/server/integrations/adapters/monday";
import { notionAdapter } from "@/server/integrations/adapters/notion";
import { pushAdapter } from "@/server/integrations/adapters/push";
import { trelloAdapter } from "@/server/integrations/adapters/trello";

export const ADAPTERS: Record<IntegrationProviderId, ProviderAdapter> = {
  JIRA: jiraAdapter,
  LINEAR: linearAdapter,
  GITHUB: githubAdapter,
  TRELLO: trelloAdapter,
  ASANA: asanaAdapter,
  CLICKUP: clickupAdapter,
  GITLAB: gitlabAdapter,
  NOTION: notionAdapter,
  AIRTABLE: airtableAdapter,
  MONDAY: mondayAdapter,
  PUSH: pushAdapter,
  FEED: feedAdapter,
  AI: aiAdapter,
};
