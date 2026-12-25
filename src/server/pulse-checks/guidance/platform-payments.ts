import type { GuidanceTable } from "./types";

/** Payments: the code that takes money, and what a buyer can see on the page. */
export const PLATFORM_PAYMENTS_GUIDANCE: GuidanceTable = {
  // ── Code that takes money ──────────────────────────────────────────────────
  pay_x_webhook_signature: {
    problem: "Payment notifications are acted on without checking who sent them",
    why: "The webhook address is public. Anyone who finds it can post a false \"payment succeeded\" message and get an order or a paid plan for nothing.",
    fix: "Check the signature before doing anything else, with the function your payment provider's library has for it and the webhook's own signing secret (not your API key). Pass it the raw request body, exactly as received, because parsing the JSON first breaks the check. Answer `400` when it fails. Test it by posting an unsigned request to the route.",
    effort: "S",
  },
  payments_depth_event_deduplication: {
    problem: "The same payment notification can be handled twice",
    why: "Providers send a webhook again whenever they don't get a quick answer, sometimes for days. Without a record of what was handled, one payment can add credit twice, ship twice or send two receipts.",
    fix: "Make a table of handled events with a unique constraint on the provider's event id. Insert the id in the same transaction as the change it causes; if the insert says it already exists, answer `200` and stop. Checking first and inserting later leaves a gap when two copies arrive together.",
    effort: "M",
  },
  pay_x_amount_server_side: {
    problem: "The amount charged appears to come from the customer's browser",
    why: "Anyone can change what their browser sends, so a customer could pay 1p for anything. The payment still succeeds, so nothing looks wrong at the payment provider.",
    fix: "Send only what was chosen (a product id and a quantity) and look the price up on the server. Work out discounts, delivery and tax there too. If people really do choose the amount, as with a donation, check it against a minimum and a maximum.",
    effort: "M",
  },
  payments_depth_price_allowlist: {
    problem: "Checkout may accept any price the browser asks for",
    why: "Someone can swap in the id of an old, test or cheaper price from your account and subscribe to the full product for less.",
    fix: "Send a plan name from the browser, such as `pro`, and map it to the price id on the server from a fixed list. Refuse any plan that isn't on the list or is no longer sold.",
    effort: "S",
  },
  pay_x_no_card_data: {
    problem: "Card details appear to pass through your own code",
    why: "If your server or your own form fields handle card numbers, you take on the full set of card security rules (PCI DSS), and a leak would expose customers' cards. A security code must never be stored at all.",
    fix: "Use your provider's hosted checkout page or its hosted card fields, so the number goes straight to them and you get back a token. Remove the card fields from your own forms, database and logs. If real card numbers were ever stored, tell your payment provider before you delete anything.",
    effort: "L",
  },
  pay_x_currency_explicit: {
    problem: "Payment amounts are set without saying which currency",
    why: "The code relies on a default. The first customer who should pay in another currency is charged the right number in the wrong money.",
    fix: "Pass a currency with every amount and store the two together, using the three-letter code, such as `gbp`. Take it from the price, not from the visitor's language.",
    effort: "S",
  },
  pay_x_minor_units: {
    problem: "Prices are written as decimal numbers that can't be stored exactly",
    why: "Ordinary decimal numbers in code are approximate, so adding many of them drifts by a penny. Totals then don't match the bank, and it is hard to find out why.",
    fix: "Keep money as a whole number of the smallest unit, such as `1999` for £19.99, or in your language's exact decimal type. Turn it into pounds only when you show it. Some currencies have no smaller unit (yen) or three decimal places (Kuwaiti dinar), so get the number of places from the currency.",
    effort: "M",
  },
  pay_x_subscription_lifecycle: {
    problem: "Nothing handles a subscription ending or a renewal payment failing",
    why: "Customers keep paid access after they cancel or their card stops working, and nobody is told. The income disappears quietly.",
    fix: "Handle your provider's events for a changed subscription, a cancelled one, a paid invoice and a failed payment. Store the status and the end of the paid period on the customer's record, and check that record when deciding what they can use. Test each one with the provider's test events.",
    effort: "M",
  },
  payments_depth_dunning_state: {
    problem: "There is no clear plan for what happens when a renewal payment fails",
    why: "Many failed renewals are only an expired card. With no reminder and no set date for losing access, good customers are cut off without warning, or keep using the product for free.",
    fix: "Turn on your provider's automatic retries and its failed payment emails, which cover most of this. Then decide how many days of access you allow, show a message in the product with a link to update the card, and change access when the grace period ends.",
    effort: "M",
  },
  payments_depth_entitlement_transaction: {
    problem: "Recording a payment and giving access are two separate steps",
    why: "If the first works and the second fails, a customer has paid and has nothing, or has access with no payment on record. Each case has to be found and put right by hand.",
    fix: "Save the payment event, the subscription status and the access change in one database transaction, so all of them happen or none do. Keep emails and calls to other services out of it, and run those afterwards from a job.",
    effort: "M",
  },
  payments_depth_refund_authorization: {
    problem: "Refunds don't appear to need a special permission",
    why: "Anyone who can sign in to that part of the product may be able to send money out, by mistake or on purpose.",
    fix: "Check a permission made for refunds, on the server, in the route that creates one. Make sure the payment belongs to the same account, and that the refund is no more than what is left of it. For large amounts, ask a second person to approve.",
    effort: "S",
  },
  payments_depth_refund_audit: {
    problem: "Refunds leave no record of who made them and why",
    why: "When the figures don't add up, or a customer disputes one, nobody can say who sent the money back or for what reason.",
    fix: "Write a record with every refund: who, when, how much and in which currency, the provider's refund id, and a reason the person has to give. Only ever add to this record, never edit or delete from it.",
    effort: "S",
  },
  payments_depth_tax_calculation: {
    problem: "Nothing was found that works out sales tax or VAT on a payment",
    why: "The rate depends on what you sell and where the customer is. Tax you should have charged and didn't comes out of your own money later.",
    fix: "Ask your accountant where you must register, then switch on your provider's tax feature, such as Stripe Tax, or use a tax service. A seller of record such as Paddle or Lemon Squeezy handles the tax for you, for a higher fee. If you only sell in one country at one rate, set that rate on the payment and keep it on the invoice.",
    effort: "M",
  },
  payments_depth_proration_preview: {
    problem: "Customers change plan without seeing what they'll be charged today",
    why: "Switching plan part way through a month creates an odd-looking charge or credit. When it is a surprise, people contact support or dispute the payment.",
    fix: "Before the change, ask your provider for a preview of the next invoice and show the amount due now and the new regular price, with a button to confirm. Use the same calculation date for the preview and the real change, so the figures match.",
    effort: "M",
  },
  chargeback_prevention: {
    problem: "The product may not notice when a customer disputes a card payment",
    why: "A dispute has a deadline. If nobody answers in time you lose the money and a fee, and the customer may still have access.",
    fix: "Turn on dispute emails at your payment provider and send them to a mailbox somebody reads. At higher volumes, handle its dispute event (`charge.dispute.created` in Stripe) to alert the team and gather the evidence: the receipt, sign-ins and any messages. A name customers recognise on their bank statement prevents many disputes.",
    effort: "S",
  },
  fraud_detection_tool: {
    problem: "Card payments may not be checked for fraud",
    why: "People test stolen cards on small checkouts. You pay a fee for each disputed payment, and too many can cost you your payment account.",
    fix: "Open your payment provider's dashboard and check its fraud screening is switched on; most include some. Turn on 3D Secure for risky payments, limit how many cards one visitor can try, and put a rate limit on the route that starts a payment.",
    effort: "S",
  },

  // ── What a buyer can see ───────────────────────────────────────────────────
  stripe_webhook: {
    problem: "Pulse can't tell whether payment notifications reach the product",
    why: "A payment can finish after the customer closes the page. Without a webhook the product may never hear about it, and somebody pays and gets nothing.",
    fix: "Open the webhooks page in your payment provider's dashboard and check there is an endpoint for the live site, with recent deliveries marked as successful. If there is none, add one, verify its signature, and give access from that event, not from the \"thank you\" page.",
    effort: "S",
  },
  stripe_signals: {
    problem: "No sign of Stripe was found",
    why: "Nice to have: Stripe is one payment provider among many. If you take payments another way, or not at all, there is nothing to do.",
    fix: "Nothing to fix if you use another provider. If you do mean to use Stripe, its hosted checkout page is the quickest safe start, because card details never touch your site.",
    effort: "S",
  },
  pricing_page: {
    problem: "The page takes payments but doesn't link to any prices",
    why: "People want to know the cost before they start. When they can't find it, many leave, and in the UK and EU the full price must be clear before someone pays.",
    fix: "Add a `/pricing` page with each plan, what it costs, how often it is charged and whether tax is included. Link to it from the main menu and the footer.",
    effort: "M",
  },
  payment_price_currency: {
    problem: "The page shows prices without a clear currency",
    why: "A visitor from another country can't tell what they will really pay, and the surprise comes at checkout or on their bank statement.",
    fix: "Put the symbol or code with every price, such as `£19` or `19 GBP`. Use the code when the symbol is shared: `$` could be US, Canadian or Australian dollars. Say whether tax is included.",
    effort: "S",
  },
  payment_refund_policy: {
    problem: "The page doesn't show how to cancel or get a refund",
    why: "Buyers look for this before paying, and an unhappy customer who can't find it asks their bank for the money back instead. UK and EU shoppers often have a legal right to cancel, and must be told about it.",
    fix: "Write a short refund and cancellation page: how long people have, how to ask, and how soon they are paid back. Link to it from the footer, the pricing page and the checkout.",
    effort: "S",
  },
  payment_recurring_terms: {
    problem: "The page doesn't say that the subscription renews by itself",
    why: "People who are charged again without expecting it dispute the payment. Several countries and US states require this to be clear before someone pays.",
    fix: "Beside the price and the pay button, say how often it is charged, that it renews until cancelled, how to cancel, and what happens when a free trial ends. For example: \"£12 a month. Renews every month. Cancel any time in Settings.\"",
    effort: "S",
  },
  payment_billing_support: {
    problem: "The page doesn't show who to ask about a payment",
    why: "A customer with a wrong charge and nobody to ask goes to their bank, which costs you the money and a fee.",
    fix: "Add a billing contact, such as `billing@example.com` or a support link, to the pricing page and the footer, and put it on receipts too. Say how soon you reply.",
    effort: "S",
  },
  payment_checkout_provider: {
    problem: "The page doesn't show which company handles the card payment",
    why: "Nice to have: seeing a payment name they know reassures some buyers. This says nothing about how safe the checkout is, which Pulse did not open.",
    fix: "A short line by the pay button is enough, such as \"Payments handled by Stripe\". If you use a hosted checkout page, buyers will see the name there anyway.",
    effort: "S",
  },
  invoicing_capability: {
    problem: "The page doesn't say that customers get an invoice",
    why: "Business customers need a proper invoice to claim the cost and any VAT back. Without one they email support every month.",
    fix: "Turn on invoices in your payment provider and let customers download them from its billing portal or your settings page. Collect the company name, address and VAT number at checkout. Say so on the pricing page.",
    effort: "M",
  },
  tax_automation: {
    problem: "The page gives no sign of how sales tax or VAT is worked out",
    why: "If you sell to people in several countries, the right rate depends on where each one is. Getting it wrong means paying the difference yourself.",
    fix: "Check whether your provider's tax feature is on. If you sell abroad, use it, a tax service, or a seller of record that handles tax for you. Show on the pricing page whether prices include tax.",
    effort: "M",
  },
  three_ds_sca_compliant: {
    problem: "Pulse can't tell whether checkout supports the bank's extra approval step",
    why: "UK and European banks often ask the customer to approve a card payment in their banking app. A checkout that can't show that step has the payment refused.",
    fix: "A hosted checkout, or your provider's current card fields, does this for you. If your integration is old, move to the provider's current payment API. Test it with the test card your provider gives for 3D Secure, including for a renewal.",
    effort: "S",
  },
  subscription_proration: {
    problem: "The page doesn't say what happens to the price when you change plan",
    why: "Customers part way through a month want to know whether they pay twice or lose what they've paid for, and they ask support if it isn't written down.",
    fix: "Decide the rule (charge the difference now, or change at the next renewal), set it in your payment provider, and add one line to the pricing page or its questions.",
    effort: "S",
  },
  pci_saq_evidence: {
    problem: "The page says nothing about card security",
    why: "Nice to have: large customers may ask how you handle card data. Nobody is less safe because the page doesn't mention it.",
    fix: "If card details go straight to your provider, say so on your security page. Every business that takes cards has a yearly PCI self-assessment to complete, usually the shortest one (SAQ A) with a hosted checkout; your provider's dashboard shows whether yours is done.",
    effort: "S",
  },
  payment_trust_badges: {
    problem: "The page shows no payment security message",
    why: "Nice to have: a short note near the pay button can reassure someone who doesn't know you. Badges on other pages do little.",
    fix: "At checkout, add one plain line, such as \"Secure payment by Stripe\", with the card logos you accept. Don't show a badge from a scheme you haven't joined.",
    effort: "S",
  },
  bnpl_options: {
    problem: "The shop doesn't offer paying in instalments",
    why: "Nice to have: some shoppers prefer to spread a larger purchase, and it can help sales of costly items. For small orders the fees may not be worth it.",
    fix: "If your average order is large enough, turn on Klarna, Clearpay or similar in your payment provider's settings and check the fees first. Describe it plainly as credit: in the UK the lenders have been regulated since July 2026, and the adverts have rules too.",
    effort: "S",
  },
  crypto_payments: {
    problem: "There is no option to pay with cryptocurrency",
    why: "Nice to have, and only for a few businesses: most products have no reason to offer it.",
    fix: "Leave it unless customers ask. If they do, use a payment provider that converts to your own currency at once, and speak to your accountant first about tax and refunds.",
    effort: "M",
  },
  sepa_bank_transfer: {
    problem: "The page doesn't offer payment by bank transfer or direct debit",
    why: "Nice to have: some European customers and many businesses prefer to pay from a bank account, and bank payments don't expire the way cards do.",
    fix: "If you sell to them, turn on SEPA Direct Debit (or Bacs in the UK) in your payment provider's settings. These take days to confirm and can fail later, so give access on the event that says the money arrived.",
    effort: "M",
  },
  paypal_integration: {
    problem: "The page doesn't offer PayPal",
    why: "Nice to have: some shoppers trust PayPal more than typing a card number into a site they don't know. Many products do well without it.",
    fix: "If you sell to consumers, try it and see whether more people finish paying. Several payment providers let you turn it on as a method, so you don't need a second integration.",
    effort: "M",
  },
  regional_payment_methods: {
    problem: "The page doesn't show local ways to pay",
    why: "Nice to have: in some countries most people don't pay online by card. In the Netherlands, for example, iDEAL is the usual way.",
    fix: "Look at where your customers are, then turn on the methods they use in your payment provider's settings. A hosted checkout shows each buyer the ones that suit their country.",
    effort: "S",
  },
};
