import type { GuidanceTable } from "./types";

/** Email deliverability: the domain's DNS records, and the code that sends the mail. */
export const PLATFORM_EMAIL_GUIDANCE: GuidanceTable = {
  // ── DNS records on the domain ──────────────────────────────────────────────
  dmarc_quarantine_reject: {
    // Fires with no DMARC record at all, with p=none, and with a record that has no usable policy.
    problem: "Nothing tells inbox providers to hold back email faking your address",
    why: "Anyone can put your domain in the From line. Without a DMARC policy of quarantine or reject, each inbox provider decides for itself, so a false invoice or password reset from \"you\" may land in a customer's inbox.",
    fix: "Go in steps, so your own email isn't blocked. Publish `v=DMARC1; p=none; rua=mailto:dmarc@example.com` as a TXT record at `_dmarc.example.com` and read the reports for a few weeks. Set up SPF or DKIM on your domain for every real sender they show. Then move to `p=quarantine`, and to `p=reject` once the reports stay clean. If an `sp=none` tag covers this subdomain, raise that too.",
    effort: "M",
  },
  spf_hardfail: {
    // Not a fault on its own: `~all` with an enforced DMARC policy passes this check.
    problem: "Your list of approved email senders does not say to refuse the rest",
    why: "SPF names the servers allowed to send your email. Yours ends in a soft or open setting, and no DMARC policy covering all your mail backs it up, so a faked message is at most marked as suspicious.",
    fix: "You don't have to switch to `-all`. List every service that sends for you, then set DMARC to `p=quarantine` or `p=reject` for all mail and keep `~all`: that is a sound setup, and it is kinder to forwarded email. Use `-all` for a domain that sends no email, or when you are sure the list is complete. Never leave `+all`, `?all` or no ending at all.",
    effort: "S",
  },
  dmarc_aggregate_reporting: {
    problem: "Nobody receives the reports on who sends email as this domain",
    why: "DMARC reports show which servers send mail using your domain and whether it passes. Without them you can't tell a scammer from a forgotten billing tool, so tightening the policy is a guess.",
    fix: "Add a report address to the DMARC record, such as `rua=mailto:dmarc@example.com`. The reports are XML files, so point it at a DMARC report service that turns them into tables. If the address is on another domain, that domain has to publish a small DNS record agreeing to receive them; the service will give it to you.",
    effort: "S",
  },
  dmarc_full_coverage: {
    problem: "The rule against email faking this domain covers only part of the mail",
    why: "The DMARC record has a `pct` below 100, so inbox providers are asked to apply the policy to only a share of the messages that fail. The rest get the next weaker treatment.",
    fix: "A lower `pct` is fine while you roll the policy out. Once the reports show your real senders passing, remove the `pct` tag, which means 100, or set `pct=100`. Leave the date you plan to do it somewhere the team will see it.",
    effort: "S",
  },
  dkim_record_present: {
    problem: "Email from this domain may not carry a signature inboxes can check",
    why: "A DKIM signature shows a message really came from you and wasn't changed on the way. Gmail and Yahoo ask bulk senders for it, and it still works when a message is forwarded, where SPF usually doesn't.",
    fix: "Turn on DKIM for your own domain in every service that sends for you (your mailbox provider, and any billing, support or newsletter tool) and add the DNS records each one gives you, normally at `selector._domainkey.example.com`. Then send yourself a message and look at its original headers for `dkim=pass` with your domain in `d=`. Use 2048-bit keys where the provider offers them.",
    effort: "S",
  },
  spf_single_record: {
    problem: "The domain has more than one list of approved email senders",
    why: "A domain may publish only one SPF record. With two or more, mail servers treat the check as an error and ignore them all, so real email is more likely to go to spam.",
    fix: "Merge them into one TXT record: one `v=spf1`, every `include:` from both, and one ending. For example `v=spf1 include:_spf.google.com include:sendgrid.net ~all`. Delete the others, and check the merged record needs no more than 10 DNS lookups.",
    effort: "S",
  },
  bimi_record_present: {
    problem: "Your logo is not set up to show beside your email",
    why: "Nice to have: a BIMI record lets some inboxes show your logo next to a message. It is about recognition. It doesn't protect your domain or get more email delivered.",
    fix: "Only worth starting once DMARC is at `p=quarantine` or `p=reject`, because inboxes require that. Host your logo as an SVG in the Tiny PS profile over HTTPS and add a TXT record at `default._bimi.example.com`: `v=BIMI1; l=https://example.com/logo.svg`. Gmail and Apple also ask for a paid certificate for the logo.",
    effort: "M",
  },
  mta_sts_policy: {
    problem: "Other mail servers are not told to insist on encryption to yours",
    why: "Nice to have: almost all email already travels encrypted. An MTA-STS policy stops someone on the network from forcing a message to you to be sent in the clear.",
    fix: "Publish the policy at `https://mta-sts.example.com/.well-known/mta-sts.txt`, listing your mail servers, and a TXT record at `_mta-sts.example.com`: `v=STSv1; id=20260101`. Start with `mode: testing` and TLS reporting on, then change to `mode: enforce`. Change the `id` whenever you edit the policy, or senders keep the old one.",
    effort: "M",
  },
  tls_rpt_record: {
    problem: "Nobody is told when email to you can't be sent encrypted",
    why: "Nice to have: TLS reports tell you when another mail server had trouble setting up an encrypted connection to yours. They matter most if you publish an MTA-STS policy.",
    fix: "Add a TXT record at `_smtp._tls.example.com`: `v=TLSRPTv1; rua=mailto:tls-reports@example.com`. A DMARC report service will often take these too.",
    effort: "S",
  },
  tls_rpt_destination: {
    problem: "The record asking for email encryption reports gives nowhere to send them",
    why: "Nice to have: the TLS reporting record exists, but it has no address the reports can go to, so other mail servers can't send you any.",
    fix: "Edit the TXT record at `_smtp._tls.example.com` so it has a full address: `v=TLSRPTv1; rua=mailto:tls-reports@example.com`. An `https:` address works as well. Without the `mailto:` or `https:` part it is ignored.",
    effort: "S",
  },
  transactional_subdomain: {
    problem: "No separate address was found for the email your product sends",
    why: "Nice to have: sending receipts and password resets from their own subdomain keeps them apart from newsletters, so a badly received campaign is less likely to hold them up.",
    fix: "In your email provider, add a sending domain such as `mail.example.com` and publish the SPF and DKIM records it gives you. Use it for account email, and a different one such as `news.example.com` for marketing. At a few hundred messages a month this makes little difference.",
    effort: "M",
  },

  // ── Code that sends mail ───────────────────────────────────────────────────
  mail_x_transactional_provider: {
    problem: "The code does not show a known email service doing the sending",
    why: "Email sent straight from an application server often goes to spam, because the server has no sending history. Password resets and receipts are the messages people notice missing.",
    fix: "Send through a service such as Postmark, Amazon SES, Resend, SendGrid or Mailgun, with its SPF and DKIM records on your domain. If your SMTP settings already point at one, this is done: say so in the README or the example environment file, so the next person can see it.",
    effort: "M",
  },
  mail_x_reply_to_set: {
    problem: "Replies to the product's email may go to an address nobody reads",
    why: "Nice to have: people reply to receipts and account email. If the sender is a no-reply address and there is no reply-to, those questions are lost.",
    fix: "Set a reply-to on every message, such as `support@example.com`, in the one place the code sends mail. Check that somebody reads that mailbox.",
    effort: "S",
  },
  mail_x_plaintext_alternative: {
    problem: "HTML email is sent without a plain-text version",
    why: "Some inboxes, watches and screen reader setups show the text version, and spam filters can mark down a message that only has HTML.",
    fix: "Pass a text body beside the HTML in the same send call, and keep the links and codes in it readable. Most mail libraries can make the text from the HTML; some providers do it for you, so check before writing it by hand.",
    effort: "S",
  },
  mail_x_unsubscribe_header: {
    problem: "Newsletters or campaigns are sent with no way to unsubscribe in the code",
    why: "People who can't leave a list press \"report spam\" instead, which hurts delivery of all your email. Marketing email must offer a way out under UK, EU and US law, and Gmail and Yahoo require one-click unsubscribe from bulk senders.",
    fix: "Put an unsubscribe link in every marketing message, and send the headers `List-Unsubscribe: <https://example.com/unsubscribe?id=...>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. Record the choice straight away and check it before each campaign. Receipts and password resets don't need this.",
    effort: "M",
  },
  mail_x_bounce_handling: {
    problem: "The product does not record email that bounces or is marked as spam",
    why: "Sending again and again to dead addresses harms your sending reputation, and nobody finds out that a customer's email never arrived.",
    fix: "Most providers stop sending to addresses that bounce by themselves, so check that setting first. Then receive the provider's bounce and complaint webhooks, mark the address on the user's record, and show the person a message asking for a working address.",
    effort: "M",
  },
  mail_x_template_escaping: {
    problem: "Names and other user text may be put into email HTML unescaped",
    why: "Someone who signs up with HTML as their name can change what an email from you says, for example by adding a link to a false login page in an invitation sent to someone else.",
    fix: "Render email through a template engine that escapes values by default, instead of joining strings into HTML. Where you do build HTML by hand, escape every value a person typed, including names, subjects and messages. Test it with a name like `<a href=\"https://example.com\">Click</a>`.",
    effort: "S",
  },
  email_depth_retry_backoff: {
    problem: "Email that fails to send is not retried with a growing wait",
    why: "Email services have short outages and rate limits. Without a retry the password reset is lost, and retrying at once, over and over, makes a rate limit worse.",
    fix: "Send from a background job and retry timeouts, `429` and `5xx` replies a few times, doubling the wait each time and adding a little randomness. Don't retry a permanent error such as an invalid address. Keep the jobs that ran out of retries where somebody can see them.",
    effort: "M",
  },
  email_depth_send_idempotency: {
    problem: "The same email can be sent twice when a job runs again",
    why: "A job can send the message, fail just after, and be run again. The customer gets two receipts, or two different sign-in codes, and only one of the codes works.",
    fix: "Give each message a fixed key made from what caused it, such as `receipt:<order id>`. Save the key under a unique constraint before sending and skip the send if it is there, or pass it as the idempotency key if your provider supports one.",
    effort: "M",
  },
  email_depth_suppression_before_send: {
    problem: "Nothing checks for bounced or blocked addresses before sending",
    why: "Email keeps going to people who can't get it or have marked it as spam, which lowers the chance of your other email arriving.",
    fix: "If your provider keeps a suppression list, make sure it is on, and that may be enough. Otherwise store hard bounces and complaints against the address and check for them in the one function that sends mail. Let support clear an entry when someone fixes their mailbox.",
    effort: "M",
  },
  email_depth_one_click_unsubscribe: {
    problem: "Newsletters lack the one-click unsubscribe inboxes look for",
    why: "Gmail and Yahoo expect bulk senders to support it, and use it to show an unsubscribe button beside your name. Without it more people report the message as spam.",
    fix: "Send both headers on marketing mail: `List-Unsubscribe: <https://example.com/unsubscribe?id=...>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. The address must accept a `POST` with no sign-in and no second page, and take effect within two days. Many newsletter tools add these for you, so check a real message's headers first.",
    effort: "S",
  },
  email_depth_stream_separation: {
    problem: "Newsletters and account email are sent through the same channel",
    why: "If people mark a campaign as spam, password resets and receipts sent from the same address and stream can start going to spam with it.",
    fix: "Send marketing mail through its own stream or its own tool, from its own subdomain, for example `news.example.com` for campaigns and `mail.example.com` for account email. Postmark calls these message streams, and SendGrid and Amazon SES offer separate IP pools or configuration sets.",
    effort: "M",
  },
  email_depth_template_versioning: {
    problem: "You can't tell which version of an email a customer was sent",
    why: "Nice to have: when a customer quotes an email you no longer send, support can look up what it said. If your templates live in the repository, its history already answers most of this.",
    fix: "Store the template's name and version, or the commit it was deployed from, with each message you log. If the templates live in your email provider, record the template version it returns.",
    effort: "S",
  },
  email_depth_address_validation: {
    problem: "An address from a form is used to send email without being checked",
    why: "A typing mistake becomes a bounce, and a crafted value can add extra recipients or headers in some mail libraries, turning your form into a way to send spam.",
    fix: "Trim the address and check its format on the server, before it is saved or used, with your framework's own email rule. Accept one address only and refuse line breaks. Don't write a strict pattern by hand: it will turn away real addresses, such as those with a `+` in them. Sending a confirmation link is the only real proof.",
    effort: "S",
  },
  email_depth_webhook_signature: {
    problem: "Delivery updates are accepted without checking who sent them",
    why: "Anyone who finds the address can post false bounces, and your product would stop emailing real customers.",
    fix: "Check the provider's signature over the raw request body before you read it, using the signing secret from its dashboard, and answer `401` when it doesn't match. If your provider doesn't sign its webhooks, put a long random secret in the URL or use basic authentication, and keep it out of your logs.",
    effort: "S",
  },
  email_preview_configured: {
    problem: "Emails don't set the line of text shown beside the subject",
    why: "Nice to have: inboxes show a short preview after the subject. When none is set they use the first words in the message, which is often \"View in browser\" or an image description.",
    fix: "Add one line at the top of the shared layout, filled in by each template. Many template tools have a setting for it, such as MJML's `<mj-preview>`; in plain HTML, use a hidden `<div>` as the first thing in the body. Aim for 40 to 90 characters that add to the subject.",
    effort: "S",
  },
  casl_double_optin: {
    problem: "Sign-ups to the mailing list may not be confirmed by email",
    why: "Anyone can type in someone else's address, or a wrong one. A confirmation email keeps the list clean and is good proof that the person agreed, which German courts expect and Canadian law asks you to be able to show.",
    fix: "Turn on double opt-in in your newsletter tool; most have it as a setting. If you run the list yourself, save the sign-up as pending, email a link that expires, and only add the person once they follow it. Keep the date and the wording they agreed to.",
    effort: "S",
  },
  mailing_list_segmentation: {
    problem: "Every contact on the mailing list looks the same to the email tool",
    why: "Nice to have: with a few facts on each contact, such as their plan or language, you can send a message only to the people it is for. Fewer irrelevant emails means fewer people leaving.",
    fix: "Send one or two useful facts when you add or update a contact, as tags or properties. Send only what you'll use, and check your privacy notice covers it.",
    effort: "S",
  },
  email_warm_up_signals: {
    problem: "Pulse can't tell whether a proper email service does the sending",
    why: "The code sends over plain SMTP, so the server behind it isn't named. If it is your own mail server, a new address with no history will have email held back or sent to spam.",
    fix: "If the SMTP settings point at a service such as Postmark, Amazon SES or SendGrid, note that beside the setting and you're done. If they point at your own server, move to one. If you use a new dedicated IP address, raise the volume slowly over a few weeks.",
    effort: "S",
  },
  plain_text_email: {
    problem: "Some emails are sent as HTML with no plain-text version",
    why: "Some inboxes and assistive tools show the text version, and spam filters can mark down a message without one.",
    fix: "Add a text body to each message. Pass it beside the HTML in the send call, use your mail library's text template, or let your provider create it if it offers to. Read it once: it needs the same links and the same meaning.",
    effort: "S",
  },
  can_spam_address: {
    problem: "Marketing emails don't show a postal address",
    why: "US law (CAN-SPAM) requires a real postal address in every commercial email, and other countries require the sender to be clearly identified.",
    fix: "Put your company name and postal address in the footer of the shared marketing layout. A registered office or a PO box is accepted. Receipts and password resets don't need it.",
    effort: "S",
  },
};
