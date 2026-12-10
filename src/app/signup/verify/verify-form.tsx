"use client";

import { useState } from "react";
import { AuthError, AuthField, authButtonClass } from "@/components/auth/auth-card";
import { signInWithPassword } from "@/app/login/actions";

/** Confirm the password, make the business, then sign straight in to its welcome page (§272, §274). */
export function VerifyForm({ token, email }: { token: string; email: string }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/signup/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Try again.");
        setLoading(false);
        return;
      }
      const form = new FormData();
      form.set("email", email);
      form.set("password", password);
      // A new business opens on its welcome page (§274).
      form.set("callbackUrl", "/app/welcome");
      const signedIn = await signInWithPassword(null, form);
      // Only reached on failure: success redirects.
      if (signedIn?.error) setError("Your business is ready. Sign in with your email and password.");
    } catch (err) {
      // A redirect from the server action is how success arrives.
      if (err instanceof Error && err.message.includes("NEXT_REDIRECT")) throw err;
      setError("Network error. Try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <AuthField label="Email">
        <input type="email" value={email} readOnly autoComplete="username" className="app-input w-full text-base sm:text-sm" />
      </AuthField>
      <AuthField label="Password">
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="current-password"
          className="app-input w-full text-base sm:text-sm"
        />
      </AuthField>
      {error ? <AuthError>{error}</AuthError> : null}
      <button type="submit" disabled={loading} className={authButtonClass}>
        {loading ? "Setting up your business…" : "Start my trial"}
      </button>
    </form>
  );
}
