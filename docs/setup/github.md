# Connecting GitHub (for each business)

Some Foundry features read code on GitHub: Dispatch answering questions about a repo, link
checks, and code reviews. Gitwork keeps using its own server-wide token. **Every other business
connects its own GitHub**, so Foundry can only ever read repos that business has given it.

This page is what a business owner follows. It is linked from **Settings → Integrations →
GitHub** in Foundry.

## Create a token (5 minutes)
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

## Add it to Foundry
1. In Foundry, **Settings → Integrations → GitHub → Connect**.
2. Paste the token and click **Save & check**. Foundry shows which repos it can see.

The token is stored encrypted and only used for your workspace. To remove access, click
**Disconnect** in Foundry and delete the token in GitHub.
