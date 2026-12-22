# Cookie policy

Foundry uses only cookies that are strictly necessary to provide the service you asked for: keeping you signed in, protecting forms from forgery, and remembering that you have unlocked a page you were given a link to. We use no analytics, advertising or tracking cookies, and no third-party scripts that set them.

Because every cookie we use is strictly necessary, the law (the Privacy and Electronic Communications Regulations 2003, regulation 6(4), and the EU ePrivacy Directive, Article 5(3)) does not require us to ask for consent, so we do not show a cookie banner. If we ever add a cookie that is not strictly necessary, we will ask first.

## The cookies we set

| Cookie | What it does | How long |
| --- | --- | --- |
| `__Secure-authjs.session-token` | Keeps you signed in to Foundry | 30 days if you choose to stay signed in, otherwise 8 hours |
| `__Host-authjs.csrf-token` | Protects sign-in from cross-site request forgery | Until you close your browser |
| `__Secure-authjs.callback-url` | Remembers which page to return you to after signing in | Until you close your browser |
| `wiki_access_<id>` | Remembers that you signed in to a client wiki you were given a link to | 30 days, renewed each visit |
| `foundry_google_oauth`, `foundry_gmail_oauth`, `foundry_slack_oauth` | Checks that a connection to Google or Slack was started by you | 15 minutes |
| `foundry_connect` | Carries a client's link to connect their Jira through the sign-in step | 15 minutes |
| `devsignal_access` | Remembers that you unlocked a job application page | 30 days |

Names starting `__Secure-` or `__Host-` are sent only over secure connections. On a local test server the same cookies have no prefix.

## Cloudflare Turnstile

Our sign-up and privacy request forms use Cloudflare Turnstile to check that a person, not a bot, is filling them in. Turnstile is a security measure and is strictly necessary for those forms. It may read and store information in your browser to do that check. See Cloudflare's own privacy notice for details. [[CONFIRM: wording against Cloudflare's current Turnstile privacy addendum]]

## Storage in your browser

Foundry also saves some preferences in your browser's local storage, such as light or dark mode, how a list is sorted, or a draft you have not sent. These stay on your device, are not sent to us, and are not used to track you. They are needed to give you the service the way you set it up. You can clear them in your browser's settings.

## Managing cookies

You can block or delete cookies in your browser's settings. If you block the cookies above, you will not be able to sign in to Foundry.

## Changes

If we change the cookies we use, we will update this page.
