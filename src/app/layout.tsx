import type { Metadata, Viewport } from "next";
import { AppProviders } from "@/components/providers/app-providers";
import "./globals.css";

export const metadata: Metadata = {
  // Resolves relative OpenGraph/Twitter image URLs (incl. generated og-images)
  // to absolute ones so link previews work when shared off-site.
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://foundry.gitwork.co.uk",
  ),
  title: {
    // The bare app name is the fallback for anything that sets no title of its own.
    default: "Foundry by Gitwork",
    // Any page exporting `title: "X"` becomes "X · Foundry". Pages that build a
    // full title themselves (the client-scoped ones, via pageMetadataTitle) return
    // `{ absolute }` so this template doesn't append a second " · Foundry".
    template: "%s · Foundry",
  },
  description:
    "Gitwork’s prompt-to-production delivery platform for projects, signals, documents, reviews, and support.",
  // Self-referencing canonical. With metadataBase set, "./" resolves per route, so
  // every page declares itself canonical rather than pointing everything at the root.
  alternates: { canonical: "./" },
  openGraph: {
    siteName: "Foundry by Gitwork",
    type: "website",
    locale: "en_GB",
    url: "./",
  },
};

/**
 * Viewport + theme-color. There was no viewport export at all, so no theme-color
 * meta tag was ever emitted and mobile browser chrome fell back to a default grey.
 *
 * The two values are the light and dark `--surface-canvas` tokens from globals.css,
 * so the browser chrome matches the page rather than the brand blue — which is what
 * you want when the surface is what meets the chrome. `background_color` in
 * manifest.ts matches the light value; keep the three in sync.
 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAFAF9" },
    { media: "(prefers-color-scheme: dark)", color: "#0B0B0C" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // en-GB, not bare "en": the copy is British English, the company is UK-registered and
    // openGraph.locale is already en_GB. Search engines and screen readers both read it (§251).
    <html
      lang="en-GB"
      suppressHydrationWarning
    >
      <head>
        {/*
          Baseline accessibility preferences, inlined so they apply on first paint
          before globals.css arrives — which matters most for reduced-motion, where a
          late-loading rule means the animation has already played.

          These are honoured app-wide and are real behaviour, not decoration: a
          visible focus ring for keyboard users (WCAG 2.4.7), near-instant
          animations for anyone who has asked their OS to reduce motion (WCAG
          2.3.3), and stronger borders/text under prefers-contrast: more. Component
          styles can still override per-element.

          Two exceptions, both Headless UI menus. Opening a menu moves focus to its panel
          and closing it moves focus back to its button, both in code, and Chrome treats
          that as keyboard focus: every menu drew a blue box round itself and then round
          its button after a mouse click. The panel never needs the ring (the active item
          shows where you are), and the button keeps it only when Headless UI says the
          focus came from the keyboard (data-focus).
        */}
        <style
          dangerouslySetInnerHTML={{
            __html: `:focus-visible{outline:2px solid #1D4ED8;outline-offset:2px;border-radius:3px}[role="menu"]:focus-visible{outline:none}[aria-haspopup="menu"]:focus-visible:not([data-focus]){outline:none}@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms !important;animation-iteration-count:1 !important;transition-duration:.01ms !important;scroll-behavior:auto !important}}@media (prefers-contrast:more){:root{--border-1:rgba(0,0,0,.55);--border-2:rgba(0,0,0,.4);--text-3:#1E293B;--text-4:#334155}[data-theme="dark"]{--border-1:rgba(255,255,255,.7);--border-2:rgba(255,255,255,.5);--text-3:#E3E3E5;--text-4:#C9C9CE}}`,
          }}
        />
        {/*
          Anti-flash theme script — runs synchronously before first paint so the
          page never flashes the wrong theme. Resolves the stored mode (default
          "system"), but FORCES light on guest-facing client-deliverable routes +
          the print/PDF render path so shared documents and PDFs stay light
          regardless of the visitor's OS preference. It also FORCES dark on the
          Corsair Edge exec board (/edge). Kept in sync with the FORCE_LIGHT /
          FORCE_DARK regexes in src/components/providers/theme-provider.tsx.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var p=location.pathname,force=/^\\/(docs|report|sign|timeline|brand|guidelines|onboarding|preview|embed|apply|vet|login|portal\\/login|demo\\/pulse-embed)(?:\\/|$)/.test(p),fdark=/^\\/edge(?:\\/|$)/.test(p);var qt=null;if(/^\\/demo(?:\\/|$)/.test(p)){qt=new URLSearchParams(location.search).get('theme');if(qt!=='dark'&&qt!=='light'&&qt!=='system')qt=null;else{try{localStorage.setItem('gitwork.theme.v1',qt);}catch(e){}}}var m=qt||localStorage.getItem('gitwork.theme.v1')||'system';var sv=null;try{sv=localStorage.getItem('foundry.seasonal.v1');}catch(e){}var hal=/^\\/(app|demo)(?:\\/|$)/.test(p)&&sv==='halloween';var dark=fdark||hal||(!force&&(m==='dark'||(m==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches)));document.documentElement.setAttribute('data-theme',dark?'dark':'light');if(hal)document.documentElement.setAttribute('data-halloween','');if(sv==='christmas'&&/^\\/(app|demo)(?:\\/|$)/.test(p))document.documentElement.setAttribute('data-christmas','');}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`,
          }}
        />
        {/*
          Demo fetch guard — the standalone /demo/* walkthroughs run with no auth or
          database; every /api/* call is answered client-side by an interceptor in
          the demo page. This synchronous shim runs BEFORE hydration (and before
          NextAuth's SessionProvider first probes /api/auth/session), short-circuiting
          the session endpoint so the demo never logs an auth "server configuration"
          error during the startup race. Full /api interception takes over once the
          page bundle loads. No-op on every non-/demo route.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{if(!/^\\/demo\\//.test(location.pathname))return;var of=window.fetch;window.fetch=function(i){try{var u=typeof i==='string'?i:(i&&i.url)||String(i);var p=u.indexOf('http')===0?new URL(u).pathname:u.split('?')[0];if(p.indexOf('/api/auth')===0)return Promise.resolve(new Response('{}',{status:200,headers:{'Content-Type':'application/json'}}));}catch(e){}return of.apply(this,arguments);};}catch(e){}})();`,
          }}
        />
      </head>
      <body className="antialiased">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
