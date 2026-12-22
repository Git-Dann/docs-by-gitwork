# Google Workspace Marketplace: Foundry

What to paste into the Google Workspace Marketplace SDK for Foundry as a **web app**: people
sign in with Google, see their calendar in Foundry, and save Foundry documents to their Drive.
It uses the second Google client, `google-business` (§273, [`docs/setup/google-oauth.md`](../../setup/google-oauth.md)),
never Gitwork's own.

**Do OAuth verification first.** The Marketplace listing is reviewed only once the project's
OAuth consent screen is verified for the scopes listed here (stage 1 of
`docs/setup/google-oauth.md`). Gmail and full-Drive reading (stage 2) need a CASA security
assessment as well; this listing leaves them out, and Foundry asks for them only when the server
sets `GOOGLE_RESTRICTED_SCOPES_APPROVED=1`.

Where: Google Cloud console → the project that holds the `google-business` client →
**APIs & Services → Library → Google Workspace Marketplace SDK → Enable**, then its **App
Configuration** and **Store Listing** pages. Limits are Google's published ones as best known in
December 2026; the form shows a counter, so confirm there.

## 1. App Configuration

| Field | Value |
|---|---|
| App visibility | **Public** (reviewed by Google). Choose Private only to test inside your own Google Workspace first. |
| Installation settings | **Individual + Admin install** |
| App integration | **Web app** |
| Universal navigation URL | `https://foundry.gitwork.co.uk/login` |
| OAuth scopes | the five in section 2, exactly as on the consent screen |
| Developer name | Gitwork Group Ltd |
| Developer website | https://gitwork.co.uk |
| Developer email | the address set as `FOUNDRY_SUPPORT_EMAIL` (default `hello@gitwork.co.uk`) |

**Admin install vs individual install.** Either way, installing from the Marketplace grants
Foundry the scopes; it does not create a Foundry account by itself. What happens when someone in
the domain opens Foundry:

- **Admin install** (a Google Workspace admin installs for the whole domain or an
  organisational unit): users get Foundry in their Google apps launcher and skip the consent
  screen. When they press **Continue with Google** and their verified email's domain is listed
  by exactly one Foundry business (Settings → General → Allowed email domains), they join that
  business as a new member with the default role, if it has a free seat. This already works
  (`src/server/auth/business-google.ts`, `workspaceForEmailDomain`): no new code was needed.
- **Individual install**: the same, one person at a time, after the Google consent screen.
- Someone whose domain no business lists, and who has no invite, is refused with a message
  saying so. A public mail domain (gmail.com and the like) is never matched, and a removed or
  archived person is never let back in by their domain.

So a business's admin should set **Allowed email domains** in Foundry before asking their Google
admin to install. Say this in the post-install tip (section 3).

## 2. OAuth scopes and justifications

Paste the same justification into the consent screen's **Data access** page and, if asked, the
Marketplace form.

| Scope | Sensitivity | Justification |
|---|---|---|
| `openid` | Non-sensitive | Sign the user in to Foundry. |
| `https://www.googleapis.com/auth/userinfo.email` | Non-sensitive | Identify the user by their verified email, and match them to their business in Foundry by its domain. |
| `https://www.googleapis.com/auth/userinfo.profile` | Non-sensitive | Show the user's name and picture in Foundry. |
| `https://www.googleapis.com/auth/calendar.readonly` | Sensitive | Foundry shows the user's upcoming meetings on their dashboard and the team calendar, and lets its assistant answer "what's on today?". It only reads events; it never creates, changes or deletes them. |
| `https://www.googleapis.com/auth/drive.file` | Non-sensitive | Foundry saves copies of documents the user creates in Foundry (proposals, contracts, HR documents) into a folder in their Drive. It can only see files it created. |

Not listed (stage 2, needs CASA): `gmail.readonly`, `drive.readonly`. If they are added later,
the listing and its screenshots must be updated and re-reviewed.

## 3. Store Listing

**Application name**

```
Foundry
```
*7 / 50 characters*

**Short description**

```
A workspace for agencies and service businesses: clients, projects, tasks and documents, with your Google calendar and Drive built in.
```
*134 / 200 characters*

**Detailed description**

```
Foundry is a workspace for agencies and service businesses. Clients, projects, tasks, proposals and contracts, client wikis, meeting notes and team admin live in one place, so everyone knows what is due, for whom, and by when.

With Google Workspace:
• Sign in with your Google account. If your business has added your email domain in Foundry, you join it straight away.
• See your upcoming meetings on your Foundry dashboard and the team calendar. Foundry only reads your calendar; it never changes it.
• Save proposals, contracts and other Foundry documents to a Foundry folder in your Google Drive. Foundry can only see the files it creates there.

Also in Foundry:
• A board per client with releases, a timeline and sign-off.
• Proposals, quotes and contracts that clients can read, comment on and sign online.
• A private wiki for each client, with their requests, changelog and status.
• An assistant that answers questions about your clients from your own records, and says when it can't confirm something.
• Leave, expenses and staff records for your team.

Foundry is run by Gitwork Group Ltd in the UK. Your data is hosted in the UK. You can remove Foundry's access to your Google account at any time at myaccount.google.com/permissions.
```
*1247 / 16000 characters*

**Category**

```
Business tools: Project management
```
*34 characters · limit: check the form*

**Pricing**

