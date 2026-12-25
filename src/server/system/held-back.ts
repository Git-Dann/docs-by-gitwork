/**
 * Packages we keep behind on purpose, and why (§252). Shown beside the row so "64 majors behind"
 * reads as a list of decisions, not a list of chores. Keep it short and keep the reasons true:
 * remove an entry the day its reason stops holding.
 *
 * A key ending in "/*" covers a whole scope.
 */
const HELD_BACK: Record<string, string> = {
  three: "Pinned: vanta's animated backgrounds need this older three.",
  "web-tree-sitter": "Pinned to match the grammar ABI of tree-sitter-wasms 0.1.13.",
  "tree-sitter-wasms": "Pinned, together with web-tree-sitter.",
  "pdf-parse": "Pinned: 2.x is a rewrite with a different API.",
  "next-auth":
    "We run the v5 beta. npm's `latest` tag is still v4, which would be a downgrade.",
  prisma: "Pinned exactly, with the other Prisma packages: the deploy runs this version by name. Prisma 8 has no `db push`, which the deploy depends on.",
  "@prisma/*": "Pinned exactly, with prisma.",
  react: "Pinned exactly. Next brings its own copy of React for the app, so this one mostly serves the tests and the Press editor.",
  "react-dom": "Pinned exactly, with react.",
  "@sparticuz/chromium":
    "The Docker image runs Alpine's own Chromium for PDFs, so this is only used outside Docker. Upgrading it changes nothing in production.",
};

export function heldBackReason(name: string): string | null {
  if (HELD_BACK[name]) return HELD_BACK[name];
  const scope = name.startsWith("@") ? name.split("/")[0] : null;
  return scope && HELD_BACK[`${scope}/*`] ? HELD_BACK[`${scope}/*`] : null;
}

export const HELD_BACK_KEYS = Object.keys(HELD_BACK);
