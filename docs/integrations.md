# Integrations

A client's own tools, feeding their Foundry board. Where: a client's page in Portal, **Edit client →
Integrations → Add**. Admins and Super Admins only. History: §193, §445, §447, §448, §452.

## What can be added

| Tool | How the client connects | One connection covers |
|---|---|---|
| Jira | Signs in to Atlassian and approves | A project |
| Linear | Pastes a personal API key that can edit issues | A team |
| GitHub Issues | Pastes a fine-grained token (Issues, read and write) | A repository |
| Trello | Pastes an API key and token | A board |
| Asana | Pastes a personal access token | A project |
| ClickUp | Pastes a personal API token | A list |
| GitLab | Pastes a personal access token (api) | A gitlab.com project |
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

### How soon (§480)

| | Changed here | Changed in the tool |
|---|---|---|
| monday.com | within 5 minutes | within 5 minutes, if it agrees to tell us; otherwise 30 |
| Jira, Linear, Trello, Asana, ClickUp | within a minute | seconds, if the tool agrees to tell us; otherwise the regular check |
| GitHub, GitLab | within a minute | within 5 minutes: being told would mean adding a webhook to the client's repo, and we don't |
| Notion | within a minute | up to 5 minutes |
| Airtable | within 5 minutes | up to 3 hours |

The regular check (`/api/cron/integrations-sync`) is every five minutes, monday.com every 30 and
Airtable every three hours, as those two limit how often they can be asked. Theirs are gathered up for
five minutes for the same reason, and any tool that says "slow down" is left alone for 30. It runs
whether or not the tool tells us, so a lost notification only means waiting for it. **Sync now** doesn't wait. The
AI collector runs when you press **Read again**.

A tool is only asked to tell us when **Send changes** is on: otherwise the client has been told
nothing of theirs is touched. The row says "tells us as things change" once one has really arrived.
If it never does, the connected account probably isn't allowed to ask: Linear wants a workspace
admin. Jira allows five
for each person on a site. The reason is kept in `IntegrationConnection.hookError`, and it's asked
again weekly, or straight after a reconnect.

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
name we know.

When that picks the wrong one, press **Match columns** on the row (§481). Each field can be left on
Automatic (it says which column that is), given a column, or not read at all: then what's on our
card is left alone. A column given to one field isn't used for another. Changes go back to the same
column. If the client renames it, that field goes back to Automatic. An automation ("Anything
else") names its own fields, so it has nothing to match.

A change goes back to the column it was read from (§453):

- No such column: the field stays on our card. A formula, people or tags column can't be set, and
  the card says so.
- Status, priority and release only ever get an option the column already has.
- The only pick-list is changed as the status only if its options read like one, and the only date
  only if it isn't called something like Start date. Otherwise the field stays on our card.
- A date range keeps its start and a time its time of day (it can show an hour out if the clocks
  change in between). A date before the start is refused.
- Notion words or a monday.com long text with formatting aren't touched.
- On a monday.com board with no status column, the group is the status, and the item moves group.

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
   - `writer` (optional) to send changes back: `makeWriter` (`adapters/writer.ts`) does the reading
     back and the refusing; a tool says how to fetch, change and create one item. Set `writes: true`
     and add a stand-in to `two-way-tools.ts`: the same tests then run against it. For a tool with
     the client's own columns, `table.ts` decides which column gets what.
   - `columns` (only if they're the client's own) lists them for Match columns. Set
     `ownColumns: true`, and pass `parseChoices(config)` to `rowItem` and `columnFor`.
   - `people` (optional) lists who an item can be given to, for Match people. Set `assigns` to `one`
     or `many`, give each item its `people` (`itemPeople`), and use `peopleFor` in the writer. Add
     `on` and `give` to its stand-in and the same tests run.
   - `hooks` (optional) to be told of changes: how to ask, how to cancel, how to tell a real call,
     and which items it names. It needs a `writer`, whose `read` fetches the item. Add it to
     `hooks.test.ts`.
4. A test of its real replies in `adapters.test.ts` or `adapters-tables.test.ts`. The second also
   puts every adapter through nonsense replies and a refused key by itself.

The picker, the connect page, matching, review, releases, the request validation and the MCP tools
need no change.

## Changes going back to the client's tool (§447, §452, §453)

Two-way: Jira, Linear, GitHub, GitLab, Trello, Asana, ClickUp, Notion, Airtable and monday.com.
Feeds, automations and the AI collector only feed the board: what's changed in Foundry stays there.

**What goes back**, within five minutes (monday.com 30, Airtable three hours; **Sync now** is at once): a linked card's title, description, status, priority, due
date, release and who's on it (see People below), whoever changed them (the team, the client on their wiki board, Dispatch). In the
tool's history the change is by whoever connected it, which is why a shared user is a good idea.

**What never does by itself**: a note on a card. It goes only when whoever writes it ticks **Also send
this note to Jira** (or whichever tool): see Comments below.

**What never does**: subtasks, files, deleting or archiving, a release's own name and dates, and any card
nobody chose to add. Foundry never makes a list, section, status or label in a client's tool.

| Tool | Status goes to | Priority goes to | Due date | Release |
|---|---|---|---|---|
| Jira | The next step in their workflow | Priority | Yes | Fix version |
| Linear | A status of the team's | Priority | Yes | Project |
| GitHub | Open or closed, and a status label if they have one | A priority label if they have one | No place for it: stays here | Milestone |
| GitLab | Open or closed, and a status label if they have one | A priority label if they have one | Yes | Milestone |
| Trello | A list; Done also ticks the card | A priority label if they have one | Yes | No |
| Asana | A section; Done also ticks the task | No place for it: stays here | Yes | No |
| ClickUp | A status of the list's | Priority | Yes | No |
| Notion, Airtable, monday.com | An option in their column, or a Done tick box; a group on a monday.com board without one | An option in their column | Their date column | An option in their column |

- **Add to Jira (Linear, Trello...)**: on a card that isn't linked, an Admin has this button. It's
  the only way a Foundry card gets into a client's tool.
- **On or off**: **Send changes**, on the connection. It's on for a new connection. One made before
  December 2026 stays off until somebody turns it on, and may need a new key: see below. Turning it
  on starts from that moment: what already differs is left alone.
- **The key has to be able to edit.** The connect page asks for one. With a key that can only read,
  the connection says so once, changes wait, and everything still arrives. Reconnect with a better
  key and they go.
- **When both sides changed the same thing**, the client's tool wins and a note on the card says
  what we had.
- **When the tool won't take a change**, the card keeps it, a note on the card says why, and the
  connection lists the card. Fix it there, or press **Sync now** to try again.

⚠️ ClickUp's rich extras (mentions, banners, colours) don't survive a description edited in Foundry:
we only get its Markdown. Edit those in ClickUp.

## People (§484)

Jira, Linear, GitHub, GitLab, Trello, Asana and ClickUp. Not Notion, Airtable, monday.com, feeds or
automations.

Give work to one of the team in the client's tool and the card here is theirs too, and with **Send
changes** on, the other way round. It only ever concerns people matched to somebody in the team:

- **Matched by itself** when it's certain: the same email, the same GitHub login as on their Staff
  record, or the same full name with nobody else sharing it. Looked at again once a day.
- **Match people**, on the connection, for the rest: a row for each of the team. Most tools don't
  give out email addresses, so expect to do this once. **Not matched** sticks too.
- **The client's own people are never moved.** Where an item has room for one person (Jira, Linear,
  Asana, and GitLab, where more is a paid extra) and one of theirs has it, giving the card to
  somebody here stays here, and a note on the card says who has it. Trello, GitHub and ClickUp have
  room for both.
