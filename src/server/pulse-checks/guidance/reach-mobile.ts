import type { GuidanceTable } from "./types";

/** Reach: phones, tablets and installable apps. */
export const REACH_MOBILE_GUIDANCE: GuidanceTable = {
  android_notification_permission: {
    problem: "The app does not declare permission to show notifications",
    why: "On Android 13 and later the app's notifications are silently dropped, so users miss messages and reminders and nobody sees an error.",
    fix: "Add `<uses-permission android:name=\"android.permission.POST_NOTIFICATIONS\"/>` to the manifest. Ask at a sensible moment with `registerForActivityResult(ActivityResultContracts.RequestPermission())`, on `Build.VERSION.SDK_INT >= 33`, and handle a refusal. Install fresh on an Android 13 or newer device and confirm the prompt and then a notification appear.",
    effort: "S",
  },
  viewport_meta: {
    problem: "The page is not set up to fit phone screens",
    why: "Phones show a shrunken desktop page, so visitors have to pinch and drag to read anything. Most will leave.",
    fix: "Add `<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">` to `<head>`. Do not add `user-scalable=no` or `maximum-scale=1`, which stop people zooming in. Next.js adds this for you unless it has been overridden. Then check the layout at 375 pixels wide.",
    effort: "S",
  },
  crawl_viewport_meta: {
    problem: "Some pages are not set up to fit phone screens",
    why: "Visitors who reach those pages from search on a phone see tiny desktop text, even though the homepage looks fine.",
    fix: "The pages listed most likely use an older template. Add the viewport meta tag to that template's `<head>`, or move the pages onto the shared layout. Open each one on a phone afterwards, since old pages may also have fixed widths that need changing.",
    effort: "S",
  },
  html_lang: {
    problem: "The page does not declare its language",
    why: "Screen readers may use the wrong accent and browsers may offer to translate a page the visitor can already read.",
    fix: "Add the language to the root tag, `<html lang=\"en-GB\">`. In Next.js it goes in `app/layout.tsx`; in a Vite app, in `index.html`. If the site is translated, set it from the active language on each page.",
    effort: "S",
  },
  aria_attributes: {
    problem: "No accessibility attributes were seen in the page",
    why: "This is only a hint. Well-written HTML needs few of them, but icon buttons, menus and pop-ups usually need some.",
    fix: "Do not add attributes just to have them. Check that icon buttons have `aria-label`, menus have `aria-expanded`, the current page link has `aria-current=\"page\"`, and pop-ups are native `<dialog>` elements. Run the axe DevTools extension: if it finds nothing and Tab works throughout, leave the page as it is.",
    effort: "S",
  },
  responsive_images: {
    problem: "Images are the same large file on every device",
    why: "Phone users download pictures sized for a desktop screen, which is slow and uses up their data.",
    fix: "Provide sizes with `srcset=\"hero-480.webp 480w, hero-1200.webp 1200w\" sizes=\"100vw\"`, in WebP or AVIF, and add `loading=\"lazy\"` to images below the first screen. In Next.js, `next/image` does all this if you set `sizes`. Always set width and height. Check the downloaded size in the Network tab at phone width.",
    effort: "M",
  },
  favicon: {
    problem: "The site has no icon for browser tabs and bookmarks",
    why: "Your tab shows a blank page symbol, which is harder to find among others and looks unfinished.",
    fix: "Add `<link rel=\"icon\" href=\"/icon.svg\" type=\"image/svg+xml\">`, a 32 pixel `/favicon.ico` as a fallback, and `<link rel=\"apple-touch-icon\" href=\"/apple-touch-icon.png\">` at 180 by 180. In Next.js, put `icon.svg`, `favicon.ico` and `apple-icon.png` in `app/`. Browsers cache icons, so check in a private window.",
    effort: "S",
  },
  pwa_manifest: {
    problem: "The site has no web app manifest",
    why: "Nice to have: people who add the site to their phone's home screen get a proper name and icon. It matters most for apps used every day.",
    fix: "Serve `/manifest.webmanifest` with `name`, `short_name`, `start_url`, `display: \"standalone\"`, `theme_color`, and 192 and 512 pixel icons, linked with `<link rel=\"manifest\">`. In Next.js use `app/manifest.ts`. Check it under Application, Manifest in Chrome dev tools. A brochure site can skip this.",
    effort: "S",
  },
  web_push_notifications: {
    problem: "Browser notifications are not offered",
    why: "Nice to have, and only when people truly want to be told something at once. Most sites do better with email.",
    fix: "If there is a clear need, register a service worker, call `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })` after the person asks for alerts, store the subscription and send with the `web-push` package. On iPhone it works only once the site has been added to the home screen.",
    effort: "L",
  },
  push_permission_polite: {
    problem: "The page may ask to send notifications too early",
    why: "People asked before they know why press Block, and you cannot ask them again. Browsers also hide the prompts of sites that get many refusals.",
    fix: "Never call `Notification.requestPermission()` on page load. Show your own button first (\"Tell me when my order ships\") and call it from that button's click handler. Offer a way to turn alerts off. If the call is already inside a click handler, no change is needed.",
    effort: "S",
  },
  offline_mode_capable: {
    problem: "The site does not work without a connection",
    why: "Nice to have for tools people use on trains or on site. An ordinary website does not need it.",
    fix: "If offline use matters, add a service worker with Workbox or Serwist: cache the app's own files, show an offline page when the network fails, and queue changes to send later. Never cache personal pages on a shared device. Test with Network set to Offline in dev tools.",
    effort: "L",
  },
  reduced_motion_css: {
    problem: "No reduced-motion setting was found in the site's styles",
    why: "Visitors who feel ill from moving screens have told their device so, and the site has nothing to honour that.",
    fix: "Add to the global stylesheet: `@media (prefers-reduced-motion: reduce) { *, ::before, ::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; } }`. Then handle JavaScript animations separately. If nothing on the site moves, skip it.",
    effort: "S",
  },
  high_contrast_css: {
    problem: "No increased-contrast styles were found",
    why: "Nice to have: it helps a small group with low vision who switch this on for their whole device.",
    fix: "In your global stylesheet, override the colour variables under `@media (prefers-contrast: more)`: darker secondary text, solid borders, no translucent panels. Also check the site in Windows contrast themes, where `@media (forced-colors: active)` applies and backgrounds disappear.",
    effort: "S",
  },
  biometric_auth_signals: {
    problem: "No fingerprint, face or passkey sign-in was seen",
    why: "Passkeys spare people a password on their phone and cannot be typed into a fake site. This is an improvement, not a fault.",
    fix: "Turn on passkeys in your sign-in provider if it offers them (Clerk, Auth0 and Better Auth do), or use `@simplewebauthn/server` and `@simplewebauthn/browser` for the WebAuthn calls. Keep another sign-in and recovery method. Test registering on a phone and signing in on a laptop.",
    effort: "L",
  },
  gesture_navigation: {
    problem: "No swipe gestures were seen",
    why: "Nice to have: swiping feels natural for galleries and tabs on a phone. Buttons must do the job as well.",
    fix: "For carousels, use CSS scroll snap (`scroll-snap-type: x mandatory` with `scroll-snap-align: start`), which gives swiping without JavaScript. Always keep visible previous and next buttons, and leave the screen edges alone, as phones use them to go back.",
    effort: "M",
  },
  apple_app_clip_support: {
    problem: "No App Clip is offered for the iPhone app",
    why: "Nice to have: an App Clip lets someone do one quick task, such as paying for parking, without installing the app. Most apps have no use for it.",
    fix: "Consider it only if customers meet you in person or through a code to scan. If so, add an App Clip target in Xcode for that one task, set up the experience in App Store Connect and associate the domain. Otherwise add a Smart App Banner, `<meta name=\"apple-itunes-app\" content=\"app-id=123456789\">`, and leave it there.",
    effort: "L",
  },
  android_instant_app: {
    problem: "No Android Instant App was found",
    why: "Nothing is wrong. Google has retired this way of running an app without installing it, so it is not worth building.",
    fix: "Do not build one; remove any leftover instant-app module or `com.google.android.gms:play-services-instantapps` dependency. To move people from the website into the app, set up Android App Links instead: an `autoVerify=\"true\"` intent filter and `/.well-known/assetlinks.json` with your signing certificate's fingerprint.",
    effort: "S",
  },
};
