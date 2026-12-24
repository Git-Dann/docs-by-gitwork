/**
 * Which fields of a data model look like they hold something about a person, from their names
 * alone. A list for whoever answers "what do we hold, and where?", never a verdict: Pulse has not
 * seen the data, so the page says "looks like".
 */

/** The endings that say what a field is, most sensitive first. A field matches the first it ends with. */
const KINDS: [label: string, endings: string[]][] = [
  ["identity document", ["passport number", "passport no", "passport", "national insurance number", "ni number", "nino", "ssn", "social security number", "driving licence number", "driving licence", "tax id", "national id"]],
  ["bank details", ["iban", "sort code", "account number", "bank account", "routing number", "swift", "swift code"]],
  ["card details", ["card number", "cvv", "cvc", "last 4", "last4", "card last four"]],
  ["health", ["diagnosis", "medical history", "medical notes", "medical conditions", "allergies", "disability", "nhs number", "medication"]],
  ["ethnicity, religion or sexuality", ["ethnicity", "religion", "sexual orientation", "sexuality"]],
  ["date of birth", ["dob", "date of birth", "birth date", "birthdate", "birthday"]],
  ["email", ["email", "email address", "e mail"]],
  ["phone", ["phone", "phone number", "mobile", "mobile number", "telephone", "whatsapp number"]],
  ["IP address", ["ip", "ip address"]],
  ["not personal", ["wallet address", "contract address", "mac address", "web address", "site address"]],
  ["home or postal address", ["street", "street address", "address", "address line 1", "address line 2", "address1", "address2", "address line1", "address line2", "postcode", "post code", "postal code", "zip code", "zip"]],
  ["name", ["first name", "last name", "full name", "surname", "forename", "maiden name", "middle name", "family name", "given name"]],
  ["gender", ["gender", "sex", "pronouns"]],
  ["location", ["latitude", "longitude", "lat", "lng", "geolocation"]],
  ["photo", ["avatar", "avatar url", "profile photo", "profile picture", "photo url", "selfie"]],
];
/** Switches and settings about a field, not the field: `hasPhone`, `showEmail`. */
const ABOUT = /^(?:has|is|allow|show|hide|require|requires|enable|enabled|use|send|can|should|notify)$/;

const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").toLowerCase().trim();

/** What a model's fields look like they hold, most sensitive first, without repeats. */
export function personalKinds(fields: readonly string[]): string[] {
  const found = new Set<string>();
  for (const f of fields.slice(0, 400)) {
    const w = words(f.slice(0, 80));
    if (ABOUT.test(w.split(" ")[0])) continue;
    // The longest ending wins, so an email address is not also a postal one.
    let best: { label: string; length: number } | null = null;
    for (const [label, ends] of KINDS) for (const e of ends) if ((w === e || w.endsWith(` ${e}`)) && e.length > (best?.length ?? 0)) best = { label, length: e.length };
    if (best && best.label !== "not personal") found.add(best.label);
  }
  return KINDS.map(([l]) => l).filter((l) => found.has(l));
}
