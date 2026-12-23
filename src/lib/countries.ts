// Country reference data for the Portal client forms: name, ISO-3166 alpha-2 code, and
// international dial code. Used by CountrySelect (names) and PhoneInput (dial codes + flags).
// One canonical list keeps the two controls in sync.

export interface Country {
  name: string;
  code: string; // ISO-3166 alpha-2
  dial: string; // international dial code, e.g. "+44"
}

// [name, iso2, dial] — kept as tuples for compactness, mapped to objects below.
const RAW: ReadonlyArray<readonly [string, string, string]> = [
  ["Afghanistan", "AF", "+93"],
  ["Albania", "AL", "+355"],
  ["Algeria", "DZ", "+213"],
  ["Andorra", "AD", "+376"],
  ["Angola", "AO", "+244"],
  ["Antigua and Barbuda", "AG", "+1"],
  ["Argentina", "AR", "+54"],
  ["Armenia", "AM", "+374"],
  ["Australia", "AU", "+61"],
  ["Austria", "AT", "+43"],
  ["Azerbaijan", "AZ", "+994"],
  ["Bahamas", "BS", "+1"],
  ["Bahrain", "BH", "+973"],
  ["Bangladesh", "BD", "+880"],
  ["Barbados", "BB", "+1"],
  ["Belarus", "BY", "+375"],
  ["Belgium", "BE", "+32"],
  ["Belize", "BZ", "+501"],
  ["Benin", "BJ", "+229"],
  ["Bhutan", "BT", "+975"],
  ["Bolivia", "BO", "+591"],
  ["Bosnia and Herzegovina", "BA", "+387"],
  ["Botswana", "BW", "+267"],
  ["Brazil", "BR", "+55"],
  ["Brunei", "BN", "+673"],
  ["Bulgaria", "BG", "+359"],
  ["Burkina Faso", "BF", "+226"],
  ["Burundi", "BI", "+257"],
  ["Cambodia", "KH", "+855"],
  ["Cameroon", "CM", "+237"],
  ["Canada", "CA", "+1"],
  ["Cape Verde", "CV", "+238"],
  ["Central African Republic", "CF", "+236"],
  ["Chad", "TD", "+235"],
  ["Chile", "CL", "+56"],
  ["China", "CN", "+86"],
  ["Colombia", "CO", "+57"],
  ["Comoros", "KM", "+269"],
  ["Congo", "CG", "+242"],
  ["Congo (DRC)", "CD", "+243"],
  ["Costa Rica", "CR", "+506"],
  ["Côte d'Ivoire", "CI", "+225"],
  ["Croatia", "HR", "+385"],
  ["Cuba", "CU", "+53"],
  ["Cyprus", "CY", "+357"],
  ["Czechia", "CZ", "+420"],
  ["Denmark", "DK", "+45"],
  ["Djibouti", "DJ", "+253"],
  ["Dominica", "DM", "+1"],
  ["Dominican Republic", "DO", "+1"],
  ["Ecuador", "EC", "+593"],
  ["Egypt", "EG", "+20"],
  ["El Salvador", "SV", "+503"],
  ["Equatorial Guinea", "GQ", "+240"],
  ["Eritrea", "ER", "+291"],
  ["Estonia", "EE", "+372"],
  ["Eswatini", "SZ", "+268"],
  ["Ethiopia", "ET", "+251"],
  ["Fiji", "FJ", "+679"],
  ["Finland", "FI", "+358"],
  ["France", "FR", "+33"],
  ["Gabon", "GA", "+241"],
  ["Gambia", "GM", "+220"],
  ["Georgia", "GE", "+995"],
  ["Germany", "DE", "+49"],
  ["Ghana", "GH", "+233"],
  ["Greece", "GR", "+30"],
  ["Grenada", "GD", "+1"],
  ["Guatemala", "GT", "+502"],
  ["Guinea", "GN", "+224"],
  ["Guinea-Bissau", "GW", "+245"],
  ["Guyana", "GY", "+592"],
  ["Haiti", "HT", "+509"],
  ["Honduras", "HN", "+504"],
  ["Hong Kong", "HK", "+852"],
  ["Hungary", "HU", "+36"],
  ["Iceland", "IS", "+354"],
  ["India", "IN", "+91"],
  ["Indonesia", "ID", "+62"],
  ["Iran", "IR", "+98"],
  ["Iraq", "IQ", "+964"],
  ["Ireland", "IE", "+353"],
  ["Israel", "IL", "+972"],
  ["Italy", "IT", "+39"],
  ["Jamaica", "JM", "+1"],
  ["Japan", "JP", "+81"],
  ["Jordan", "JO", "+962"],
  ["Kazakhstan", "KZ", "+7"],
  ["Kenya", "KE", "+254"],
  ["Kiribati", "KI", "+686"],
  ["Kosovo", "XK", "+383"],
  ["Kuwait", "KW", "+965"],
  ["Kyrgyzstan", "KG", "+996"],
  ["Laos", "LA", "+856"],
  ["Latvia", "LV", "+371"],
  ["Lebanon", "LB", "+961"],
  ["Lesotho", "LS", "+266"],
  ["Liberia", "LR", "+231"],
  ["Libya", "LY", "+218"],
  ["Liechtenstein", "LI", "+423"],
  ["Lithuania", "LT", "+370"],
  ["Luxembourg", "LU", "+352"],
  ["Macau", "MO", "+853"],
  ["Madagascar", "MG", "+261"],
  ["Malawi", "MW", "+265"],
  ["Malaysia", "MY", "+60"],
  ["Maldives", "MV", "+960"],
  ["Mali", "ML", "+223"],
  ["Malta", "MT", "+356"],
  ["Marshall Islands", "MH", "+692"],
  ["Mauritania", "MR", "+222"],
  ["Mauritius", "MU", "+230"],
  ["Mexico", "MX", "+52"],
  ["Micronesia", "FM", "+691"],
  ["Moldova", "MD", "+373"],
  ["Monaco", "MC", "+377"],
  ["Mongolia", "MN", "+976"],
  ["Montenegro", "ME", "+382"],
  ["Morocco", "MA", "+212"],
  ["Mozambique", "MZ", "+258"],
  ["Myanmar", "MM", "+95"],
  ["Namibia", "NA", "+264"],
  ["Nauru", "NR", "+674"],
  ["Nepal", "NP", "+977"],
  ["Netherlands", "NL", "+31"],
  ["New Zealand", "NZ", "+64"],
  ["Nicaragua", "NI", "+505"],
  ["Niger", "NE", "+227"],
  ["Nigeria", "NG", "+234"],
  ["North Korea", "KP", "+850"],
  ["North Macedonia", "MK", "+389"],
  ["Norway", "NO", "+47"],
  ["Oman", "OM", "+968"],
  ["Pakistan", "PK", "+92"],
  ["Palau", "PW", "+680"],
  ["Palestine", "PS", "+970"],
  ["Panama", "PA", "+507"],
  ["Papua New Guinea", "PG", "+675"],
  ["Paraguay", "PY", "+595"],
  ["Peru", "PE", "+51"],
  ["Philippines", "PH", "+63"],
  ["Poland", "PL", "+48"],
  ["Portugal", "PT", "+351"],
  ["Qatar", "QA", "+974"],
  ["Romania", "RO", "+40"],
  ["Russia", "RU", "+7"],
  ["Rwanda", "RW", "+250"],
  ["Saint Kitts and Nevis", "KN", "+1"],
  ["Saint Lucia", "LC", "+1"],
  ["Saint Vincent and the Grenadines", "VC", "+1"],
  ["Samoa", "WS", "+685"],
  ["San Marino", "SM", "+378"],
  ["São Tomé and Príncipe", "ST", "+239"],
  ["Saudi Arabia", "SA", "+966"],
  ["Senegal", "SN", "+221"],
  ["Serbia", "RS", "+381"],
  ["Seychelles", "SC", "+248"],
  ["Sierra Leone", "SL", "+232"],
  ["Singapore", "SG", "+65"],
  ["Slovakia", "SK", "+421"],
  ["Slovenia", "SI", "+386"],
  ["Solomon Islands", "SB", "+677"],
  ["Somalia", "SO", "+252"],
  ["South Africa", "ZA", "+27"],
  ["South Korea", "KR", "+82"],
  ["South Sudan", "SS", "+211"],
  ["Spain", "ES", "+34"],
  ["Sri Lanka", "LK", "+94"],
  ["Sudan", "SD", "+249"],
  ["Suriname", "SR", "+597"],
  ["Sweden", "SE", "+46"],
  ["Switzerland", "CH", "+41"],
  ["Syria", "SY", "+963"],
  ["Taiwan", "TW", "+886"],
  ["Tajikistan", "TJ", "+992"],
  ["Tanzania", "TZ", "+255"],
  ["Thailand", "TH", "+66"],
  ["Timor-Leste", "TL", "+670"],
  ["Togo", "TG", "+228"],
  ["Tonga", "TO", "+676"],
  ["Trinidad and Tobago", "TT", "+1"],
  ["Tunisia", "TN", "+216"],
  ["Turkey", "TR", "+90"],
  ["Turkmenistan", "TM", "+993"],
  ["Tuvalu", "TV", "+688"],
  ["Uganda", "UG", "+256"],
  ["Ukraine", "UA", "+380"],
  ["United Arab Emirates", "AE", "+971"],
  ["United Kingdom", "GB", "+44"],
  ["United States", "US", "+1"],
  ["Uruguay", "UY", "+598"],
  ["Uzbekistan", "UZ", "+998"],
  ["Vanuatu", "VU", "+678"],
  ["Vatican City", "VA", "+39"],
  ["Venezuela", "VE", "+58"],
  ["Vietnam", "VN", "+84"],
  ["Yemen", "YE", "+967"],
  ["Zambia", "ZM", "+260"],
  ["Zimbabwe", "ZW", "+263"],
];

