import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { FoundryPublicPage, PublicSection } from "@/components/public/foundry-public-page";
import { FOUNDRY_LEGAL_LINKS, FOUNDRY_MCP_PATH, FOUNDRY_PAGES, foundryPublicUrl } from "@/lib/foundry-public-links";
import { originFrom } from "@/lib/request-origin";
import { MCP_RATE_LIMIT } from "@/server/mcp/rate-limit";

/**
 * "Using Foundry in Claude and ChatGPT" (§426): the public page the connector listings link to.
 * How to add the MCP address in each, what it can do, what it may access, and how to revoke it.
 *
 * Dynamic so the address shown is this host's own (a business on its own domain sees its own),
 * read from the Host header as every OAuth route does (src/lib/request-origin.ts).
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Using Foundry in Claude and ChatGPT" },
  description:
    "Connect your Foundry workspace to Claude or ChatGPT: the address to add, what it can do, the permissions it uses and how to disconnect it.",
  alternates: { canonical: FOUNDRY_PAGES.connectors },
};

const AREAS: Array<{ name: string; what: string }> = [
  { name: "Clients", what: "find a client, read its profile and team, add or update one, move it through its lifecycle" },
  { name: "Tasks and plans", what: "list, create, move and update tasks, releases, projects and milestones on a client's board" },
  { name: "Documents", what: "create proposals, contracts and other documents, write their content, share them and send them for signature" },
  { name: "Client wikis", what: "read and write a client's pages, requests, changelog, monitors and the other sections it uses" },
  { name: "Meetings and knowledge", what: "search meeting notes and everything Foundry knows about a client, and ask Foundry's assistant" },
  { name: "People", what: "leave, the team calendar, expenses and staff records, where your business uses them and your role allows" },
  { name: "Pulse", what: "run a production-readiness scan on a website or repository and read the result" },
];

export default async function FoundryConnectorsPage() {
  const origin = originFrom(new Request("http://localhost", { headers: await headers() }));
  const mcpUrl = foundryPublicUrl(FOUNDRY_MCP_PATH, origin);

  return (
    <FoundryPublicPage
      eyebrow="Connectors"
      title="Using Foundry in Claude and ChatGPT"
      lead="Connect your Foundry workspace to Claude or ChatGPT and ask about your clients, tasks and documents in a chat, or have it do the work for you. It acts as you, with your permissions, and only when you ask."
    >
      <PublicSection number="01" title="The address to add">
        <p>Both apps ask for one address. Copy it exactly:</p>
        <p>
          <code className="block overflow-x-auto rounded-md border border-[var(--border-1)] bg-[var(--surface-1)] px-3 py-2 font-mono text-[13px] text-[var(--text-1)]">
            {mcpUrl}
          </code>
        </p>
        <p>
          Before you start: your role needs the <strong>Connect Claude</strong> permission (an admin can grant it in{" "}
          <strong>Settings → People &amp; access</strong>). If Foundry says the connection is switched off, ask a Super
          Admin to turn it on in <strong>Settings → Claude (MCP)</strong>.
        </p>
      </PublicSection>

      <PublicSection number="02" title="Add it to Claude">
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>
            In Claude (on the web or the desktop app), open <strong>Settings → Connectors</strong> and choose{" "}
            <strong>Add custom connector</strong>. On a Team or Enterprise plan, an owner may need to add it first.
          </li>
          <li>
            Name it <strong>Foundry</strong>, paste the address above, and press <strong>Add</strong>.
          </li>
          <li>
            Press <strong>Connect</strong>. Foundry opens: sign in if asked, check the business named on the screen, and
            press <strong>Allow</strong>.
          </li>
          <li>In a chat, switch Foundry on from the tools menu and ask, for example, &ldquo;What&rsquo;s overdue for Acme?&rdquo;</li>
        </ol>
        <p>
          In Claude Code, run <code className="font-mono text-[13px]">claude mcp add --transport http foundry {mcpUrl}</code>, then{" "}
          <code className="font-mono text-[13px]">/mcp</code> to sign in.
        </p>
      </PublicSection>

      <PublicSection number="03" title="Add it to ChatGPT">
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>
            In ChatGPT, open <strong>Settings → Apps &amp; Connectors</strong>. If you&rsquo;re adding your own connector,
            you may need to turn on developer mode under <strong>Advanced settings</strong> first; on a Business or
            Enterprise plan an admin may need to allow it.
          </li>
          <li>
            Choose <strong>Create</strong>, name it <strong>Foundry</strong>, paste the address above, and choose{" "}
            <strong>OAuth</strong> for authentication.
          </li>
          <li>
            Foundry opens: sign in if asked, check the business named on the screen, and press <strong>Allow</strong>.
          </li>
          <li>In a chat, pick Foundry from the tools menu and ask what you need.</li>
        </ol>
        <p>The menus in both apps change from time to time. If a step doesn&rsquo;t match, look for &ldquo;connectors&rdquo; in the app&rsquo;s own help.</p>
      </PublicSection>

      <PublicSection number="04" title="What it can do">
        <ul className="space-y-1.5">
          {AREAS.map((a) => (
            <li key={a.name}>
              <strong>{a.name}</strong>: {a.what}.
            </li>
          ))}
        </ul>
        <p>
          You only see the tools for the parts of Foundry your business uses. Every tool says whether it only reads, changes
          something, or reaches outside Foundry (for example, emailing a signer), and Claude and ChatGPT use that to ask
          you before they change anything.
        </p>
      </PublicSection>

      <PublicSection number="05" title="What it can access">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Only what you can.</strong> Every request runs as you, with your role and permissions, re-checked each
            time. If your access changes or you leave the business, the connection stops working at once.
          </li>
          <li>
            <strong>Only the business you approved.</strong> If you belong to more than one, the connection reads and writes
            only the one named when you pressed Allow.
          </li>
          <li>
            <strong>What it reads goes to the AI app you use.</strong> Foundry sends the results of each request to Claude or
            ChatGPT so it can answer you, under your own account with Anthropic or OpenAI. Foundry does not see your
            chats.
          </li>
          <li>
            <strong>Limits.</strong> Sign-in uses OAuth with PKCE; Foundry never sees your Claude or ChatGPT password and
            they never see yours. Access tokens last an hour and renew for up to 30 days of use. Each connection can make{" "}
            {MCP_RATE_LIMIT.max} requests a minute.
          </li>
        </ul>
      </PublicSection>

      <PublicSection number="06" title="Disconnect it">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            In Foundry, open <strong>Settings → Claude (MCP)</strong> and press <strong>Revoke</strong> next to the
            connection. It stops working straight away.
          </li>
          <li>Remove the connector in Claude or ChatGPT too, so it stops offering Foundry in chats.</li>
          <li>A Super Admin can see and revoke everyone&rsquo;s connections in the same place.</li>
        </ul>
      </PublicSection>

      <PublicSection number="07" title="More">
        <p>
          Questions or problems: <Link href={FOUNDRY_PAGES.support}>Foundry support</Link>. How your data is handled:{" "}
          <Link href={FOUNDRY_LEGAL_LINKS.privacy}>privacy notice</Link> and{" "}
          <Link href={FOUNDRY_LEGAL_LINKS.aiTransparency}>how Foundry uses AI</Link>. Developers:{" "}
          <Link href={`${FOUNDRY_PAGES.apiDocs}#mcp`}>API reference</Link>.
        </p>
      </PublicSection>
    </FoundryPublicPage>
  );
}
