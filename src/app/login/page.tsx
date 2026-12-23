"use client";

import { ADVERTISED_CHECK_COUNT_LABEL } from "@/server/checks-registry";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { useSession } from "next-auth/react";
import { carriedHash } from "@/lib/wiki-forward";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { businessGoogleAvailable, signInWithBusinessGoogle, signInWithGoogle, signInWithPassword, signupAvailable } from "./actions";

// Match the client portal login (src/components/portal/portal-login-form.tsx):
// warm cream, violet accent (NOT the Foundry blue token), DM Serif headings,
// theme-LOCKED to light so it looks identical regardless of the viewer's OS
// theme. Every colour is a fixed hex — the app's --text-*/bg-white tokens
// invert under dark mode.
const SERIF = "var(--font-display), 'Times New Roman', Georgia, serif";
const PURPLE = "#6C5CE7";
const CARD_BG = "#FBF9F6";
const INK = "#1A1A1A";
const MUTED = "#57534E";
const FAINT = "#8A8577";
const BORDER = "rgba(0,0,0,0.10)";
const PAGE_BG = "#EDE8E1";
// Panel white as a fixed hex, NOT the `bg-white` utility: `[data-theme="dark"]
// .bg-white` remaps to --surface-0, which turned this page's button and cards
// near-black while the ink stayed dark. This page is theme-locked, so it must
// not use any utility the dark remap rewrites.
const PANEL = "#FFFFFF";

const FEATURES = [
  { number: "01", name: "Pulse", description: `${ADVERTISED_CHECK_COUNT_LABEL} automated project checks — AI gap analysis and fix-agent PRs in minutes.` },
  { number: "02", name: "Study", description: "Multi-agent user research: persona interviews, synthesis, and shareable reports." },
  { number: "03", name: "Docs", description: "Proposal builder with costing, timelines, and one-click PDF export." },
];

function GoogleButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="flex w-full items-center justify-center gap-3 rounded-full px-4 py-3 text-[15px] font-semibold transition hover:opacity-90 disabled:opacity-50"
      style={{ background: PANEL, border: `1px solid ${BORDER}`, color: INK }}
    >
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4" />
        <path d="M9 18c2.43 0 4.467-.806 5.956-2.184l-2.908-2.258c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853" />
        <path d="M3.964 10.707A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.707V4.961H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.039l3.007-2.332z" fill="#FBBC05" />
        <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.961L3.964 7.293C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335" />
      </svg>
      {pending ? "Redirecting…" : "Continue with Google"}
    </button>
  );
}

/** Right-hand decorative panel — Foundry platform highlights, in the portal's
 *  cream/serif style. Hidden below md, matching the portal login. */