```
Free trial, then paid
```
*21 characters · limit: check the form*

**Post-install tip** (shown after install; check the form)

```
Open Foundry from the Google apps launcher and press Continue with Google. Your Foundry admin needs to add your email domain under Settings, General, Allowed email domains first.
```
*178 characters · limit: check the form*

**Graphic assets** (all in `docs/marketplaces/icons/`, from Foundry's own icon and wordmark)

| Asset | Size | File |
|---|---|---|
| Application icon | 128×128 | `foundry-icon-128.png` |
| Application icon | 96×96 | `foundry-icon-96.png` |
| Application icon | 48×48 | `foundry-icon-48.png` |
| Application icon | 32×32 | `foundry-icon-32.png` |
| Application card banner | 220×140 | `foundry-banner-220x140.png` |
| Larger banner (if asked) | 440×280 | `foundry-banner-440x280.png` |
| Screenshots | 1280×800, 1 to 5 | `docs/marketplaces/google-workspace/screenshots/` |
| Consent screen logo | 120×120 | `public/foundry-icon.png` resized; Google's consent screen asks for exactly 120×120 |

**Support links**

| Field | Value |
|---|---|
| Terms of service URL | https://foundry.gitwork.co.uk/foundry/legal/terms-of-service |
| Privacy policy URL | https://foundry.gitwork.co.uk/foundry/legal/privacy-notice |
| Support URL | https://foundry.gitwork.co.uk/foundry/support |
| Setup URL (optional) | https://foundry.gitwork.co.uk/foundry/support |

**Distribution:** all regions, unless the terms limit where Foundry is offered.

⚠️ The privacy notice must contain the **Google user data** paragraph (Limited Use) from
`docs/setup/google-oauth.md` §3. Google's reviewers check for it by reading the page.

## 4. Data handling answers (OAuth verification and security questions)

**How is Google user data used?**

```
Only to provide the features the user switches on: signing in, showing their calendar in Foundry, and saving copies of their Foundry documents to their Drive. It is not sold, not used for advertising and not used to train AI models. Foundry's use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.
```
*380 characters · limit: check the form*

**How is it stored?**

```
The Google refresh token is stored encrypted (AES-256-GCM) against the user, separately from any other Google client. Calendar events are read when shown and not stored beyond a short cache. Foundry stores the file ids of the copies it saves to Drive so it can update them. Data is hosted in the UK.
```
*299 characters · limit: check the form*

**How can a user remove access?**

```
In Foundry, Settings, Integrations, Google, Disconnect; or at myaccount.google.com/permissions. Either stops Foundry's access at once. A user can ask for their data to be deleted at https://foundry.gitwork.co.uk/foundry/legal/privacy-request.
```
*242 characters · limit: check the form*

## 5. Reviewer notes and test account

```
Foundry is a business web app. Use the test Google account below, which belongs to the domain our demo business "Foundry Review" lists, so it joins that business on first sign-in.

1. Go to https://foundry.gitwork.co.uk/login and press "Continue with Google". Sign in as:
   Email: reviewer-google@<your-domain>
   Password: <from the password manager>
2. Google's consent screen lists the five scopes. Allow.
3. You land on Foundry's dashboard in the Foundry Review business. The calendar card lists the account's events (calendar.readonly).
4. Open Docs, open "Website rebuild proposal" and press Save to Drive. Open Google Drive: the file is in the Foundry folder (drive.file).
5. Settings, Integrations, Google shows the connection and a Disconnect button.
```
*760 characters · limit: check the form*

**What Dan creates for this:**

- A Google Workspace user `reviewer-google@<your-domain>` on a domain you control (a cheap
  domain on a Google Workspace trial is fine), with two or three calendar events this week.
- In Foundry Review, **Settings → General → Allowed email domains**: add `<your-domain>`. Or
  invite `reviewer-google@<your-domain>` directly.
- One document in Foundry Review named "Website rebuild proposal".

## 6. Demo video (OAuth verification; about 2 minutes)

Google wants to see the consent screen with the app name and every scope, then each scope in use.

| Time | Shot | On screen |
|---|---|---|
| 0:00 to 0:08 | Browser at https://foundry.gitwork.co.uk/login | Address bar visible |
| 0:08 to 0:25 | Continue with Google, pick the account | Google's consent screen: app name "Foundry", the scopes; pause 3 seconds |
| 0:25 to 0:40 | Foundry dashboard | The calendar card with the account's real events (calendar.readonly) |
| 0:40 to 1:05 | Docs, a document, Save to Drive | Then Google Drive showing the file in the Foundry folder (drive.file) |
| 1:05 to 1:20 | Settings, Integrations, Google | Connected; press Disconnect |
| 1:20 to 1:35 | myaccount.google.com/permissions | Foundry listed, or gone after disconnecting |

## 7. Submission checklist

- [ ] README "Before you submit" done, including the privacy notice's Google paragraph.
- [ ] OAuth consent screen verified for the five scopes (`docs/setup/google-oauth.md` stage 1).
- [ ] Marketplace SDK enabled in the same Cloud project; App Configuration filled from section 1.
- [ ] Store Listing filled from section 3; icons, banner and screenshots uploaded.
- [ ] Test account and domain set up (section 5); run through the steps yourself.
- [ ] Publish (Public). Google replies to the developer email; expect one round of questions.
