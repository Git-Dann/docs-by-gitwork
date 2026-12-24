import type { GuidanceTable } from "./types";

/** Authentication checks read from the source: sessions, tokens, passwords, one-time codes. */
export const PLATFORM_AUTH_REPO_GUIDANCE: GuidanceTable = {
  "auth_x_password_hashing_modern": {
    problem: "No proper password hashing was found in the sign-in code",
    why: "If the database ever leaks, passwords stored as plain text or a fast hash can be read or guessed quickly. Many people reuse passwords, so your customers' email and bank accounts are at risk too.",
    fix: "Hash passwords with Argon2id, or bcrypt with a cost of at least 10, using a well-known library, and check them with the library's own verify function. Never use MD5, SHA-1 or a bare SHA-256. Rehash existing users the next time they sign in. If a provider such as Clerk, Auth0 or Supabase holds the passwords, there is nothing to change.",
    effort: "M",
  },
  "auth_x_session_rotation": {
    problem: "The session ID may stay the same after someone signs in",
    why: "An attacker who plants a session cookie in someone's browser before sign-in would then share their signed-in account. The victim sees nothing unusual.",
    fix: "Issue a new session ID straight after the password or code is accepted, before setting the user on it. Most frameworks have one call for this, and many built-in sign-in features already make it. Do the same when someone's role changes. To test, compare the session cookie before and after signing in: the value must differ.",
    effort: "S",
  },
  "auth_x_token_expiry": {
    problem: "No expiry was found on the access tokens this code issues",
    why: "A token with no expiry works for ever. If one is copied from a laptop, a log or a browser extension, whoever holds it stays signed in as that customer.",
    fix: "Set a short life, such as 15 minutes, when signing the token, and use a refresh token to stay signed in. If this code only verifies tokens issued elsewhere, set the lifetime at the issuer and reject tokens with no `exp`. Decode a fresh token and check it carries `exp`.",
    effort: "S",
  },
  "auth_x_jwt_algorithm_pinned": {
    problem: "Token checks do not say which signing algorithm to accept",
    why: "Some token libraries trust the algorithm named inside the token itself. An attacker can then forge a token that passes the check and sign in as anyone, including an administrator.",
    fix: "Pass your library the one algorithm you use, such as `RS256`, every time you verify a token, and never let the token choose. Keep the library up to date. Add a test that a token with `alg: none` is rejected.",
    effort: "S",
  },
  "auth_x_login_rate_limit": {
    problem: "No limit on repeated sign-in attempts was found",
    why: "Criminals try lists of leaked passwords against every sign-in form they can find. With no limit, a script can test thousands against your customers' accounts.",
    fix: "Limit attempts on the sign-in, password-reset and code routes by both account and IP address, for example 5 failures in 15 minutes. Most frameworks have this built in or as a small add-on. Keep the counter in Redis or the database so every server shares it, and answer with 429 and `Retry-After`. If a firewall or gateway already limits these paths, confirm the rule covers them.",
    effort: "M",
  },
  "auth_x_timing_safe_compare": {
    problem: "A secret or signature is compared with an ordinary equals check",
    why: "An ordinary comparison stops at the first wrong character, and that tiny time difference can help an attacker guess a key or signature piece by piece. It is hard to do over the internet, but the fix is one line.",
    fix: "Use your language's constant-time comparison for signatures, API keys and shared secrets, in place of an ordinary equals. It is in the standard crypto library almost everywhere. Hash both values with SHA-256 first if they can be different lengths.",
    effort: "S",
  },
  "auth_x_mfa_available": {
    problem: "No second sign-in step was found in the code",
    why: "With a password alone, one leaked or reused password is enough to take over an account. This matters most for administrators and anyone who can see customer data.",
    fix: "Offer an authenticator app or passkeys, and require one for administrators. Most sign-in providers have it ready to switch on. For your own sign-in, use a maintained WebAuthn or TOTP library, and issue recovery codes. If your provider already enforces it, no code change is needed.",
    effort: "M",
  },
  "auth_x_password_reset_token_ttl": {
    problem: "Password reset links may never expire",
    why: "An old reset email sitting in an inbox works like a spare key. Anyone who later gets into that mailbox, or is forwarded the message, can take the account.",
    fix: "Store an `expiresAt` with each reset token, 30 to 60 minutes ahead, and refuse the token once it has passed. Save only a hash of the token, and delete older ones when a new link is requested. Test it by using a link after its expiry: it must fail.",
    effort: "S",
  },
  "auth_x_oauth_state": {
    problem: "Third-party sign-in has no visible protection against forged callbacks",
    why: "Without a check that the reply belongs to the request that started it, an attacker can link their own Google or GitHub account to someone else's profile and get in later.",
    fix: "Create a random `state` for every sign-in, keep it in a short-lived HttpOnly cookie, and reject the callback if it does not match. Send a PKCE `code_challenge` with `code_challenge_method=S256` as well. Most sign-in libraries and provider SDKs do this for you, so prefer them to hand-written code.",
    effort: "M",
  },
  "auth_x_logout_invalidates": {
    problem: "Signing out may leave the old session working",
    why: "Someone who signs out on a shared computer expects to be safe. If only the cookie is cleared, a copy of the session or token taken earlier still opens the account.",
    fix: "End the session on the server as well as clearing the cookie: destroy the stored session, delete its row in the database, or revoke the refresh token for JWTs. Test it by copying the cookie, signing out and calling an account route with the copy: it should return 401.",
    effort: "S",
  },
  "auth_depth_session_cookie_flags": {
    problem: "The session cookie is missing some of its safety settings",
    why: "The session cookie is what keeps a customer signed in. Without these settings a script on the page can read it, or the browser can send it over an unencrypted connection.",
    fix: "Set `HttpOnly`, `Secure` and `SameSite=Lax` on the session cookie in your framework's session settings. If `Secure` is off only for local work, make it depend on the environment. Behind a proxy, tell the framework to trust it, or it may think the site is on plain http. Confirm in production by reading the `Set-Cookie` header in the browser's network tab.",
    effort: "S",
  },
  "auth_depth_csrf_state_change": {
    problem: "No protection against forged form submissions was found",
    why: "Browsers attach cookies automatically, so another website may be able to submit a request as your signed-in customer, such as changing their email address.",
    fix: "Set the session cookie to `SameSite=Lax` or `Strict`, never change data on a GET, and reject POST, PUT, PATCH and DELETE requests whose `Origin` header is not your own site. Turn on your framework's CSRF token where forms are used, and check nobody has switched it off for a route.",
    effort: "M",
  },
  "auth_depth_sensitive_reauthentication": {
    problem: "Sensitive account changes do not appear to ask for the password again",
    why: "Anyone who picks up a laptop left signed in, or gets hold of a session, could change the email, password or payout details and lock the real owner out.",
    fix: "Before changing an email, password, payout account or owner, or deleting an account, require the current password, a passkey or a fresh code. Record when the user last proved who they are and refuse the action if that was over 10 minutes ago. Check it on the server, and email the old address when the change is made.",
    effort: "M",
  },
  "auth_depth_generic_login_errors": {
    problem: "Sign-in errors reveal whether an email address has an account",
    why: "Anyone can find out which people are your customers by trying email addresses. That is a privacy leak in itself, and it gives attackers a ready list to target.",
    fix: "Return the same status and wording for an unknown account and a wrong password, for example 401 with \"Email or password is incorrect\". When no user is found, still compare the password against a dummy hash so both answers take about the same time. Apply the same rule to password reset: \"If that address has an account, we have sent a link\".",
    effort: "S",
  },
  "auth_depth_recovery_single_use": {
    problem: "A password reset link may work more than once",
    why: "If a reset link still works after it has been used, anyone who sees that email later can change the password again and take the account.",
    fix: "Mark the token as used in the same database transaction that changes the password, with a condition such as `UPDATE reset_tokens SET used_at = now() WHERE id = $1 AND used_at IS NULL`, and stop if no row changed. Then sign out the user's other sessions. Test by opening the same link twice: the second must fail.",
    effort: "S",
  },
  "auth_depth_session_absolute_expiry": {
    problem: "No maximum session length was found",
    why: "A session that renews every time it is used can last for ever. If one is stolen, the thief keeps access for as long as they keep using it.",
    fix: "Store when each session was created and refuse it after a fixed limit, such as 30 days for customers and 12 hours for administrators, however active it is. A rolling cookie lifetime only covers idle time, so check the start time on the server too. Sign-in providers have session lifetime settings to review.",
    effort: "S",
  },
  "auth_depth_admin_step_up": {
    problem: "Admin actions do not appear to need a fresh identity check",
    why: "One stolen or unattended admin session could delete customers, export data or change roles. An extra check at that moment limits the damage.",
    fix: "For destructive admin actions such as deleting users, exporting data or changing roles, require a passkey or authenticator code entered in the last few minutes. Put it in one server guard, for example `requireRecentMfa(session, 10)`, and return 403 when it is stale. As a first step, require a second factor for every admin sign-in.",
    effort: "M",
  },
  "auth_depth_oauth_redirect_allowlist": {
    problem: "The address people return to after sign-in may not be checked",
    why: "If the return address can be set to anything, a link that starts on your real site can end on a fake one. That makes phishing convincing, and it can leak sign-in codes.",
    fix: "Never pass a `returnTo` or `next` value straight to a redirect. Resolve it against your own address, compare scheme and host with your own, and fall back to a fixed page if they differ. Register exact redirect addresses with each provider, with no wildcards. Test with `?next=https://example.com` and `?next=//example.com`: both must stay on your site.",
    effort: "S",
  },
  "web_jwt_verification": {
    problem: "A sign-in token is read without checking its signature",
    why: "A token whose signature is not checked can be edited by anyone. A person could change the user ID inside it and be treated as another customer, or as an administrator.",
    fix: "Remove `\"none\"` from every `algorithms` list, and remove `verify=False` or `\"verify_signature\": False` from calls whose claims you act on. Verify with the key and one fixed algorithm: `jwt.decode(token, key, algorithms=[\"RS256\"])`. If the unverified read only picks which key to use, verify straight afterwards and use only the verified claims.",
    effort: "S",
  },
  "otp_attempt_limiting": {
    problem: "One-time codes can be guessed without a visible limit",
    why: "A six-digit code has only a million combinations. With unlimited tries, a script can work through them and get into a customer's account.",
    fix: "Store an attempt count beside each code and cancel the code after 5 wrong guesses, as well as after about 10 minutes. Increase the count in the database before comparing, so parallel requests cannot slip past it, and limit attempts per account so asking for new codes does not reset the limit. Test that the sixth wrong guess fails and the right code no longer works.",
    effort: "S",
  },
  "otp_resend_cooldown": {
    problem: "One-time codes can be resent again and again without a wait",
    why: "Anyone could trigger endless texts or emails to a person. You pay for each message, and fraudsters run up text bills on purpose this way.",
    fix: "Save `lastSentAt` with the code and refuse another send for 60 seconds, then cap sends at about 5 an hour per account and per IP address. Enforce it on the server, not only by disabling the button, and return 429 with `Retry-After`. For texts, also limit which countries you send to in your SMS provider.",
    effort: "S",
  },
};
