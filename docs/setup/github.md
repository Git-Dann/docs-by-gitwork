# Connecting GitHub (for each business)

Some Foundry features read code on GitHub: Dispatch answering questions about a repo, link
checks, and code reviews. Gitwork keeps using its own server-wide token. **Every other business
connects its own GitHub**, so Foundry can only ever read repos that business has given it.

This page is what a business owner follows. It is linked from the **GitHub** card on
**Settings → Integrations** in Foundry.

## The quick way (2 minutes)
1. In Foundry, **Settings → Integrations**. On the **GitHub** card, click **Connect**.
2. Click **Create a token**. GitHub opens with the name "Foundry" and the scopes `repo` and
   `read:org` already ticked (https://github.com/settings/tokens/new?scopes=repo,read:org&description=Foundry).
3. Choose an expiry, click **Generate token** and copy it (starts `ghp_`).
4. Back in Foundry, paste it and click **Check and save**. The card says "Connected as <your
   GitHub name>" and how many repos it can see.

That classic token can read every repo its owner can. To limit Foundry to some repos, use a
fine-grained token instead, below.

## The careful way: a fine-grained token (5 minutes)
1. Sign in to GitHub as someone who can see the business's repos.
2. Go to https://github.com/settings/personal-access-tokens/new (fine-grained token).
3. Fill in:

| Field | Value |
|---|---|
| Token name | Foundry |
| Expiration | 1 year (Foundry warns you a week before it expires) |
| Resource owner | Your organisation (or your own account if repos are personal) |
| Repository access | **Only select repositories**: pick the repos Foundry should read |
| Permissions → Repository | **Contents: Read-only**, **Metadata: Read-only**, **Pull requests: Read-only**, **Issues: Read-only** |

4. Click **Generate token** and copy it (starts `github_pat_`).

If your organisation requires approval for fine-grained tokens, an organisation owner approves it
under **Organisation settings → Personal access tokens → Pending requests**.

5. In Foundry, on the **GitHub** card, click **Connect**, paste the token and click **Check and
   save**.

The token is stored encrypted and only used for your workspace. To remove access, click
**Disconnect** on the card, confirm, and delete the token in GitHub.

If GitHub stops accepting the token (it expired or was deleted), a daily check marks the card
**Needs reconnecting** and your Super Admins get one alert. Make a new token and click
**Reconnect**.