export const COUNTRIES: Country[] = RAW.map(([name, code, dial]) => ({ name, code, dial }));

export const DIAL_BY_ISO: Record<string, string> = Object.fromEntries(
  COUNTRIES.map((c) => [c.code, c.dial]),
);

/**
 * What was typed or pasted into the number box. A whole international number ("+353 1…", "0044…")
 * picks its own country; anything else is a national number for the country already chosen.
 */
export function readPhoneInput(iso: string, raw: string): { iso: string; national: string } {
  const intl = raw.trim().replace(/^00(?=[1-9])/, "+");
  const parsed = intl.startsWith("+") ? parsePhone(intl) : null;
  const known = parsed && !parsed.national.startsWith("+") ? parsed : null;
  return {
    // Canada stays Canada: +1 alone doesn't say which country.
    iso: known && DIAL_BY_ISO[known.iso] !== DIAL_BY_ISO[iso] ? known.iso : iso,
    // No trunk 0, written "07903…" or "(0)7903…": the saved number carries the dial code.
    national: (known ? known.national : raw).replace(/^\s*(\(0\)\s*|0+)/, ""),
  };
}

/** Emoji flag from an ISO-3166 alpha-2 code (regional-indicator letters). */
export function flagEmoji(iso: string): string {
  if (!/^[A-Za-z]{2}$/.test(iso)) return "🏳️";
  return String.fromCodePoint(
    ...iso.toUpperCase().split("").map((c) => 0x1f1a5 + c.charCodeAt(0)),
  );
}

// Dial codes longest-first so parsing matches the most specific prefix (e.g. +1 vs +1...).
const DIALS_DESC = [...new Set(COUNTRIES.map((c) => c.dial))].sort((a, b) => b.length - a.length);

/** Countries that share a dial code: the one a bare number most likely means. */
const DIAL_DEFAULT: Record<string, string> = { "+1": "US", "+7": "RU" };

/**
 * Split a stored phone string into a country (iso) + national number. Falls back to GB.
 * Strips leading zeros from the national part so the field stays clean.
 */
export function parsePhone(value: string): { iso: string; national: string } {
  const v = (value ?? "").trim();
  if (v.startsWith("+")) {
    const dial = DIALS_DESC.find((d) => v.startsWith(d));
    if (dial) {
      const iso = DIAL_DEFAULT[dial] ?? COUNTRIES.find((c) => c.dial === dial)?.code ?? "GB";
      return { iso, national: v.slice(dial.length).replace(/^[\s0]+/, "").trim() };
    }
  }
  return { iso: "GB", national: v.replace(/^0+/, "") };
}
