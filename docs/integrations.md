# Integrations

A client's own tools, feeding their Foundry board. Where: a client's page in Portal, **Edit client →
Integrations → Add**. Admins and Super Admins only. History: §193 and §443.

## What can be added

| Tool | How the client connects | One connection covers |
|---|---|---|
| Jira | Signs in to Atlassian and approves | A project |
| Linear | Pastes a personal API key | A team |
| GitHub Issues | Pastes a fine-grained token (Issues, read) | A repository |
| Trello | Pastes an API key and token | A board |
| Asana | Pastes a personal access token | A project |
| ClickUp | Pastes a personal API token | A list |
| Data feed | Gives an address returning JSON or CSV | That address |
| AI collector | Nobody: you give it links or text | What you gave it |

Add makes a link. Send it to the client, or open it yourself. It works for 14 days and once: when
a project is picked, the link is spent.

## What happens to each item

1. **It has a card already** (linked before): what changed in the tool comes across. If both sides
   changed the same thing, the client's tool wins and a comment on the card says what Foundry had.
2. **One card has exactly its title**: they're linked. The card isn't changed.
3. **It's close to a card, or two cards share its title**: it waits under **Review**.
4. **Nothing like it**: a new card. From the AI collector it waits under Review instead, always.

Connected tools sync every five minutes (`/api/cron/integrations-sync`). The AI collector runs when
you press **Read again**.

## When something's wrong

- **Needs reconnecting**: the tool refused the key. Press **Reconnect** and send the new link.
- **A red line on the row**: the last run failed; it says why, and the next run tries again.
- **"N items were left out"** on a collector: the AI couldn't show the words it took them from.
- Disconnecting deletes the key and keeps the cards. Connecting the same project again picks up the
  same cards.

## Adding a tool

1. A value in `IntegrationProvider` (`prisma/schema.prisma`).
2. An entry in `src/lib/integrations/providers.ts`: names, the fields to paste, the steps.
3. An adapter in `src/server/integrations/adapters/`: list what can be connected, and yield items.
4. Tests in `src/server/integrations/__tests__/adapters.test.ts`.

The card, the connect page, matching, review and the MCP tools need no change.

## Not built

Nothing is written back to any tool. Changes made in Foundry stay in Foundry.
