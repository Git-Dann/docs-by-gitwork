# Set up Google for other businesses

Gitwork's own Google sign-in (Gmail, Calendar and Drive for `@gitwork.co.uk`) is **not touched by
this**. Other businesses use a second Google client, called "Foundry (business)" below.

There are two stages, and you can stop after stage 1:

| Stage | What businesses get | Google's review |
|---|---|---|
| **1. Sign-in + Calendar + files Foundry creates** | Sign in with Google, calendar on the Desk and in Dispatch, Docs/HR backups to their Drive | Brand verification: usually 2 to 5 working days |
| **2. Gmail + reading any Drive file** | Scribe meeting notes, Gmail in Dispatch and CRM, a client's Drive folder in the wiki | Restricted-scope verification **plus a yearly CASA security assessment** (about 4 to 8 weeks, paid assessor) |

## What you need
- A Google account with access to the Google Cloud project that holds Foundry's sign-in
  (the one in `docs/fasthosts-secrets-recovery.md`).
- Access to the GitHub repo's **Settings → Secrets and variables → Actions**.

## Stage 1

### 1. Create the client
1. Open https://console.cloud.google.com, select the Foundry project.
2. Go to **APIs & Services → Library** and enable **Google Calendar API** and **Google Drive API**.
3. Go to **APIs & Services → Credentials → Create credentials → OAuth client ID**.
4. Fill in:

| Field | Value |
|---|---|
| Application type | Web application |
| Name | Foundry (business) |
| Authorised JavaScript origins | `https://foundry.gitwork.co.uk` |
| Authorised redirect URIs | `https://foundry.gitwork.co.uk/api/auth/callback/google-business`, `https://foundry.gitwork.co.uk/api/integrations/google/callback` and `https://foundry.gitwork.co.uk/api/signup/google/callback` |

5. Click **Create** and copy the **Client ID** and **Client secret**.

### 2. Put the keys in GitHub
| Google value | GitHub secret name |
|---|---|
| Client ID | `AUTH_GOOGLE_BUSINESS_ID` |
| Client secret | `AUTH_GOOGLE_BUSINESS_SECRET` |

Run **Actions → Build, Push & Deploy → Run workflow** on `main`. The **Continue with Google**
button for businesses appears on the login page once these are set, and on `/signup` too when the
sign-up is live (`SIGNUP_ENABLED=1` and Stripe set up, see `stripe.md`).

**Sign up with Google** (§424): on `/signup` a new business types its name and clicks **Continue
with Google**. Foundry uses the Google name and verified email (no confirmation email), makes the
business, connects that person's calendar and Drive, signs them in and opens the welcome page. An
email that already has an account is sent back with "You already have an account. Sign in
instead." It needs the third redirect URI above; if it is missing, Google shows
`redirect_uri_mismatch` and nothing is made. Gitwork addresses are refused.

### 3. Fill in the consent screen
**APIs & Services → OAuth consent screen** (in newer consoles: **Google Auth Platform →
Branding / Audience / Data access**). This screen is shared with Gitwork's own client; changing
the name or logo changes what Gitwork staff see when signing in, so use the values below, which
work for both.

| Field | Value |
|---|---|
| User type / Audience | External |
| App name | Foundry |
| User support email | hello@gitwork.co.uk |
| App logo | `public/foundry-icon.png` (120×120 PNG; Google rejects anything else) |
| Application home page | https://foundry.gitwork.co.uk |
| Privacy policy | https://gitwork.co.uk/privacy |
| Terms of service | https://gitwork.co.uk/terms |
| Authorised domains | `gitwork.co.uk` |
| Developer contact | hello@gitwork.co.uk |

⚠️ The privacy policy must say how Foundry uses Google data. Add this paragraph to
gitwork.co.uk/privacy before submitting (Google checks for it):

> **Google user data.** Foundry asks for access to your Google account only to provide the
> features you switch on: signing in, showing your calendar, and saving copies of your Foundry
> documents to your Google Drive. We store the access granted by Google encrypted, use it only to
> provide those features to you, do not sell it, do not use it for advertising, and do not use it
> to train AI models. Foundry's use and transfer of information received from Google APIs adheres
> to the Google API Services User Data Policy, including the Limited Use requirements. You can
> remove Foundry's access at any time at https://myaccount.google.com/permissions.

### 4. Add the scopes
Under **Data access → Add or remove scopes**, add:

| Scope | Sensitivity | Justification to paste |
|---|---|---|
| `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile` | Non-sensitive | Sign the user in to Foundry and show their name and picture. |
| `.../auth/calendar.readonly` | Sensitive | Foundry shows the user's upcoming meetings on their dashboard and lets its assistant answer "what's on today?". It only reads events; it never creates, changes or deletes them. |
| `.../auth/drive.file` | Non-sensitive | Foundry saves copies of documents the user creates in Foundry (proposals, contracts, HR documents) into a folder in their Drive. It can only see files it created. |

### 5. Submit for verification
1. Click **Publish app** (Audience → Publishing status → In production).
2. Click **Prepare for verification** and use the justifications above.
3. Google asks for a **demo video** (unlisted YouTube link). Record it with the script below.

**Demo video script (about 2 minutes, screen recording, narration optional):**
1. Show the browser address bar at `https://foundry.gitwork.co.uk/login`.
2. Click **Continue with Google**, pick an account, and **show the consent screen with the app
   name "Foundry" and the scopes listed**. Pause on it for 3 seconds.
3. Land in Foundry. Open **Settings → Integrations** and show the **Google** card connected.
4. Open the dashboard and show the calendar card listing the account's real events (this is
   `calendar.readonly`).
5. Open a document in Docs, click **Save to Drive**, then open Google Drive and show the file in
   the "Foundry" folder (this is `drive.file`).
6. Show **Disconnect** on the Google card in Settings, then https://myaccount.google.com/permissions with
   Foundry listed.

Google replies by email to the developer contact. If they ask for changes, answer in the same
thread; it usually takes one round.

## Stage 2 (optional, later): Gmail and full Drive
Only start this once a paying customer needs Scribe meeting notes or Gmail. It adds:

| Scope | Justification to paste |
|---|---|
| `.../auth/gmail.readonly` | Foundry links emails with the user's own clients to those clients in its CRM, and its assistant answers questions about them. It only reads messages to or from the client domains the user has set up, stores subject lines and senders only, and never sends, changes or deletes mail. |
| `.../auth/drive.readonly` | Foundry reads the "Notes by Gemini" documents that Google Meet saves to the organiser's Drive, to produce meeting notes, and shows the files in a client's shared Drive folder inside that client's Foundry workspace. |

Steps:
1. Add the two scopes to the consent screen and submit for verification again, with a demo video
   showing Scribe importing a meeting and the CRM showing an email.
2. Google will ask for a **CASA Tier 2 security assessment**. They email a list of approved
   assessors; Tier 2 is a self-scan plus assessor review, typically £400 to £1,500 a year.
   Foundry's answers for the questionnaire: data is hosted on a UK VPS (Fasthosts), encrypted
   at rest (AES-256-GCM for tokens), TLS everywhere, access limited to named administrators,
   daily database backups, dependency auditing in CI.
3. When Google approves, add the GitHub secret `GOOGLE_RESTRICTED_SCOPES_APPROVED` with the
   value `1` and re-run the deploy. Foundry then offers the Gmail and Drive tier on **Connect
   Google**. Until that secret is set, businesses never see a request for those scopes.
