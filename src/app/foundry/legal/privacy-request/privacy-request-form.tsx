"use client";

import { useState } from "react";
import { TurnstileBox } from "@/components/pulse/turnstile-box";
import { KIND_LABELS, PRIVACY_REQUEST_KINDS, type PrivacyRequestKind } from "@/lib/privacy-requests";

/** The public privacy request form (§425). Answers the same whatever the email, so it finds no accounts. */
export function PrivacyRequestForm({ initialKind, turnstileSiteKey }: { initialKind: PrivacyRequestKind; turnstileSiteKey: string | null }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<PrivacyRequestKind>(initialKind);
  const [relationship, setRelationship] = useState("");
  const [details, setDetails] = useState("");
  const [website, setWebsite] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (turnstileSiteKey && !turnstileToken) return setError("Wait a moment for the check that you're human, then try again.");
    setLoading(true);
    try {
      const res = await fetch("/api/public/privacy-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          kind,
          name: name.trim() || undefined,
          relationship: relationship.trim() || undefined,
          details: details.trim() || undefined,
          website,
          turnstileToken: turnstileToken ?? undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Try again.");
        return;
      }
      setSent(true);
    } catch {
      setError("Network error. Try again.");
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <div role="status" className="space-y-2 text-[14px] text-[var(--text-2)]">
        <p className="font-semibold text-[var(--text-1)]">Thanks, we have your request.</p>
        <p>We answer within one month. If we need to check it&rsquo;s you, we&rsquo;ll write to {email.trim()}.</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="What would you like?">
        <select className="app-select w-full" value={kind} onChange={(e) => setKind(e.target.value as PrivacyRequestKind)}>
          {PRIVACY_REQUEST_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Your email">
        <input type="email" required maxLength={320} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="app-input w-full text-base sm:text-sm" />
      </Field>
      <Field label="Your name (optional)">
        <input maxLength={200} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className="app-input w-full text-base sm:text-sm" />
      </Field>
      <Field label="How do you know Foundry? (optional)">
        <input
          maxLength={200}
          placeholder="For example: I work at a business that uses it"
          value={relationship}
          onChange={(e) => setRelationship(e.target.value)}
          className="app-input w-full text-base sm:text-sm"
        />
      </Field>
      <Field label="Anything else we should know (optional)">
        <textarea maxLength={4000} rows={4} value={details} onChange={(e) => setDetails(e.target.value)} className="app-input w-full px-3 py-2 text-base sm:text-sm" />
      </Field>
      <div aria-hidden className="absolute left-[-10000px] top-auto h-px w-px overflow-hidden">
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>
      <TurnstileBox siteKey={turnstileSiteKey} onToken={setTurnstileToken} />
      {error ? (
        <p role="alert" className="rounded-[10px] bg-[var(--danger-50)] px-4 py-3 text-sm text-[var(--danger-500)]">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={loading} className="app-button app-button-primary app-button-md w-full justify-center sm:w-auto">
        {loading ? "Sending…" : "Send request"}
      </button>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-semibold text-[var(--text-3)]">{label}</span>
      {children}
    </label>
  );
}
