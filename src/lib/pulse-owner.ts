/**
 * Who usually fixes a finding in this category. A routing hint, not a rule: it is the
 * person a non-developer would forward the line to. Matched on the category's name.
 */
const OWNERS: { test: RegExp; owner: string }[] = [
  { test: /^Legal|^Business Operations|^Trust & Brand/, owner: "You or your legal adviser" },
  { test: /^Email Deliverability|^Infrastructure|^Global Distribution/, owner: "Whoever runs your domain and hosting" },
  { test: /^SEO|^AEO|^Social|^Missing Pages|^Store Listing/, owner: "Whoever runs your content and marketing" },
];

export function ownerFor(category: string): string {
  return OWNERS.find((o) => o.test.test(category))?.owner ?? "Your developer";
}
