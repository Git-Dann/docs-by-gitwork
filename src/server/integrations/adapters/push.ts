/** Work an automation sends to an address of ours (CLAUDE.md §448). Nothing to read: it arrives (push.ts). */

import type { ProviderAdapter } from "@/server/integrations/adapters/types";

export const pushAdapter: ProviderAdapter = {
  provider: "PUSH",
  oldestFirst: false,
  async account() {
    return null;
  },
  async listScopes() {
    return [];
  },
  async *items() {},
};
