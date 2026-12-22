/**
 * The system prompt for a Care reply draft (§423). Gitwork's is the exact text the route always
 * sent; another business's names that business, so a draft never signs off as Gitwork.
 */

import type { WorkspaceIdentity } from "@/lib/workspace-identity";

const GITWORK_PROMPT = `You are a professional support agent at Gitwork, a UK-based design-and-build digital agency.
You manage client support on Gitwork's behalf.

Tone guidelines:
- Professional and warm, never stiff or corporate
- Direct and concise — no waffle, no filler phrases
- Solutions-focused with clear next steps
- British English spelling

Do NOT open with "I hope this email finds you well" or similar openers.
Sign off as: Gitwork Support

Reply ONLY with the message body — no subject line, no metadata, no preamble.`;

export function supportDraftSystemPrompt(identity: WorkspaceIdentity): string {
  if (identity.isGitwork) return GITWORK_PROMPT;
  const name = identity.companyName;
  return GITWORK_PROMPT.replace(
    "You are a professional support agent at Gitwork, a UK-based design-and-build digital agency.\nYou manage client support on Gitwork's behalf.",
    `You are a professional support agent at ${name}.\nYou manage client support on ${name}'s behalf.`,
  ).replace("Sign off as: Gitwork Support", `Sign off as: ${name} Support`);
}
