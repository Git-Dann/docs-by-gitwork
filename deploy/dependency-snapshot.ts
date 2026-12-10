/**
 * Writes dependency-snapshot.json: every dependency at the version the lockfile resolved, for
 * Settings → Dependencies (§252). Run in the Dockerfile's builder stage, where package-lock.json
 * is the file `npm ci` just installed from, and copied into the runtime image, which has no
 * lockfile of its own.
 *
 *   npx tsx deploy/dependency-snapshot.ts [--out dependency-snapshot.json]
 *
 * It lives here and not in scripts/ because .dockerignore drops scripts/ from the build context.
 * It never fails the build: if the snapshot can't be built it writes a placeholder, and the panel
 * says it couldn't read one.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  baseImageFromDockerfile,
  buildDependencySnapshot,
  databaseImageFromCompose,
} from "../src/server/system/snapshot";

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

const root = process.cwd();
const outFlag = process.argv.indexOf("--out");
const out = outFlag !== -1 && process.argv[outFlag + 1] ? process.argv[outFlag + 1] : join(root, "dependency-snapshot.json");

/**
 * The Dockerfile copies this file into the runtime image, so it must exist even when the snapshot
 * couldn't be built. Something that isn't a snapshot makes the server say so and carry on.
 */
function placeholder(path: string, reason: string): void {
  console.warn(`[dependency-snapshot] no snapshot: ${reason}`);
  try {
    writeFileSync(path, JSON.stringify({ version: 0, error: reason }));
  } catch {
    // Nothing more to do: the COPY will fail loudly, which is the right outcome for a broken disk.
  }
}

function main(): void {
  const pkgText = readText(join(root, "package.json"));
  const lockText = readText(join(root, "package-lock.json"));
  if (!pkgText || !lockText) {
    placeholder(out, "package.json or package-lock.json was missing at build time.");
    return;
  }
  const dockerfile = readText(join(root, "Dockerfile"));
  const compose = readText(join(root, "docker-compose.yml"));
  const snapshot = buildDependencySnapshot(JSON.parse(pkgText), JSON.parse(lockText), {
    source: "image",
    baseImage: dockerfile ? baseImageFromDockerfile(dockerfile) : null,
    databaseImage: compose ? databaseImageFromCompose(compose) : null,
  });
  writeFileSync(out, JSON.stringify(snapshot));
  console.log(
    `[dependency-snapshot] ${snapshot.direct.length} direct, ${snapshot.installed.length} installed → ${out}`,
  );
}

try {
  main();
} catch (err) {
  placeholder(out, err instanceof Error ? err.message : String(err));
}
