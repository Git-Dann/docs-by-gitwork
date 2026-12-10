"use client";

/**
 * Settings → Integrations for a business other than Gitwork (CLAUDE.md §273): one row per service
 * it connects itself. Slack through the shared Foundry app ("Add to Slack"), Google per person
 * ("Connect Google"), GitHub with a pasted token ("Save & check"). Gitwork keeps its own setup
 * (pasted Slack app, Google sign-in, the server's GitHub token) and never sees this section.
 *
 * Words and steps match docs/setup/slack-app.md, google-oauth.md and github.md.
 */

import { useEffect, useState } from "react";
import { SettingsCard } from "@/components/settings/settings-card";
import {
  disconnectBusinessGoogle,
  disconnectGithubToken,
  disconnectSlackApp,
  saveGithubToken,
  type ConnectedServicesResponse,
} from "@/lib/connected-services-api";

function Status({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span className={on ? "text-[11px] font-medium text-emerald-600" : "text-[11px] font-medium text-[var(--text-4)]"}>
      {children}
    </span>
  );
}

function Row({ title, status, children }: { title: string; status: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-2 border-b border-[var(--border-1)] py-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--text-1)]">{title}</h3>
        {status}
      </div>
      <div className="space-y-2 text-sm text-[var(--text-3)]">{children}</div>
    </div>
  );
}

/** What came back from a connect round trip (?slack_connected=1, ?google_error=…). */
function useReturnNotice(): { tone: "ok" | "error"; text: string } | null {
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const error = q.get("slack_error") ?? q.get("google_error");
    if (error) setNotice({ tone: "error", text: error });
    else if (q.get("slack_connected")) setNotice({ tone: "ok", text: "Slack is connected." });
    else if (q.get("google_connected")) setNotice({ tone: "ok", text: "Google is connected." });
  }, []);
  return notice;
}

