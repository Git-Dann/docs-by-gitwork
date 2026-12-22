import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { googleSignupAvailable } from "@/server/billing/signup-google";
import { FinishGoogleSignIn } from "./finish-sign-in";

export const metadata: Metadata = { title: "Your business is ready", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * After Sign up with Google made the business (§424): signs the owner in with Google, which
 * takes a moment and usually needs no click, then the welcome page.
 */
export default async function GoogleSignupFinishPage({ searchParams }: { searchParams: Promise<{ email?: string }> }) {
  if (!googleSignupAvailable()) notFound();
  const { email = "" } = await searchParams;
  return (
    <AuthCard title="Your business is ready" subtitle="Signing you in with Google…">
      <FinishGoogleSignIn email={email.slice(0, 320)} />
    </AuthCard>
  );
}
