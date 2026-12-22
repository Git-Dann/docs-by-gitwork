import type { Metadata } from "next";
import Link from "next/link";
import { FoundryPublicPage, PublicSection } from "@/components/public/foundry-public-page";
import { FOUNDRY_LEGAL_LINKS, FOUNDRY_PAGES, foundrySupportEmail } from "@/lib/foundry-public-links";

/**
 * Foundry's public support page (§426): the support URL the Slack, Claude, ChatGPT and Google
 * Workspace listings point at. Who to write to, what to include, and where the answers to the
 * questions reviewers and customers ask most already are.
 *
 * Dynamic only so `FOUNDRY_SUPPORT_EMAIL` on the server is read at request time, not baked in
 * at build. It reads nothing else.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Foundry support" },
  description: "How to get help with Foundry, connect it to Claude, ChatGPT, Slack or Google, and manage your data.",
  alternates: { canonical: FOUNDRY_PAGES.support },
};

export default function FoundrySupportPage() {
  const email = foundrySupportEmail();
  return (
    <FoundryPublicPage
      eyebrow="Help"
      title="Foundry support"
      lead="Foundry is a workspace for agencies and service businesses, run by Gitwork. If something isn't working, or you have a question, we're here to help."
    >
      <PublicSection number="01" title="Contact us">
        <p>
          Email <a href={`mailto:${email}`}>{email}</a>. If you&apos;re signed in, you can also use <strong>Get help</strong>{" "}
          inside Foundry, which tells us which business and page you were on.
        </p>
        <p>To help us answer quickly, include:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>the name of your business in Foundry and the email you sign in with;</li>
          <li>what you were trying to do, and what happened instead;</li>
          <li>roughly when it happened, and a screenshot if you have one.</li>
        </ul>
        <p>Never send a password, an access token or a bank detail by email. We will never ask for one.</p>
      </PublicSection>

      <PublicSection number="02" title="Claude and ChatGPT">
        <p>
          How to connect Foundry to Claude or ChatGPT, what it can do there and how to disconnect it:{" "}
          <Link href={FOUNDRY_PAGES.connectors}>Using Foundry in Claude and ChatGPT</Link>.
        </p>
        <p>
          To stop a connection straight away, open <strong>Settings → Claude (MCP)</strong> in Foundry and press{" "}
          <strong>Revoke</strong> next to it.
        </p>
      </PublicSection>

      <PublicSection number="03" title="Slack and Google">
        <p>
          An admin connects Slack in <strong>Settings → Integrations → Slack</strong> with <strong>Add to Slack</strong>, and
          disconnects it there. Removing the Foundry app from your Slack workspace disconnects it too: Foundry forgets
          the token as soon as Slack tells it.
        </p>
        <p>
          Google is connected per person in <strong>Settings → Integrations → Google</strong>. You can also remove Foundry
          at any time at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.
        </p>
      </PublicSection>

      <PublicSection number="04" title="Your data">
        <p>
          To see, correct, export or delete personal data Foundry holds about you, use the{" "}
          <Link href={FOUNDRY_LEGAL_LINKS.privacyRequest}>privacy request form</Link>. Choices about cookies and how your
          data is used are on <Link href={FOUNDRY_LEGAL_LINKS.privacyChoices}>your privacy choices</Link>.
        </p>
        <p>
          How long each kind of data is kept is in the{" "}
          <Link href={FOUNDRY_LEGAL_LINKS.retention}>data retention schedule</Link>, and the services that process it for
          us are listed on <Link href={FOUNDRY_LEGAL_LINKS.subprocessors}>subprocessors</Link>.
        </p>
      </PublicSection>

      <PublicSection number="05" title="Security">
        <p>
          Found a security problem? Please tell us privately at <a href={`mailto:${email}`}>{email}</a> rather than in
          public. Our contact details for researchers are also in{" "}
          <a href="/.well-known/security.txt">security.txt</a>. How we protect your data is described in the{" "}
          <Link href={FOUNDRY_LEGAL_LINKS.security}>security overview</Link>.
        </p>
      </PublicSection>

      <PublicSection number="06" title="Policies">
        <ul className="grid gap-1.5 sm:grid-cols-2">
          <li><Link href={FOUNDRY_LEGAL_LINKS.privacy}>Privacy notice</Link></li>
          <li><Link href={FOUNDRY_LEGAL_LINKS.terms}>Terms of service</Link></li>
          <li><Link href={FOUNDRY_LEGAL_LINKS.dpa}>Data processing agreement</Link></li>
          <li><Link href={FOUNDRY_LEGAL_LINKS.acceptableUse}>Acceptable use policy</Link></li>
          <li><Link href={FOUNDRY_LEGAL_LINKS.aiTransparency}>How Foundry uses AI</Link></li>
          <li><Link href={FOUNDRY_LEGAL_LINKS.cookies}>Cookie policy</Link></li>
          <li><Link href={FOUNDRY_LEGAL_LINKS.accessibility}>Accessibility statement</Link></li>
          <li><Link href={FOUNDRY_PAGES.apiDocs}>API reference</Link></li>
        </ul>
      </PublicSection>
    </FoundryPublicPage>
  );
}
