import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { signupEnabled } from "@/server/billing/config";
import { WelcomeStatus } from "./welcome-status";

export const metadata: Metadata = { title: "Thanks for buying Foundry", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * Where Stripe Checkout sends a new buyer (CLAUDE.md §422). The business is made by the webhook,
 * which can land a moment after the buyer does, so the page asks until it exists and then says to
 * look for the email that sets their password. It never signs anyone in: whoever holds this URL
 * holds a session id, not proof they own the email address.
 */
export default async function SignupWelcomePage({ searchParams }: { searchParams: Promise<{ session_id?: string }> }) {
  if (!signupEnabled()) notFound();
  const { session_id: sessionId } = await searchParams;
  return (
    <AuthCard title="Thanks for buying Foundry">
      <WelcomeStatus sessionId={sessionId ?? ""} />
    </AuthCard>
  );
}
