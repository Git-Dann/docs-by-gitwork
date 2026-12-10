import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthCard, authButtonClass } from "@/components/auth/auth-card";
import { signupEnabled } from "@/server/billing/config";
import { lookupSignup } from "@/server/billing/signup";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Start your trial", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * The emailed sign-up link (§272). Opening it creates nothing: the person types the password
 * they chose, and only then is the business made and they are signed in.
 */
export default async function SignupVerifyPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  if (!signupEnabled()) notFound();
  const { token = "" } = await searchParams;
  const pending = await lookupSignup(token);
  if (!pending) {
    return (
      <AuthCard title="This link has expired" subtitle="It has already been used, or it is more than 24 hours old.">
        <Link href="/signup" className={`block ${authButtonClass}`}>
          Sign up again
        </Link>
        <p className="mt-4 text-center text-xs text-[var(--text-4)]">
          Already finished?{" "}
          <Link href="/login" className="hover:text-[var(--text-2)]">
            Sign in
          </Link>
        </p>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={`Start ${pending.businessName}`} subtitle="Enter the password you chose to confirm it's you.">
      <VerifyForm token={token} email={pending.email} />
    </AuthCard>
  );
}
