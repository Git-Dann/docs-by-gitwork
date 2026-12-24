/** The new-scan form, filled in from a scan, so its missing half (the code or the site) can be added. */
export function scanAgainHref(scan: {
  inputUrl: string | null;
  inputGithubRepo: string | null;
  platform?: string | null;
  clientId?: string | null;
  projectName?: string | null;
}): string {
  const q = new URLSearchParams();
  const set = (key: string, value: string | null | undefined) => { if (value) q.set(key, value); };
  set("url", scan.inputUrl);
  set("repo", scan.inputGithubRepo);
  set("platform", scan.platform);
  set("client", scan.clientId);
  set("name", scan.projectName);
  const query = q.toString();
  return `/app/pulse/new${query ? `?${query}` : ""}`;
}
