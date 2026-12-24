import { posix } from "node:path";

/** Which kind of lockfile a path is, for the readers that need more than its list of versions. */
export function lockfileFamily(path: string): "npm" | "yarn" | "pnpm" | "pipfile" | "composer" | "poetry" | "requirements" | null {
  switch (posix.basename(path)) {
    case "package-lock.json": case "npm-shrinkwrap.json": return "npm";
    case "yarn.lock": return "yarn";
    case "pnpm-lock.yaml": return "pnpm";
    case "Pipfile.lock": return "pipfile";
    case "composer.lock": return "composer";
    case "poetry.lock": return "poetry";
  }
  return /requirements[\w.-]*\.txt$/i.test(path) ? "requirements" : null;
}
