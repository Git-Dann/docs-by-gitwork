/**
 * Starter journeys, and the ones Pulse suggests after looking at a site. Pure and fixed: the
 * suggestions come from the real links, boxes and buttons found on the page, by rule.
 *
 * Nothing suggested ever sends anything, with one exception: "Sign in" presses the sign-in
 * button, and says so on the step.
 */
import { step, type JourneyStep, type Viewport } from "./steps";

export interface JourneyDraft {
  key: string;
  name: string;
  /** What it proves, in one line. */
  about: string;
  steps: JourneyStep[];
  /** Saved secrets the person has to fill in before it can run. */
  needsSecrets: string[];
  /** Where on the site this came from. Only on suggestions. */
  found?: string;
  viewport?: Viewport;
}

/** Starter templates for when there is nothing to look at yet. The words are the person's to change. */
export function starterTemplates(): JourneyDraft[] {
  return [
    {
      key: "home", name: "Home page loads", about: "The front page opens and shows something.", needsSecrets: [],
      steps: [step("open", { value: "/" }), step("cookies"), step("expectVisible", { target: "h1", by: "css" })],
    },
    {
      key: "signin", name: "Sign in", about: "A test account can get in.", needsSecrets: ["Email", "Password"],
      steps: [
        step("open", { value: "/login" }), step("cookies"),
        step("secret", { target: "Email", secret: "Email" }),
        step("secret", { target: "Password", secret: "Password" }),
        step("click", { target: "Sign in", submits: true }),
        step("expectNoText", { value: "incorrect" }),
        step("expectText", { value: "Sign out" }),
      ],
    },
    {
      key: "search", name: "Search", about: "Searching gives results.", needsSecrets: [],
      steps: [
        step("open", { value: "/" }), step("cookies"),
        step("type", { target: "Search", value: "example" }), step("press", { value: "Enter" }),
        step("expectText", { value: "results" }),
      ],
    },
    {
      key: "basket", name: "Add to basket and reach checkout", about: "Someone can buy: up to the checkout, never paying.", needsSecrets: [],
      steps: [
        step("open", { value: "/products/example" }), step("cookies"),
        step("click", { target: "Add to basket" }), step("open", { value: "/basket" }),
        step("click", { target: "Checkout" }), step("expectAddress", { value: "checkout" }),
      ],
    },
    {
      key: "contact", name: "Contact form opens", about: "The form is there and can be filled in. Nothing is sent.", needsSecrets: [],
      steps: [
        step("open", { value: "/contact" }), step("cookies"),
        step("type", { target: "Name", value: "Pulse test" }), step("type", { target: "Email", value: "test@example.com" }),
        step("type", { target: "Message", value: "Checking this form can be filled in. Not sent." }),
        step("expectVisible", { target: "Send" }),
      ],
    },
    {
      key: "signup", name: "Sign-up page works", about: "The sign-up page opens and its boxes work. No account is made.", needsSecrets: [],
      steps: [
        step("open", { value: "/signup" }), step("cookies"),
        step("type", { target: "Email", value: "test@example.com" }), step("expectVisible", { target: "Sign up" }),
      ],
    },
  ];
}

// ── What the suggester saw ───────────────────────────────────────────────────

export interface SeenLink { text: string; path: string }
export interface SeenField { name: string; type: string; how: "label" | "placeholder" | "auto" | "css"; required: boolean }
export interface SeenForm { search: boolean; password: boolean; fields: SeenField[]; submit: string | null }
export interface SeenPage {
  path: string;
  title: string;
  heading: string | null;
  links: SeenLink[];
  forms: SeenForm[];
  /** Names of buttons outside forms and in them. */
  buttons: string[];
  cookieBanner: boolean;
}

/** A page the suggester should also open, picked from the home page's links. */
export type FollowKind = "signin" | "signup" | "contact" | "product" | "listing";

