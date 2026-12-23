# Integrations

A client's own tools, feeding their Foundry board. Where: a client's page in Portal, **Edit client →
Integrations → Add**. Admins and Super Admins only. History: §193, §445, §447, §448.

## What can be added

| Tool | How the client connects | One connection covers |
|---|---|---|
| Jira | Signs in to Atlassian and approves | A project |
| Linear | Pastes a personal API key | A team |
| GitHub Issues | Pastes a fine-grained token (Issues, read) | A repository |
| Trello | Pastes an API key and token | A board |
| Asana | Pastes a personal access token | A project |
| ClickUp | Pastes a personal API token | A list |
| GitLab | Pastes a personal access token (read_api) | A gitlab.com project |
| Notion | Pastes an integration secret, and adds that integration to the database | A database |
| Airtable | Pastes a personal access token | A table |
| monday.com | Pastes a personal API token | A board |
| Anything else (shown as Automation) | You paste an address of ours into Zapier, Make, n8n or their code | What's sent to it |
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

Connected tools sync every five minutes (`/api/cron/integrations-sync`), except two that limit how
often they can be asked: monday.com every 30 minutes and Airtable every three hours. **Sync now**
doesn't wait. The AI collector runs when you press **Read again**.

## Which one to pick

1. The tool is in the list: use it. The client pastes a key and picks what to share.
2. It isn't, but Zapier, Make or n8n can reach it: **Anything else**.
3. It can give out a JSON or CSV address (a published sheet, an export link): **Data feed**.
4. It's a document, a page or an email: **AI collector**.

## Where statuses go (§448)

Jira, Linear, GitHub and GitLab say which of their statuses mean started or finished. Trello lists,
Asana sections, and the statuses in ClickUp, Notion, Airtable, monday.com, a feed or an automation
are only names, so each is guessed from its words ("In progress" is Doing, "QA" is In review).

One that isn't recognised goes in To do, and the connection says so. **Say where they go** lists
every status it has seen; choose a column for each and Save. Everything is read again and the cards
move, except any that somebody has moved in Foundry since. An address can't be read again, so there
it applies to what's sent next. Something ticked off as done stays Done whatever list it's in.

## Releases and timelines (§448)

What the tool plans by becomes the releases on the client's Plan, with its dates, and each card
goes into its release. A date moved there moves the bar here.

| Tool | A release is | Dates |
|---|---|---|
| Jira | A fix version | Start and release |
| Linear | A project | Start and target |
| GitHub | A milestone | Due |
| GitLab | A milestone, the group's too | Start and due |
| Notion, Airtable, monday.com, feeds, Anything else | A column called Release, Fix version, Milestone, Sprint, Iteration or Launch | None: set them in Foundry |

- One that's here already (the same version number, or the same name) is linked, and only its empty
  dates are filled. If two here could be it, neither is linked and the connection says so.
- Not brought in: archived ones, and ones that went out more than 90 days ago.
- Dates and names changed in Foundry stay in Foundry. If the tool then changes the same one, it wins.
- A release deleted here stays deleted, and its cards keep their version in the client's tool.
- **An epic in Jira** becomes a product card and its issues link to it. ⚠️ A product card's
  description is shown to the client. That's safe here because it's the client's own text: a card
  that was already on the board is never turned into one.

## Anything else: sending work to an address

**Add → Anything else**, say where the work comes from, and an address is shown once. Paste it into the webhook step and send a POST, as
JSON or a form:

```json
{ "id": "42", "title": "Rebuild the checkout page", "status": "In progress", "due": "2027-01-31", "release": "Version 2.1" }
```

- Only `title` is needed the first time. With an `id`, sending it again updates that card, and only
  the fields that were sent: `{ "id": "42", "status": "Done" }` moves it and touches nothing else.
- Also read: `description`, `priority`, `url`, `key`, `parent`. Send `""` or `null` to clear a date,
  description or release. Up to 200 items at a time, as a list or `{ "items": [...] }`.
- The answer says what happened: `created`, `matched`, `updated`, `toReview`, `problems`.
- The address is the password. **New address** replaces it and the old one stops at once.

## Columns in Notion, Airtable, monday.com and feeds

Read by name (Status, Stage, Priority, Due date, Deadline, Description, Notes and so on). In the
three tools, a single status or date column counts whatever it's called; with several, one needs a
name we know. Renaming the column there is the fix. There's no screen for choosing columns.

## When something's wrong

- **Needs reconnecting**: the tool refused the key. Press **Reconnect** and send the new link.
- **A red line on the row**: the last run failed; it says why, and the next run tries again.
- **"N items were left out"** on a collector: the AI couldn't show the words it took them from.
- Disconnecting deletes the key and keeps the cards. Connecting the same project again picks up the
  same cards.

## Adding a tool

About 100 lines for a tool with an API and a key. `gitlab.ts` is the one to copy for an issue
tracker, `airtable.ts` for a table whose columns are the client's own.

1. A value in `IntegrationProvider` (`prisma/schema.prisma`).
2. An entry in `src/lib/integrations/providers.ts`: names, the fields to paste, the steps, and
   `every` if the tool limits calls.
3. An adapter in `src/server/integrations/adapters/`, registered in `index.ts`:
   - `account` and `listScopes`: whose key it is, and what can be connected;
   - `items`: yield each one. Oldest change first (`oldestFirst: true`) if the tool can, so a run
     that's cut short carries on. `itemFields` turns any status, priority and date into ours, and
     `rowItem` does it for a row with unknown columns;
   - `releases` (optional): what it plans by. Set `releaseId` on items, or `releaseName` too if the
     tool can't list them; `epicId` and `isEpic` if it has epics;
   - `writer` (optional) to send changes back: read, send, create. Set `writes: true`.
4. A test of its real replies in `adapters.test.ts` or `adapters-tables.test.ts`. The second also
   puts every adapter through nonsense replies and a refused key by itself.

The picker, the connect page, matching, review, releases, the request validation and the MCP tools
need no change.

## Changes going back to Jira (§447)

Jira is two-way. Every other tool only feeds the board: what's changed in Foundry stays there.

**What goes back**, within five minutes: a linked card's title, description, status, priority, due
date and release, whoever changed them (the team, the client on their wiki board, Dispatch). In Jira's
history the change is by the person who connected it, which is why the connect page suggests a
shared user.

**What never does**: notes on a card (Foundry can't mark one as safe for the client to read),
assignees, subtasks, files, deleting or archiving, a release's own name and dates, and any card
nobody chose to add.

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
| In 2 versions, and ours would replace them all | Change the fix versions in Jira |
| Now in a release Foundry doesn't have | The client moved it to a version that's archived, or that isn't a release here. Change it in Jira |
| That release isn't in Jira | Make a version with that name in Jira, then edit the card or press **Sync now** |
| Isn't allowed / doesn't let this be changed | The account that connected needs edit permission there |
| Isn't in Jira any more | It was deleted, or moved to a project we weren't given |
