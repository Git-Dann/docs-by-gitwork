# Integrations

A client's own tools, feeding their Foundry board. Where: a client's page in Portal, **Edit client →
Integrations → Add**. Admins and Super Admins only. History: §193 and §445.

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

## Changes going back to Jira (§447)

Jira is two-way. Every other tool only feeds the board: what's changed in Foundry stays there.

**What goes back**, within five minutes: a linked card's title, description, status, priority and
due date, whoever changed them (the team, the client on their wiki board, Dispatch). In Jira's
history the change is by the person who connected it, which is why the connect page suggests a
shared user.

**What never does**: notes on a card (Foundry can't mark one as safe for the client to read),
assignees, subtasks, files, deleting or archiving, and any card nobody chose to add.

- **Add to Jira**: on a card that isn't linked, an Admin has an **Add to Jira** button. That's the
  only way a Foundry card gets into a client's Jira.
- **On or off**: the switch on the connection. It's on for a new connection. Turning it on later
  starts from that moment: what already differs is left alone.
- **When both sides changed the same thing**, Jira wins and a note on the card says what we had.
- **When Jira won't take a change**, the card keeps it, a note on the card says why, and the
  connection lists the card. Fix it in Jira, or press **Sync now** to try again.

| It says | What to do |
|---|---|
| Can't move this from To Do to Done in one step | Their workflow has steps between. Move it in Jira |
| More than one status for Done | Move it in Jira. We never guess, and never pick "Won't do" |
| Jira's version has a table, which ours would delete | Edit the description in Jira |
| Isn't allowed / doesn't let this be changed | The account that connected needs edit permission there |
| Isn't in Jira any more | It was deleted, or moved to a project we weren't given |
