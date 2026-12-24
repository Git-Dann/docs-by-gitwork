import type { GuidanceTable } from "./types";

/** Store listings (Apple, Google, Chrome) and the website's links to the mobile app. */
export const APPS_STORE_GUIDANCE: GuidanceTable = {
  // ── Listing ──
  store_page_live: {
    problem: "The store listing is gone or not public",
    why: "Nobody can install the app, and every link and advert pointing to it is wasted.",
    fix: "Open the listing in a private window to confirm. Then check the app's status in App Store Connect, Play Console or the Chrome developer dashboard: look for a removal notice, an expired agreement or membership, or a country that was switched off. Fix the stated reason and resubmit. If the app moved, update your links to the new address.",
    effort: "M",
  },
  store_app_title: {
    problem: "The listing data shows no app name",
    why: "People searching the store may not find the app or know what it is. This is rare for a live listing, so check the page before changing anything.",
    fix: "Open the public listing. If the name is missing, set it in the store console: 30 characters at most on the App Store and Google Play, and the manifest's `name` for a Chrome extension. Lead with the brand, then what it does. Check that every language you list in has a name.",
    effort: "S",
  },
  store_description: {
    problem: "The store description is too short to explain the app",
    why: "People decide in seconds whether to install. If the text does not say what the app does and who it helps, they move on.",
    fix: "Write at least three short paragraphs: the problem it solves, the main features, and how pricing and privacy work. Put the most useful sentence first, as the rest is hidden behind \"more\". On Google Play, use most of the 80 characters in the short description too. Do not pad it with repeated keywords.",
    effort: "S",
  },
  store_screenshots: {
    problem: "The listing has fewer than three screenshots",
    why: "Screenshots are what most people look at before installing. With so few, they cannot tell what the app is like to use.",
    fix: "Upload four or more screenshots of real screens, most convincing first, each with a short caption saying what the person can do. Use the sizes the console asks for: 6.9-inch iPhone for Apple, at least 1080px on the short side for Google Play, 1280x800 for Chrome (five at most). Update them when the design changes.",
    effort: "M",
  },
  store_ratings: {
    problem: "The store shows no rating for the app",
    why: "People trust an app less when nobody has rated it. New apps all start here, so it is a gap to close over time.",
    fix: "Ask users at a good moment, such as after they finish a task, with `AppStore.requestReview(in:)` or SwiftUI's `requestReview` on iOS, or the Play In-App Review API on Android. For an extension, link to its reviews page. Never offer rewards, or show the prompt only to people you expect to rate highly.",
    effort: "M",
  },
  store_privacy_policy: {
    problem: "The store listing does not link a privacy policy",
    why: "Apple and Google require one for every app, and Chrome requires one for extensions that handle user data. Without it an update can be refused or the listing taken down.",
    fix: "Publish the policy on a public page of your own site, not behind sign-in. Add its address under App Privacy in App Store Connect, App content in Play Console, or the Privacy tab in the Chrome dashboard. Link it inside the app as well. Check the link opens in a private window.",
    effort: "S",
  },
  store_privacy_policy_owner: {
    problem: "The privacy policy sits on a site that doesn't match the publisher",
    why: "People may be reading a policy that names a different company, such as the platform the app was built on. This compares names only, so it may be fine if you trade under another name.",
    fix: "Open the linked policy and check it names your business as responsible for the data and covers this app. If it is a supplier's generic policy, write your own, host it on your domain and change the link in the store console. If the domain is yours, mention the trading name in the policy so the connection is clear.",
    effort: "S",
  },
  store_age_rating: {
    problem: "The listing shows no age rating",
    why: "Parents and schools use it to decide what is allowed, and devices with parental controls can hide apps that have none.",
    fix: "Complete the age rating questions in App Store Connect under App Information, or the content rating questionnaire in Play Console. Answer for everything users can reach, including chat, web pages and AI features. Submit it again after adding any of these. Check the public listing once it has been updated.",
    effort: "S",
  },
  store_iap_disclosed: {
    problem: "In-app purchases may not be shown on the listing",
    why: "Customers who find charges after installing feel misled, and the stores expect paid items to be declared.",
    fix: "If the app sells digital goods or subscriptions, create each one in App Store Connect or Play Console and submit it with a release; the store then adds the label itself. Mention prices in the description. If everything is free, or you only sell physical goods or services, nothing is needed.",
    effort: "S",
  },
  store_preview_video: {
    problem: "The listing has no preview video",
    why: "Nice to have: a short video shows how the app feels better than pictures can. Plenty of good apps manage without one.",
    fix: "Record 15 to 30 seconds of the app doing its main job, with no sound needed to follow it. Upload it as an App Preview in App Store Connect, or paste a YouTube link in Play Console or the Chrome dashboard. Do not use footage of features that are not in the app.",
    effort: "M",
  },
  store_last_updated: {
    problem: "The extension has not been updated for over a year",
    why: "People take an old date as a sign it has been abandoned, and browser changes may have broken parts of it.",
    fix: "Install the current version in the latest Chrome and test every feature. Update libraries with `npm outdated`, fix anything deprecated, raise the version and publish. Refresh the screenshots at the same time. A small check every three months is easier than a rescue.",
    effort: "M",
  },
  // ── Apple ──
  appstore_subtitle: {
    problem: "The App Store listing has no subtitle",
    why: "Apple shows only the category under the name, wasting a line that helps people find and understand the app.",
    fix: "In App Store Connect, under App Information, add a subtitle of up to 30 characters saying what the app does, such as \"Track invoices and get paid\". Use words not already in the name, since Apple searches both. It goes live with your next version. Add one for each language you list in.",
    effort: "S",
  },
  appstore_privacy_label: {
    problem: "The App Store listing shows no privacy details",
    why: "Apple requires every app to say what data it collects. Without it you cannot submit an update, and people are left guessing what happens to their data.",
    fix: "In App Store Connect, open App Privacy and answer for every kind of data the app and its libraries collect, such as analytics, crash reports and adverts. Xcode's Generate Privacy Report on an archive helps you find what libraries collect. Make the answers match your privacy policy, then publish; no new build is needed.",
    effort: "M",
  },
  // ── Google Play ──
  playstore_data_safety: {
    problem: "Data safety is missing, or says users can't have data deleted",
    why: "Google requires the section, and people read it before installing. If your app has accounts, Google also requires a way to delete them.",
    fix: "In Play Console, open App content, Data safety and answer for your own code and every SDK. If the app has accounts, add an in-app delete option and a public web page for deletion requests, then give that address in the form. If you do delete data on request, correct the answer that says otherwise.",
    effort: "M",
  },
  playstore_content_rating: {
    problem: "Google Play shows no content rating for the app",
    why: "Unrated apps can be removed from Google Play or blocked in some countries.",
    fix: "In Play Console, go to App content, Content rating, and complete the IARC questionnaire, which gives you a rating for each region. Fill it in again whenever you add user posts, chat, gambling-like features or stronger content.",
    effort: "S",
  },
  // ── Chrome Web Store ──
  cws_privacy_practices: {
    problem: "The extension's privacy practices could not be confirmed",
    why: "The store shows people what data an extension collects. If that section is empty or unclear, careful users and company IT teams are less likely to install it.",
    fix: "In the Chrome developer dashboard, open the Privacy tab. Fill in the single purpose, justify each permission, tick every type of data you handle, and certify the limited-use statements. Then check the Privacy section on the public listing. Your privacy policy must say the same.",
    effort: "S",
  },
  cws_trader_status: {
    problem: "The listing says non-trader but looks like a business",
    why: "In the EU, customers have consumer rights when they deal with a trader. A business marked as a non-trader gives them the wrong information.",
    fix: "In the Chrome developer dashboard, open Account and review the trader declaration. If you publish as part of your business, choose trader and verify the contact details it asks for. These appear on the listing, so use business details. If you are unsure which applies, check with your adviser.",
    effort: "S",
  },
  cws_trust_badges: {
    problem: "The extension has no Featured or Established Publisher badge",
    why: "Nice to have: badges reassure people choosing between similar extensions. Most extensions do not have one.",
    fix: "Verify your website and switch on two-step sign-in for the publisher account. Keep a clean policy record, use Manifest V3 and ask for as few permissions as possible. Improve the screenshots and description, then nominate the extension for the Featured badge through Chrome Web Store developer support. Chrome decides who gets one.",
    effort: "M",
  },
  // ── Website to app ──
  apple_touch_icon: {
    problem: "The site has no icon for iPhone home screens",
    why: "Someone who saves your site to their home screen gets a generic tile, not your logo.",
    fix: "Export a 180x180 PNG with a solid background and no rounded corners. Serve it at `/apple-touch-icon.png` and add `<link rel=\"apple-touch-icon\" href=\"/apple-touch-icon.png\">` to the `<head>`. In the Next.js App Router, just add `app/apple-icon.png`. Use Add to Home Screen on an iPhone to check.",
    effort: "S",
  },
  app_icon_sizes: {
    problem: "The iPhone home-screen icon is too small",
    why: "iPhones stretch it, so your logo looks blurred next to other apps.",
    fix: "Replace the file with a 180x180 PNG made from the original artwork, not an enlarged copy, and declare it: `<link rel=\"apple-touch-icon\" sizes=\"180x180\" href=\"/apple-touch-icon.png\">`. Remove the smaller entry, since iOS shrinks the large one when it needs to. Rename the file if a CDN keeps serving the old one.",
    effort: "S",
  },
  apple_app_store: {
    problem: "The page does not link to an App Store listing",
    why: "iPhone visitors who would install your app have to go and search for it. If you have no iPhone app, there is nothing to fix.",
    fix: "Add Apple's official \"Download on the App Store\" badge linking to `https://apps.apple.com/app/id<your-app-id>`, near the main call to action and in the footer, with alt text on the image. A campaign token on the link lets App Store Connect show how many installs it brings.",
    effort: "S",
  },
  google_play_store: {
    problem: "The page does not link to a Google Play listing",
    why: "Android visitors cannot get to your app from your own site. Ignore this if there is no Android app.",
    fix: "Add the official Google Play badge linking to `https://play.google.com/store/apps/details?id=<package>`, beside the App Store badge if you have one. Add a `referrer` parameter so Play Console shows which installs came from the site. Check the link on an Android phone opens the store app.",
    effort: "S",
  },
  smart_app_banner_meta: {
    problem: "iPhone visitors are not shown a banner for your app",
    why: "Nice to have: Safari can show a small banner that opens or installs your app. It only helps if you have an iPhone app.",
    fix: "Add `<meta name=\"apple-itunes-app\" content=\"app-id=123456789\">` to the `<head>`, using your App Store ID. Add `app-argument=https://yourdomain.com/this-page` so the app opens on the same content. In Next.js, use `itunes: { appId }` in `metadata`. The banner shows only in Safari on a real iPhone or iPad.",
    effort: "S",
  },
  amazon_app_store: {
    problem: "There is no link to an Amazon Appstore listing",
    why: "Nice to have: it matters only if your customers use Fire tablets or Fire TV. Amazon stopped supporting its store on other Android phones in August 2025.",
    fix: "Decide first whether Fire devices matter to you. If they do, submit your Android build in the Amazon Developer Console, replacing Google-only services such as Play Billing and Firebase messaging with Amazon's versions, then link the listing. If not, leave it.",
    effort: "L",
  },
  app_listing_screenshots: {
    problem: "The page shows no obvious screenshots of the app",
    why: "Visitors like to see what they will get before they install. This looks at the web page, not your store listing.",
    fix: "Add three to five current screenshots near the download buttons, framed at phone size, with alt text saying what each shows. Reuse your store images so both match. Serve them as WebP or AVIF with `width` and `height` set so they do not slow the page.",
    effort: "S",
  },
  universal_links: {
    problem: "Links to your site cannot open your iPhone app",
    why: "People who have the app still land on the website, often signed out, when they tap a link in an email or message. No iPhone app means no action.",
    fix: "Serve JSON at `https://yourdomain/.well-known/apple-app-site-association` over HTTPS, with no redirect and `Content-Type: application/json`, listing `<TeamID>.<bundleID>` and the paths under `applinks.details`. Add the Associated Domains capability `applinks:yourdomain` in Xcode. Reinstall the app and tap a link in Notes to test.",
    effort: "M",
  },
  android_asset_links: {
    problem: "The site has no file linking it to your Android app",
    why: "Android cannot tell that the app is yours, so links open in the browser for people who already have it installed. Skip this if there is no Android app.",
    fix: "Publish `/.well-known/assetlinks.json` with `relation: [\"delegate_permission/common.handle_all_urls\"]`, your package name and the SHA-256 fingerprint from Play Console's app signing page. Add `android:autoVerify=\"true\"` to the app's `https` intent filter. Google's Statement List Tester confirms the file is right.",
    effort: "S",
  },
  wallet_payments: {
    problem: "Apple Pay and Google Pay were not seen on this page",
    why: "Paying by wallet saves typing a card number on a phone, where many people give up. They may already be in your checkout, which this scan did not open.",
    fix: "With Stripe, use Checkout or the Express Checkout Element, switch the wallets on under Payment methods in the dashboard, and register your domain. Other providers have a similar setting. Test on a real iPhone and Android phone with a saved card. If they are in the checkout, show their logos on the pricing page.",
    effort: "M",
  },
};
