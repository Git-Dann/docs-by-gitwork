"use client";

import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { authButtonClass } from "@/components/auth/auth-card";
import { signInNewGoogleOwner } from "./actions";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={authButtonClass}>
      {pending ? "Signing you in…" : "Continue to Foundry"}
    </button>
  );
}

/** Sends itself once on load; the button is there if the browser blocked that. */
export function FinishGoogleSignIn({ email }: { email: string }) {
  const form = useRef<HTMLFormElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    form.current?.requestSubmit();
  }, []);
  return (
    <form ref={form} action={signInNewGoogleOwner} className="space-y-3">
      <input type="hidden" name="email" value={email} />
      <Submit />
    </form>
  );
}