const RULES: { kind: Exclude<FollowKind, "product" | "listing">; text: RegExp; path: RegExp }[] = [
  { kind: "signin", text: /^(sign ?in|log ?in|my account|account|member login|client login)$/i, path: /\/(sign-?in|log-?in|account\/login|users\/sign_in|auth\/login)\/?$/i },
  { kind: "signup", text: /^(sign ?up( for free| free| now)?|register|create (an |your )?account|get started( for free| free)?|start (your )?free trial|join( now| free)?)$/i, path: /\/(sign-?up|register|join|account\/register|create-account|users\/sign_up)\/?$/i },
  { kind: "contact", text: /^(contact|contact us|get in touch|talk to us|enquire( now)?|contact sales)$/i, path: /\/(contact|contact-us|get-in-touch|enquir(y|ies|e))(\.html?|\.php)?\/?$/i },
];
const PRODUCT_PATH = /\/(products?|item|items|p|dp|shop\/[^/]+|catalogue\/(?!category|page)[^/]+)\/[^/?#]+(\.html?)?\/?$|\/catalogue\/(?!category|page)[^/]+\/(index\.html)?$/i;
const LISTING_PATH = /\/(collections?|shop|store|category|categories|products|catalogue\/category)(\/|$)/i;
const NOT_PRODUCT = /\/(category|categories|collections?)\/[^/]*$|\/products?\/(category|tag|features?|overview|pricing)/i;

/** Which linked pages are worth opening, at most one of each kind. */
export function pagesToFollow(home: Pick<SeenPage, "links" | "path">): { kind: FollowKind; path: string }[] {
  const out: { kind: FollowKind; path: string }[] = [];
  for (const rule of RULES) {
    const byText = home.links.find((l) => rule.text.test(l.text.trim()) && l.path !== home.path);
    const byPath = home.links.find((l) => rule.path.test(l.path.split(/[?#]/)[0]));
    // The path is the surer sign: "Account" and "Get started" are used for other things.
    const pick = byPath ?? byText;
    if (pick) out.push({ kind: rule.kind, path: pick.path });
  }
  const product = home.links.find((l) => PRODUCT_PATH.test(l.path) && !NOT_PRODUCT.test(l.path));
  if (product) out.push({ kind: "product", path: product.path });
  else {
    const listing = home.links.find((l) => LISTING_PATH.test(l.path));
    if (listing) out.push({ kind: "listing", path: listing.path });
  }
  return out;
}

export function productFrom(listing: Pick<SeenPage, "links">): string | null {
  return listing.links.find((l) => PRODUCT_PATH.test(l.path) && !NOT_PRODUCT.test(l.path))?.path ?? null;
}

const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, ""));
const ADD = /^add (it |this )?(to |into )(your |my |the |shopping )*(bag|basket|cart|trolley)\b/i;
const SEARCHABLE = /^[A-Za-z][A-Za-z-]{3,}$/;
const DULL = new Set("about contact home page menu search login sign account privacy terms cookies help support more view shop products product services blog news careers read learn with your from this that what when where which their skip main content".split(" "));

/** A word the site itself uses, so a search for it should find something. */
export function searchWord(page: Pick<SeenPage, "heading" | "links" | "title">): string {
  const texts = [...page.links.filter((l) => PRODUCT_PATH.test(l.path)).map((l) => l.text), page.heading ?? "", ...page.links.map((l) => l.text), page.title];
  for (const t of texts) {
    const w = t.split(/[^A-Za-z-]+/).find((x) => SEARCHABLE.test(x) && !DULL.has(x.toLowerCase()));
    if (w) return w.toLowerCase();
  }
  return "test";
}

const TITLE_SPLIT = /\s+[|\-–—:·•]\s+/;
function fieldTarget(f: SeenField): Pick<JourneyStep, "target" | "by"> {
  return f.how === "auto" ? { target: f.name } : { target: f.name, by: f.how };
}
function start(page: SeenPage, path: string): JourneyStep[] {
  return page.cookieBanner ? [step("open", { value: path }), step("cookies")] : [step("open", { value: path })];
}

const SAMPLE: { match: RegExp; value: string }[] = [
  { match: /e-?mail/i, value: "test@example.com" },
  { match: /phone|mobile|tel/i, value: "07700 900000" }, // Ofcom's numbers for drama use
  { match: /first ?name/i, value: "Pulse" },
  { match: /(last|sur) ?name/i, value: "Test" },
  { match: /name/i, value: "Pulse Test" },
  { match: /message|comment|enquiry|how can we|tell us|details|question/i, value: "Checking this form can be filled in. Not sent." },
];
const CARDLIKE = /card|cvv|cvc|expir|sort code|account number|password|pass ?code/i;

/** Fill what a stranger would, with values that belong to nobody. Never a password or a card. */
function fillForm(form: SeenForm): JourneyStep[] {
  const out: JourneyStep[] = [];
  for (const f of form.fields) {
    if (!/^(text|email|tel|textarea|url)$/.test(f.type) || CARDLIKE.test(f.name)) continue;
    const s = SAMPLE.find((x) => x.match.test(f.type === "email" ? "email" : f.type === "textarea" ? "message" : f.name));
    if (s) out.push(step("type", { ...fieldTarget(f), value: s.value }));
    if (out.length >= 5) break;
  }
  return out;
}

export interface SuggestInput {
  home: SeenPage;
  pages: Partial<Record<FollowKind, SeenPage>>;
  /** One search Pulse tried, and what showed that it worked. Null when nothing did. */
  search?: { word: string; proof: "address" | "text"; value: string } | null;
}

/** Ready-to-run journeys from what was seen. Same pages in, same journeys out. */
export function suggestJourneys({ home, pages, search }: SuggestInput): JourneyDraft[] {
  const out: JourneyDraft[] = [];

  const titlePart = home.title.split(TITLE_SPLIT).map((s) => s.trim()).filter(Boolean).sort((a, b) => a.length - b.length)[0];
  const homeSteps = start(home, home.path || "/");
  if (titlePart) homeSteps.push(step("expectTitle", { value: clip(titlePart, 50) }));
  if (home.heading) homeSteps.push(step("expectText", { value: clip(home.heading, 60) }));
  if (homeSteps.length > (home.cookieBanner ? 2 : 1)) {
    out.push({
      key: "home", name: "Home page loads", about: "The front page opens and shows its own title and heading.", needsSecrets: [], steps: homeSteps,
      found: home.heading ? `The heading "${clip(home.heading, 60)}"` : `The title "${clip(home.title, 60)}"`,
    });
  }

  const searchForm = home.forms.find((f) => f.search && f.fields.length > 0);
  if (searchForm && search) {
    out.push({
      key: "search", name: "Search", about: `Searching for "${search.word}", a word from this site, opens its results.`, needsSecrets: [],
      found: `A search box called "${searchForm.fields[0].name}"`,
      steps: [
        ...start(home, home.path || "/"), step("type", { ...fieldTarget(searchForm.fields[0]), value: search.word }), step("press", { value: "Enter" }),
        step(search.proof === "address" ? "expectAddress" : "expectText", { value: search.value }), step("expectText", { value: search.word }),
      ],
    });
  }

  // Plenty of apps open straight on their sign-in form.
  const signin = pages.signin ?? (home.forms.some((f) => f.password) ? home : undefined);
  if (signin) {
    const form = signin.forms.find((f) => f.password) ?? signin.forms.find((f) => !f.search && f.fields.some((x) => x.type === "email"));
    if (form) {
      const user = form.fields.find((f) => f.type !== "password");
      const pass = form.fields.find((f) => f.type === "password");
      const seen: JourneyStep[] = [...start(signin, signin.path)];
      if (user) seen.push(step("expectVisible", fieldTarget(user)));
      if (pass) seen.push(step("expectVisible", fieldTarget(pass)));
      if (form.submit) seen.push(step("expectVisible", { target: form.submit }));
      out.push({ key: "signin-page", name: "Sign-in page opens", about: "The sign-in page loads with its boxes and its button.", needsSecrets: [], steps: seen, found: `The page ${signin.path}` });
      if (user && pass && form.submit) {
        out.push({
          key: "signin", name: "Sign in", about: "A test account can get in. Needs an account you have made for testing.", needsSecrets: ["Email", "Password"],
          found: `Boxes "${user.name}" and "${pass.name}", button "${form.submit}"`,
          steps: [
            ...start(signin, signin.path),
            step("secret", { ...fieldTarget(user), secret: "Email" }),
            step("secret", { ...fieldTarget(pass), secret: "Password" }),
            step("click", { target: form.submit, submits: true }),
            // Signed in means the password box has gone; what the page says instead is the person's to add.
            step("expectNoText", { value: form.submit }),
          ],
        });
      }
    }
  }

  const product = pages.product;
  const add = product?.buttons.find((b) => ADD.test(b.trim()));
  if (product && add) {
    const cart = [...product.links, ...home.links].find((l) => /^\/([a-z]{2}(-[a-z]{2})?\/)?(cart|basket|bag|trolley|checkout\/cart)(\.html?|\.php)?\/?$/i.test(l.path.split(/[?#]/)[0]));
    const steps = [...start(product, product.path), step("click", { target: add })];
    if (cart) {
      steps.push(step("open", { value: cart.path.split(/[?#]/)[0] }));
      if (product.heading) steps.push(step("expectText", { value: clip(product.heading, 40) }));
      steps.push(step("click", { target: "Checkout" }), step("expectAddress", { value: "checkout" }));
    } else {
      steps.push(step("waitFor", { target: "Checkout" }));
    }
    out.push({
      key: "basket", name: "Add to basket and reach checkout", about: "Someone can buy this, up to the checkout. It never pays.", needsSecrets: [], steps,
      found: `A product page with "${add}"`,
    });
  }

  const contact = pages.contact;
  const contactForm = contact?.forms.filter((f) => !f.search && !f.password).sort((a, b) => b.fields.length - a.fields.length)[0];
  if (contact && contactForm) {
    const fill = fillForm(contactForm);
    if (fill.length >= 2) {
      const steps = [...start(contact, contact.path), ...fill];
      if (contactForm.submit) steps.push(step("expectVisible", { target: contactForm.submit }));
      out.push({ key: "contact", name: "Contact form opens", about: "The form can be filled in and its button is there. Nothing is sent.", needsSecrets: [], steps, found: `A form with ${contactForm.fields.length} boxes on ${contact.path}` });
    }
  }

  const signup = pages.signup;
  const signupForm = signup?.forms.filter((f) => !f.search).sort((a, b) => Number(b.password) - Number(a.password) || b.fields.length - a.fields.length)[0];
  if (signup && signupForm && signupForm.fields.some((f) => f.type === "email" || f.type === "password")) {
    const fill = fillForm(signupForm);
    const steps = [...start(signup, signup.path), ...fill];
    if (signupForm.submit) steps.push(step("expectVisible", { target: signupForm.submit }));
    if (steps.length > 2) out.push({ key: "signup", name: "Sign-up page works", about: "The sign-up page opens and its boxes take typing. No account is made.", needsSecrets: [], steps, found: `The page ${signup.path}` });
  }

  return out;
}
