# The iOS app for other businesses: App Store update

The Foundry iOS app (bundle `uk.co.gitwork.axisapp`, repo `Git-Dann/foundry-ios`) is one app for
every business. People at other businesses sign in with their email and password, or with
Google once the business Google client is set up (`google-oauth.md`). **Gitwork staff sign in
exactly as today.**

Apple reviews any update that changes who can sign in, so this is what to submit.

## 1. Build and check on a Mac
1. Pull `main` of `Git-Dann/foundry-ios`.
2. Run `scripts/verify.sh` (it builds and runs the tests). Fix anything it reports.
3. In Xcode, bump **Build** (and **Version** if this is a feature release, e.g. 1.2), then
   **Product → Archive → Distribute App → App Store Connect → Upload**.

## 2. Make a review account
Apple must be able to sign in without a Gitwork Google account.
1. In Foundry, **Platform → Add business**: name "App Review", owner email an address you
   control, e.g. `appreview@gitwork.co.uk`.
2. Accept the invite from that email, set a password, and add one sample client and a task so the
   app has something to show.
3. In **Platform**, open the business and tick **Complimentary** so its trial never lapses.

## 3. App Store Connect: the new version
Open https://appstoreconnect.apple.com → **Foundry → + Version**.

**What's New in This Version:**
> Foundry now works for any business, not only Gitwork. Sign in with your work email and
> password, or with Google, and see your own workspace: clients, tasks, documents and your team.

**App Review Information:**

| Field | Value |
|---|---|
| Sign-in required | Yes |
| User name | `appreview@gitwork.co.uk` (the account from step 2) |
| Password | The password you set |
| Contact | Dan Lindsay, hello@gitwork.co.uk, your phone number |

**Notes for the reviewer** (paste as is):
> Foundry is a workspace for agencies and service businesses: clients, projects, tasks,
> documents and team. Accounts are created by a business for its own staff, so there is no
> sign-up inside the app. Please sign in on the first screen with the email and password above
> ("Sign in with email"). The account belongs to a demo business containing sample data.
> Paid plans are bought on our website, not in the app, and the app contains no purchase
> buttons or links to buy (guideline 3.1.3(b), multiplatform services). Account deletion: a
> business owner can remove a member in Settings → People; a person can ask us to delete their
> account at hello@gitwork.co.uk, and the app links to this under Account.

## 4. Things Apple checks, and Foundry's answers
- **Sign in with Apple (guideline 4.8):** not required, because Foundry only offers the
  business's own email-and-password and Google *work accounts* set up by the employer, which
  4.8 exempts ("an education, enterprise or business account"). If the reviewer pushes back,
  quote that line.
- **In-app purchase (3.1.1):** the app must not show prices, "Upgrade" or "Add card" buttons, or
  links to the billing page. Foundry's billing banner is web-only; the API marks the app session
  so the banner and billing links are hidden in the app. Check this on the archive before
  uploading: sign in as a trial business and confirm no billing prompt appears.
- **Account deletion (5.1.1(v)):** the Account screen needs a "Delete account" item that opens an
  email to hello@gitwork.co.uk or explains the process. Confirm it is there.

## 5. App Privacy labels
**App Privacy → Edit**. Foundry collects, linked to the user, not used for tracking:

| Data type | Used for |
|---|---|
| Contact info: name, email address | App functionality |
| User content: other user content (tasks, documents, messages) | App functionality |
| Identifiers: user ID | App functionality |
| Usage data: product interaction | Analytics (only if analytics is on in the app) |
| Diagnostics: crash data | App functionality |

Tracking: **No**. Data is not shared with third parties for advertising.

## 6. Submit
**Add for Review → Submit**. Reviews usually take 1 to 3 days. If rejected, reply in Resolution
Centre quoting the relevant answer from section 4.
