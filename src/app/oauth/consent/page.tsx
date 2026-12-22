// Consent screen for the OAuth authorization-code flow.
//
// Reached via redirect from GET /api/oauth/authorize after parameter validation.
// Re-validates everything here so a forged direct hit on this URL can't issue
// codes against a malicious payload.
//
// It names the business the connection will act in (its own name and logo), what the
// access means in plain words, where to revoke it, and the privacy notice and terms (§426,
// reviewed by the Claude and ChatGPT connector directories). The checks are unchanged.

import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { findClientById, isAllowedRedirectUri, parseScope } from "@/server/oauth";
import { mcpEnabledFor, resolveEffectiveUserById } from "@/server/mcp/auth";
import { canConnectMcp } from "@/server/auth/effective-user";
import { prisma } from "@/lib/prisma";
import { loadWorkspaceIdentity } from "@/server/workspace-identity";
import { FOUNDRY_LEGAL_LINKS } from "@/lib/foundry-public-links";

export const dynamic = "force-dynamic";

type SearchParams = { [key: string]: string | string[] | undefined };

function asString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const responseType = asString(sp.response_type);
  const clientId = asString(sp.client_id);
  const redirectUri = asString(sp.redirect_uri);
  const scope = asString(sp.scope);
  const state = asString(sp.state);
  const codeChallenge = asString(sp.code_challenge);
  const codeChallengeMethod = asString(sp.code_challenge_method);

  // Sign-in gate: bounce through NextAuth, come back here.
  const session = await auth();
  if (!session?.user?.id) {
    const url = new URL("/oauth/consent", "http://localhost"); // base ignored by redirect()
    Object.entries(sp).forEach(([k, v]) => {
      if (v !== undefined) url.searchParams.set(k, asString(v));
    });
    const signInUrl = new URL("/api/auth/signin", "http://localhost");
    signInUrl.searchParams.set("callbackUrl", url.pathname + url.search);
    redirect(signInUrl.pathname + signInUrl.search);
  }

  if (!clientId || !redirectUri) {
    return (
      <ErrorScreen
        title="Missing parameters"
        body="This authorization link is malformed."
      />
    );
  }

  const client = await findClientById(clientId);
  if (!client) {
    return <ErrorScreen title="Unknown client" body="This OAuth client is not registered." />;
  }
  if (!isAllowedRedirectUri(client, redirectUri)) {
    return (
      <ErrorScreen
        title="redirect_uri mismatch"
        body="The redirect URL does not match any registered for this client."
      />
    );
  }

  // Check the workspace toggle here too so the user sees a friendly message
  // rather than a 503 from the POST.
  const live = await prisma.workspace.findFirst({
    where: { mcpEnabled: true },
    select: { id: true },
  });
  if (!live) {
    return (
      <ErrorScreen
        title="MCP is disabled"
        body="A Super Admin needs to enable MCP in Settings → MCP before Claude can connect."
      />
    );
  }

  // Permission gate — the user must hold mcp.connect (Admins by default;
  // Staff/Developers via the matrix). Show a friendly message rather than
  // letting them approve and hit an access_denied on the POST.
  const actor = await resolveEffectiveUserById(session.user.id);
  if (!actor || !canConnectMcp(actor)) {
    return (
      <ErrorScreen
        title="Not permitted"
        body="Your Foundry account doesn't have the 'Connect Claude' permission yet. An admin can turn it on in Settings → People & access: press Access on your name, then tick Platform → Connect Claude. Then try connecting again."
      />
    );
  }

  const scopes = parseScope(scope, clientId);

  // The business this connection will act in: the one the approval binds to
  // (src/app/api/oauth/authorize/route.ts resolves the same way). Display only.
  const bound = await resolveEffectiveUserById(session.user.id, session.user.workspaceId ?? null);
  // This business's own MCP switch (§426), not just "some business has it on".
  if (!(await mcpEnabledFor(bound?.workspaceId ?? actor.workspaceId))) {
    return (
      <ErrorScreen
        title="MCP is switched off"
        body="A Super Admin of this business needs to switch MCP on in Settings → MCP before Claude can connect."
      />
    );
  }
  const identity = await loadWorkspaceIdentity(bound?.workspaceId ?? actor.workspaceId);
  const businessLogo = identity.markUrl ?? identity.logoLightUrl ?? "/foundry-mark.png";
  const who = session.user.email ?? session.user.name ?? "this account";

  return (
    <main className="mx-auto my-10 max-w-xl px-4 sm:my-16 sm:px-6">
      <div className="app-card p-6 sm:p-8">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={businessLogo} alt="" className="h-10 w-10 shrink-0 rounded-md object-contain" width={40} height={40} />
          <span aria-hidden className="text-[var(--text-3)]">
            +
          </span>
          {client.logoUri ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={client.logoUri} alt="" className="h-10 w-10 shrink-0 rounded-md object-contain" width={40} height={40} />
          ) : (
            // No logo registered: the app's initial, so the pair never shows an empty box.
            <div
              aria-hidden
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--surface-2)] text-base font-semibold text-[var(--text-2)]"
            >
              {(client.clientName.trim()[0] ?? "?").toUpperCase()}
            </div>
          )}
        </div>

        <p className="mt-6 font-mono text-[10px] font-medium uppercase tracking-[1.2px] text-[var(--text-3)]">
          {identity.companyName}
        </p>
        <h1 className="mt-1 text-xl font-semibold tracking-tight text-[var(--text-1)]">
          Allow {client.clientName} to use {identity.productName}?
        </h1>
        <p className="mt-2 text-sm text-[var(--text-2)]">
          {client.clientName} will act in <strong>{identity.companyName}</strong> as{" "}
          <strong className="break-all">{who}</strong>.
        </p>

        <div className="mt-6 rounded-md border border-[var(--border-1)] bg-[var(--surface-2)] p-4">
          <p className="font-mono text-[10px] font-medium uppercase tracking-[1.2px] text-[var(--text-3)]">
            What this allows
          </p>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-[var(--text-1)]">
            {scopes.includes("mcp") && (
              <>
                <li>
                  Read and change your {identity.productName} workspace as you: clients, tasks, documents, wiki
                  pages, leave and the other areas your business uses.
                </li>
                <li>Only what you can do when you sign in yourself, and only in {identity.companyName}.</li>
                <li>
                  What it reads is sent to {client.clientName} so it can answer you. Some actions reach outside{" "}
                  {identity.productName} when you ask for them, such as emailing someone a document to sign.
                </li>
                <li>It never sees your password. It stays connected until you revoke it, or 30 days after it was last used.</li>
              </>
            )}
            {scopes.includes("os") && (
              <li>
                Upload recordings from your Foundry OS phone. They become meeting notes only you can see. Audio is
                deleted after 30 days; the notes stay.
              </li>
            )}
          </ul>
          <p className="mt-3 text-xs text-[var(--text-3)]">
            You can revoke this at any time in{" "}
            <Link href="/app/settings/mcp" className="underline">
              Settings → Claude (MCP)
            </Link>
            .
          </p>
        </div>

        {client.clientUri && (
          <p className="mt-4 break-all text-xs text-[var(--text-3)]">
            {client.clientName}:{" "}
            <a href={client.clientUri} target="_blank" rel="noopener noreferrer" className="underline">
              {client.clientUri}
            </a>
          </p>
        )}

        <form method="POST" action="/api/oauth/authorize" className="mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <input type="hidden" name="response_type" value={responseType} />
          <input type="hidden" name="client_id" value={clientId} />
          <input type="hidden" name="redirect_uri" value={redirectUri} />
          <input type="hidden" name="scope" value={scope} />
          <input type="hidden" name="state" value={state} />
          <input type="hidden" name="code_challenge" value={codeChallenge} />
          <input type="hidden" name="code_challenge_method" value={codeChallengeMethod} />

          <button type="submit" name="decision" value="deny" className="app-button app-button-secondary app-button-md">
            Cancel
          </button>
          <button type="submit" name="decision" value="approve" className="app-button app-button-primary app-button-md">
            Allow {client.clientName}
          </button>
        </form>

        <p className="mt-6 text-xs text-[var(--text-3)]">
          By allowing, you agree to the{" "}
          <a href={FOUNDRY_LEGAL_LINKS.terms} target="_blank" rel="noopener noreferrer" className="underline">
            terms of service
          </a>
          . Read how your data is handled in the{" "}
          <a href={FOUNDRY_LEGAL_LINKS.privacy} target="_blank" rel="noopener noreferrer" className="underline">
            privacy notice
          </a>
          .
        </p>
      </div>
    </main>
  );
}

function ErrorScreen({ title, body }: { title: string; body: string }) {
  return (
    <div className="mx-auto my-16 max-w-xl px-6">
      <div className="app-card border-[var(--accent-danger)] p-8">
        <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--accent-danger)]">
          Authorization failed
        </p>
        <h1 className="mt-1 text-xl font-semibold text-[var(--text-1)]">{title}</h1>
        <p className="mt-2 text-sm text-[var(--text-2)]">{body}</p>
      </div>
    </div>
  );
}