export function ConnectedServicesSection({
  services,
  onChanged,
}: {
  services: ConnectedServicesResponse;
  onChanged: () => void;
}) {
  const returned = useReturnNotice();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [githubOpen, setGithubOpen] = useState(false);
  const [githubToken, setGithubToken] = useState("");
  const [githubResult, setGithubResult] = useState<string | null>(null);
  const { slack, google, github, canManage } = services;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  // A workspace whose Slack was pasted (not the Foundry app) must confirm before it is replaced.
  const slackPasted = slack.connected && !slack.viaFoundryApp;
  const addToSlack = () => {
    if (slackPasted && !window.confirm("Slack is already set up here with a pasted token. Replace it with the Foundry app?")) return;
    window.location.href = `/api/integrations/slack/install${slackPasted ? "?replace=1" : ""}`;
  };

  return (
    <SettingsCard
      title="Connected services"
      description="Each business connects its own Slack, Google and GitHub. Foundry only ever uses them for this business."
    >
      {returned ? (
        <p
          role={returned.tone === "error" ? "alert" : "status"}
          className={
            returned.tone === "error"
              ? "rounded-[6px] border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700"
              : "rounded-[6px] border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-700"
          }
        >
          {returned.text}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 rounded-[6px] border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </p>
      ) : null}

      <Row
        title="Slack"
        status={<Status on={slack.connected}>{slack.connected ? `Connected${slack.teamName ? ` to ${slack.teamName}` : ""}` : "Not connected"}</Status>}
      >
        <p>Standups, client channels and Dispatch answers in your own Slack workspace.</p>
        {slack.lastError && !slack.connected ? <p className="text-xs text-[var(--text-4)]">{slack.lastError}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          {slack.viaFoundryApp ? (
            <button
              type="button"
              className="app-button app-button-secondary app-button-sm"
              disabled={!canManage || busy === "slack"}
              onClick={() => {
                if (window.confirm("Disconnect Slack? Foundry stops posting to it until it is added again.")) void run("slack", disconnectSlackApp);
              }}
            >
              {busy === "slack" ? "Disconnecting…" : "Disconnect"}
            </button>
          ) : (
            <button
              type="button"
              className="app-button app-button-primary app-button-sm"
              disabled={!canManage || !slack.configured}
              onClick={addToSlack}
            >
              Add to Slack
            </button>
          )}
          {!slack.configured && !slack.viaFoundryApp ? (
            <span className="text-xs text-[var(--text-4)]">Slack isn&rsquo;t set up on this server yet</span>
          ) : null}
          {!canManage ? <span className="text-xs text-[var(--text-4)]">An Admin can change this.</span> : null}
        </div>
        {slack.viaFoundryApp ? (
          <p className="text-xs text-[var(--text-4)]">
            In Slack, invite the bot to a channel (<code>/invite @Foundry</code>) and mention it to check it answers.
          </p>
        ) : null}
      </Row>

      <Row
        title="Google"
        status={
          <Status on={google.connected}>
            {google.connected ? `Connected${google.email ? ` as ${google.email}` : ""}` : "Not connected"}
          </Status>
        }
      >
        <p>
          Your own Google account: your calendar on the Desk and in Dispatch, and copies of documents saved to your Drive.
          {google.connected && google.tier === 1 ? " Gmail and reading other Drive files are not available yet." : ""}
          {google.connected && google.tier === 2 ? " Gmail and Drive meeting notes are on too." : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {google.connected ? (
            <button
              type="button"
              className="app-button app-button-secondary app-button-sm"
              disabled={busy === "google"}
              onClick={() => void run("google", disconnectBusinessGoogle)}
            >
              {busy === "google" ? "Disconnecting…" : "Disconnect Google"}
            </button>
          ) : (
            <a
              href="/api/integrations/google/connect"
              aria-disabled={!google.configured}
              className={google.configured ? "app-button app-button-primary app-button-sm" : "app-button app-button-primary app-button-sm pointer-events-none opacity-50"}
            >
              Connect Google
            </a>
          )}
          {!google.configured ? <span className="text-xs text-[var(--text-4)]">Google isn&rsquo;t set up on this server yet</span> : null}
        </div>
        <p className="text-xs text-[var(--text-4)]">Each person connects their own account. You can remove Foundry&rsquo;s access at any time in your Google account.</p>
      </Row>

      <Row
        title="GitHub"
        status={
          <Status on={github.connected}>
            {github.connected ? `Connected as ${github.login ?? "GitHub"}${github.detail ? ` · ${github.detail}` : ""}` : "Not connected"}
          </Status>
        }
      >
        <p>Lets Dispatch read code, check repository links and review changes, only in the repositories your token can see.</p>
        {github.connected ? (
          <button
            type="button"
            className="app-button app-button-secondary app-button-sm"
            disabled={!canManage || busy === "github"}
            onClick={() => void run("github", disconnectGithubToken)}
          >
            {busy === "github" ? "Disconnecting…" : "Disconnect"}
          </button>
        ) : githubOpen ? (
          <div className="space-y-3">
            <ol className="list-decimal space-y-1 pl-5 text-xs leading-5">
              <li>
                On GitHub, create a fine-grained token at{" "}
                <a className="text-[var(--brand-700)] underline" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">
                  github.com/settings/personal-access-tokens/new
                </a>
                .
              </li>
              <li>Name it Foundry, expiry 1 year, resource owner your organisation.</li>
              <li>Repository access: only the repositories Foundry should read.</li>
              <li>Permissions: Contents, Metadata, Pull requests and Issues, all Read-only.</li>
              <li>Generate it, copy it (it starts github_pat_) and paste it below.</li>
            </ol>
            <label className="block max-w-xl space-y-1.5">
              <span className="block text-sm font-medium text-[var(--text-2)]">GitHub token</span>
              <input
                className="app-input w-full min-w-0 font-mono"
                type="password"
                autoComplete="off"
                value={githubToken}
                onChange={(e) => setGithubToken(e.target.value)}
                placeholder="github_pat_…"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="app-button app-button-primary app-button-sm"
                disabled={!githubToken.trim() || busy === "github"}
                onClick={() =>
                  void run("github", async () => {
                    const r = await saveGithubToken(githubToken.trim());
                    setGithubToken("");
                    setGithubOpen(false);
                    setGithubResult(`Connected as ${r.login}. Foundry can see ${r.repoCount} repositor${r.repoCount === 1 ? "y" : "ies"}${r.repos.length ? `: ${r.repos.slice(0, 5).join(", ")}${r.repoCount > 5 ? "…" : ""}` : ""}.`);
                  })
                }
              >
                {busy === "github" ? "Checking…" : "Save & check"}
              </button>
              <button type="button" className="app-button app-button-tertiary app-button-sm" onClick={() => setGithubOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="app-button app-button-primary app-button-sm"
            disabled={!canManage}
            onClick={() => {
              setGithubResult(null);
              setGithubOpen(true);
            }}
          >
            Connect
          </button>
        )}
        {githubResult ? <p role="status" className="text-xs text-[var(--text-2)]">{githubResult}</p> : null}
        {github.lastError && !github.connected ? <p className="text-xs text-[var(--text-4)]">{github.lastError}</p> : null}
      </Row>
    </SettingsCard>
  );
}