function PlatformPanel() {
  return (
    <div className="hidden flex-col justify-center px-10 py-12 md:flex lg:px-12">
      <h2 className="text-[26px] leading-[1.15] tracking-[-0.01em]" style={{ fontFamily: SERIF, color: INK }}>
        From prompt to production.
      </h2>
      <p className="mt-3 max-w-md text-[15px] leading-relaxed" style={{ color: MUTED }}>
        The Gitwork operating system — AI-powered tools for every stage of client delivery.
      </p>

      <p className="mt-8 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: FAINT }}>
        Platform
      </p>
      <ul className="mt-3 space-y-2.5">
        {FEATURES.map((f) => (
          <li
            key={f.number}
            className="flex items-start gap-3 rounded-[12px] px-4 py-3"
            style={{ background: PANEL, border: `1px solid ${BORDER}` }}
          >
            <span className="shrink-0 text-[12px] font-semibold" style={{ color: PURPLE }}>
              {f.number}
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold" style={{ color: INK }}>
                {f.name}
              </span>
              <span className="mt-0.5 block text-[13px] leading-relaxed" style={{ color: MUTED }}>
                {f.description}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LoginForm() {
  const searchParams = useSearchParams();
  // The page a link was for (§399). A wiki link's section rides in its #hash (`/wiki#pages`), which
  // never reaches the server, so the sign-in redirect dropped it and everyone landed on the
  // dashboard. The browser keeps the hash across that redirect, so it is here: put it back.
  const [hash, setHash] = useState("");
  useEffect(() => setHash(carriedHash(window.location.hash)), []);
  // §430: rendered as a link and posted to sign-in, so only a path on this site is honoured.
  const baseCallback = safeRedirectPath(searchParams.get("callbackUrl"));
  const callbackUrl = hash && baseCallback.startsWith("/") && !baseCallback.includes("#") ? `${baseCallback}${hash}` : baseCallback;
  const authError = searchParams.get("error");
  // Already signed in? Don't bounce back through Google — offer a direct way in.
  const { status: authStatus } = useSession();
  const isAuthed = authStatus === "authenticated";

  return (
    <div
      className="flex min-h-screen items-center justify-center p-6 sm:p-10"
      style={{ background: PAGE_BG, colorScheme: "light", minHeight: "100dvh" }}
    >
      <div
        className="grid w-full max-w-4xl overflow-hidden rounded-[28px] shadow-[0_30px_70px_-30px_rgba(0,0,0,0.30)] md:grid-cols-2"
        style={{ background: CARD_BG }}
      >
        {/* ── Left: sign in ── */}
        <div className="flex flex-col justify-center px-8 py-12 sm:px-10 md:border-r md:border-black/10 md:px-12">
          <div>
            <p className="text-[24px] leading-none" style={{ fontFamily: SERIF, color: INK }}>
              Gitwork<span style={{ color: PURPLE }}>.</span>
            </p>
            <p className="mt-2 text-[11px] font-semibold uppercase tracking-[0.18em]" style={{ color: FAINT }}>
              Foundry
            </p>
          </div>

          <h1 className="mt-9 text-[34px] leading-[1.05] tracking-[-0.01em]" style={{ fontFamily: SERIF, color: INK }}>
            Welcome back
          </h1>
          <p className="mt-2.5 text-[15px]" style={{ color: MUTED }}>
            Sign in to your Gitwork workspace.
          </p>

          {authError && (
            <p className="mt-4 rounded-[12px] px-3.5 py-3 text-[13px]" style={{ background: "rgba(225,29,72,0.08)", color: "#be123c" }}>
              {/* An archived or removed member gets their own message. The generic one
                  tells them to use their @gitwork.co.uk account — which they are — and
                  reads like a broken Google sign-in rather than a decision someone made. */}
              {authError === "AccessRevoked"
                ? "Your access to Foundry has been removed. If you think that's a mistake, ask a Foundry admin."
                : <>Sign-in failed. Make sure you&apos;re using your @gitwork.co.uk account.</>}
            </p>
          )}

          {isAuthed ? (
            <a
              href={callbackUrl}
              className="mt-7 flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-[15px] font-semibold text-white transition hover:opacity-90"
              style={{ background: PURPLE }}
            >
              Continue to Foundry →
            </a>
          ) : (
            <>
              <form action={signInWithGoogle} className="mt-7">
                <input type="hidden" name="callbackUrl" value={callbackUrl} />
                <GoogleButton />
              </form>
              <BusinessGoogleSignIn callbackUrl={callbackUrl} />
              <GuestSignIn callbackUrl={callbackUrl} />
              <StartTrialLink />
            </>
          )}

          <p className="mt-4 text-center text-[13px]" style={{ color: FAINT }}>
            Foundry by Gitwork · Gitwork team, and invited guests
          </p>
        </div>

        {/* ── Right: platform highlights ── */}
        <PlatformPanel />
      </div>
    </div>
  );
}

/** "Google (your business)", shown only when that sign-in is switched on. */
function BusinessGoogleSignIn({ callbackUrl }: { callbackUrl: string }) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let live = true;
    businessGoogleAvailable()
      .then((v) => live && setAvailable(v))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!available) return null;
  return (
    <form action={signInWithBusinessGoogle} className="mt-3">
      <input type="hidden" name="callbackUrl" value={callbackUrl} />
      <button
        type="submit"
        className="w-full rounded-full border px-4 py-3 text-[15px] font-semibold transition hover:opacity-90"
        style={{ borderColor: BORDER, color: INK, background: PANEL }}
      >
        Not at Gitwork? Sign in with your business&rsquo;s Google
      </button>
    </form>
  );
}

/** "Start a free trial", shown only while the public sign-up is live (CLAUDE.md §272). */
function StartTrialLink() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let live = true;
    signupAvailable()
      .then((v) => live && setAvailable(v))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!available) return null;
  return (
    <p className="mt-4 text-center text-[13px]" style={{ color: MUTED }}>
      New to Foundry?{" "}
      <a href="/signup" className="font-semibold underline-offset-2 hover:underline" style={{ color: PURPLE }}>
        Start a free trial
      </a>
    </p>
  );
}

/**
 * Guest sign-in, collapsed behind a link.
 *
 * Almost everyone here is Gitwork staff using Google, so this stays out of their way —
 * but it is a real control, not a hidden one: the link is always visible and opens the
 * form in place. Every colour is a fixed hex because this page is theme-locked (see the
 * note at the top of the file).
 */
function GuestSignIn({ callbackUrl }: { callbackUrl: string }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(signInWithPassword, null);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-4 w-full text-center text-[13px] underline-offset-2 hover:underline"
        style={{ color: MUTED }}
      >
        Not at Gitwork? Sign in with your email and password
      </button>
    );
  }

  return (
    <form action={action} className="mt-5 space-y-3 border-t pt-5" style={{ borderColor: BORDER }}>
      <input type="hidden" name="callbackUrl" value={callbackUrl} />
      <label className="block text-[13px] font-medium" style={{ color: MUTED }}>
        Email
        <input
          name="email"
          type="email"
          autoComplete="username"
          required
          /* 16px — below that iOS Safari zooms the viewport when the field takes focus. */
          className="mt-1.5 w-full rounded-[8px] border px-3 py-2.5 text-[16px] outline-none"
          style={{ borderColor: BORDER, background: PANEL, color: INK }}
        />
      </label>
      <label className="block text-[13px] font-medium" style={{ color: MUTED }}>
        Password
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="mt-1.5 w-full rounded-[8px] border px-3 py-2.5 text-[16px] outline-none"
          style={{ borderColor: BORDER, background: PANEL, color: INK }}
        />
      </label>
      {/* One message for every failure — see the action for why it must not say which. */}
      {state?.error && (
        <p className="text-[13px]" style={{ color: "#B42318" }}>
          {state.error}
        </p>
      )}
      <GuestSubmit />
      <p className="text-center text-[13px]">
        <a href="/forgot-password" className="underline-offset-2 hover:underline" style={{ color: MUTED }}>
          Forgot your password?
        </a>
      </p>
    </form>
  );
}

function GuestSubmit() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="w-full rounded-full px-4 py-3 text-[15px] font-semibold transition hover:opacity-90 disabled:opacity-50"
      style={{ background: PURPLE, color: "#FFFFFF" }}
    >
      {pending ? "Signing in…" : "Sign in"}
    </button>
  );
}

export default function LoginPage() {
  return (
    <>
      {/* Theme-lock the document to the cream (matches the portal login) so iOS
          Safari's overscroll / address-bar area doesn't show the dark app body. */}
      <style>{`html,body{background:#EDE8E1 !important;color-scheme:light;}`}</style>
      <Suspense>
        <LoginForm />
      </Suspense>
    </>
  );
}
