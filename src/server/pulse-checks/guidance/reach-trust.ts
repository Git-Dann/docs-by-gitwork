import type { GuidanceTable } from "./types";

/** Reach: signs of trust and brand on the public site. */
export const REACH_TRUST_GUIDANCE: GuidanceTable = {
  social_media_links: {
    problem: "No social profiles are linked from the page",
    why: "Nice to have: some visitors look you up elsewhere to check you are active. Dead accounts do more harm than none.",
    fix: "Link the one or two profiles you actually post on from the footer, with a name for each icon, such as `<a href=\"https://www.linkedin.com/company/example\" aria-label=\"Example on LinkedIn\">`. Leave out accounts that have been quiet for months.",
    effort: "S",
  },
  third_party_reviews: {
    problem: "No independent reviews are linked or shown",
    why: "Nice to have: people trust a review on a site you do not control more than a quote on your own page.",
    fix: "Claim your profile on the site your buyers use (G2 or Capterra for software, Trustpilot or Google for consumers), ask recent customers for honest reviews, and link to it. Do not offer rewards for positive ones or edit what they say; fake or bought reviews are illegal in the UK and US.",
    effort: "M",
  },
  press_coverage: {
    problem: "No press coverage is shown",
    why: "Nice to have: a known publication's name reassures people who have not heard of you. Most young companies have none yet.",
    fix: "If you have been covered, add a row of publication names, each linked to the actual article. Check each publication's rules before using its logo. Do not use \"As seen in\" for paid placements or press release sites.",
    effort: "S",
  },
  team_presence: {
    problem: "The page does not introduce the people behind the business",
    why: "Nice to have: a name and face make a small company easier to trust, especially when asking for money or personal data.",
    fix: "Add founders or key staff to the About page with a photo, role, one line on relevant experience and a LinkedIn link. Use real photographs and get each person's agreement. Link to that page from the homepage.",
    effort: "S",
  },
  product_hunt_badge: {
    problem: "No Product Hunt launch is shown",
    why: "Nice to have, and only for products aimed at makers and early adopters. It means little to most business buyers.",
    fix: "If you have launched there and did well, copy the badge embed code from your Product Hunt page into the homepage or footer, with alt text. If your customers are not on Product Hunt, ignore this.",
    effort: "S",
  },
  media_kit: {
    problem: "No media kit or brand assets page was found",
    why: "Partners and writers will take a blurry logo from a screenshot if they cannot find a proper one. It matters once other people start mentioning you.",
    fix: "Publish `/brand` or `/press-kit` with logos in SVG and PNG for light and dark backgrounds, brand colours, product screenshots, a short description and simple usage rules. Offer it all as one zip, and link it from the footer or press page.",
    effort: "S",
  },
  social_proof_numbers: {
    problem: "No customer or usage figures are shown",
    why: "Nice to have: a real number helps a newcomer believe others use this. An invented or vague one does the opposite.",
    fix: "If you have a figure you can prove, put it near the headline with a date and a precise meaning, such as \"1,240 clinics used Example in May 2026\". Generate it from your database or review it quarterly. If the number is small, use a customer quote instead.",
    effort: "S",
  },
  customer_logo_wall: {
    problem: "No customer logos are shown",
    why: "Nice to have: buyers look for companies like theirs. It helps mainly when you sell to other businesses.",
    fix: "Ask customers for written permission, then show five to eight logos near the top with the company name as alt text. Prefer names your target buyers will recognise. Do not show companies where one person merely signed up for a trial.",
    effort: "S",
  },
  case_studies_present: {
    problem: "No customer case studies are linked",
    why: "Business buyers want to see that someone like them got a result. Without an example, your claims have to be taken on trust.",
    fix: "Interview one happy customer and write a page at `/customers/their-name` covering the problem, what they did, and the result with real figures and a named quote. Get their written approval. Link it from the homepage and the pricing page, then add one a quarter.",
    effort: "M",
  },
  awards_recognition: {
    problem: "No awards or recognition are shown",
    why: "Nice to have: a respected award can help. Pay-to-enter badges impress nobody who checks.",
    fix: "If you have won something your customers would recognise, show the badge with the year and link to the awarding body's page. Remove it once it is several years old. If you have none, there is nothing to fix.",
    effort: "S",
  },
  security_whitepaper: {
    problem: "No downloadable security document was seen",
    why: "Larger customers' security teams want a document they can file and share. A good security page is enough until they start asking.",
    fix: "Turn your security page into a dated PDF covering architecture, hosting region, encryption, access control, backups, monitoring, testing, incident response and sub-processors. Have the person responsible for the systems check every statement. Offer it from the security page, under a confidentiality agreement if it holds sensitive detail.",
    effort: "M",
  },
  github_org_public: {
    problem: "No link to a GitHub profile was found",
    why: "Developers like to see the code, issues and activity before relying on a tool. It matters little if your customers are not developers.",
    fix: "If you publish code or an SDK, link the organisation from the header or footer, `https://github.com/your-org`. Give the profile a description, website and pinned repositories, and make sure each has a README and a licence. Before making any repository public, scan its history for secrets.",
    effort: "S",
  },
  cto_technical_bio: {
    problem: "No technical lead is introduced on the page",
    why: "Technical buyers want to know someone competent runs the system. This usually belongs on the About page, so it may already be there.",
    fix: "Add the person responsible for engineering to the About or team page with name, photo, relevant background and links to talks or writing. If you use an outside agency, say who is accountable for the product instead.",
    effort: "S",
  },
  investor_backing_listed: {
    problem: "No investors or accelerators are mentioned",
    why: "Nice to have: it can reassure larger customers that you will still be around. Being self-funded is just as respectable and worth saying.",
    fix: "If investors agree to be named, add a line such as \"Backed by Example Ventures\" to the About page, linked to their portfolio entry for you. If you fund yourselves, say so: \"Independent and profitable since 2021\", if that is true.",
    effort: "S",
  },
  conference_speaking: {
    problem: "No talks or events are mentioned",
    why: "Nice to have: talks show expertise in fields where that matters. Most businesses do without.",
    fix: "If someone on the team speaks publicly, list the talk, event, date and a link to the recording on the About page or blog. Three good recordings are better than a long list of names. If nobody does, skip this.",
    effort: "S",
  },
  uptime_history_public: {
    problem: "No public uptime record is linked",
    why: "Businesses that rely on you want evidence that the service stays up, not just a promise.",
    fix: "Use an uptime monitor that publishes history (Better Stack, Instatus, Statuspage) and show at least 90 days per component. Link it from the footer and security page. Leave the bad days in: a clean record nobody believes is worth less than an honest one.",
    effort: "M",
  },
  named_customer_quotes: {
    problem: "No quotes from named customers were found",
    why: "\"Great product! - Sarah T.\" convinces nobody. A full name, job and company can be checked, so people believe it.",
    fix: "Ask three customers for a sentence about a specific result, and permission to use their full name, role, company and photo. Mark it up as `<figure><blockquote>...</blockquote><figcaption>` in the page's HTML rather than as an image. Keep their written approval, and never write quotes yourself.",
    effort: "S",
  },
  builder_badge_visible: {
    problem: "The site carries a website builder's badge or project link",
    why: "Visitors see another company's branding on your product, which suggests a prototype rather than a business to pay.",
    fix: "Turn it off in the builder's project settings: for example, Lovable has a \"Hide badge\" option on paid plans. If you host the code yourself, delete the badge script and any link to the builder's project from the layout. Publish again and check the live site in a private window.",
    effort: "S",
  },
  builder_default_deploy_domain: {
    problem: "The site is on the hosting service's default address",
    why: "An address like `yourapp.vercel.app` looks unfinished, cannot send email from your own name, and ties you to that host if people bookmark it.",
    fix: "Buy a domain and add it in the host's domain settings, then create the DNS records it shows you. Set it as the primary domain so the old address redirects with a 308. Update canonical tags, sign-in callback URLs, webhooks and email links, and test signing in on the new address.",
    effort: "S",
  },
  github_stars: {
    problem: "The GitHub repository has few stars",
    why: "Nice to have: some developers use stars as a rough sign of popularity. They say nothing about quality, and for a private or business product they do not matter.",
    fix: "Do not chase or buy stars. If the project is meant for other developers, improve what earns them: a README showing what it does in the first screen, a quick start that works, topics on the repository, tagged releases and prompt replies to issues.",
    effort: "M",
  },
};