- **Nobody the tool doesn't know comes off a card** because of what happens there. With room for one,
  a card here can have several people on it: the tool has whichever of them it had.
- **Nothing moves when people are first matched**, or the matches change: an empty card is filled in,
  and what already differs stays as it is on both sides until somebody changes it.
- Somebody given work there is told, as if it had been given here. Not on the first sync.

Names are kept with the match. Email addresses are only compared, never kept.

## Comments (§483)

Jira, Linear, GitHub, GitLab, Trello, Asana, ClickUp and monday.com. Not Notion or Airtable.

- **In**: what's said on a linked item appears in the card's notes, with their name and the tool's,
  and the people on the card are told. It starts when the connection is made: older conversations
  stay in the tool. This happens whether or not Send changes is on.
- **Out**: only a note somebody ticked the box for. The box is never ticked already and clears after
  each note. It shows when the card is linked and Send changes is on. Notes from Slack, Dispatch and
  MCP always stay in Foundry.
- It's added there by whoever's key is connected, so it opens with who wrote it: "Sam Jones
  (Gitwork):". People mentioned with @ are named, without tagging anybody there.
- It's sent once. If that fails the note says why, with **Send again**.
- **Left out**: Jira comments limited to a role or marked internal, GitLab internal notes, and
  anything a tool writes by itself. GitLab runs a line that starts with / as a command, so a note
  with one isn't sent.
- Editing or deleting a comment on either side doesn't change the other.
- Asana doesn't count a comment as the task changing, so one there arrives when Asana tells us, or
  the next time the task changes. That needs Send changes on.
- A key that can't read comments is said on the connection, and the cards carry on.

| It says | What to do |
|---|---|
| Can't move this from To Do to Done in one step | Their Jira workflow has steps between. Move it in Jira |
| More than one status (list, section) for Doing | Move it there, or say which with **Say where they go**. We never guess, and never pick "Won't do" or "Cancelled" |
| No list for Doing | None of theirs reads as Doing. **Say where they go** tells us which one is |
| Has a table / has formatting, which ours would remove | Edit the description there |
| Too long for us to hold | We'd be cutting it short. Change it there |
| Would run the lines that start with / | GitLab treats those as commands. Take the slash off |
| Its "…" label decides this there | That label isn't only a status or priority, so we leave it alone. Change it there |
| Isn't allowed to change this one | The account that connected can edit other items but not this. Change it there, or give that account access |
| Kept its own | The tool answered yes and did nothing: the account that connected may not set that field |
| In 2 versions, and ours would replace them all | Change the fix versions in Jira |
| Now in a release Foundry doesn't have | The client moved it to one that's archived, or that isn't a release here. Change it there |
| That release isn't in Jira | Make a version with that name in Jira, then edit the card or press **Sync now** |
| Isn't there any more | It was deleted, or moved out of what was connected |
