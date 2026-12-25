import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ANDROID, ANDROID_MODULAR, EXPO, FLUTTER, IOS, NEXT, SPRING, WORDPRESS_THEME, type Repo } from "@/lib/pulse-map/__tests__/fixtures/repos";
import { hiddenCharactersCheck } from "@/server/pulse-checks/hidden-instructions";
import { productMapFromFiles, readCheckout } from "../from-checkout";

const made: string[] = [];
afterAll(() => Promise.all(made.map((d) => rm(d, { recursive: true, force: true }))));
async function checkout(repo: Repo) {
  const dir = await mkdtemp(join(tmpdir(), "map-checkout-"));
  made.push(dir);
  for (const [p, text] of Object.entries(repo)) { await mkdir(dirname(join(dir, p)), { recursive: true }); await writeFile(join(dir, p), text); }
  const read = await readCheckout(dir, Object.keys(repo));
  return { read, map: productMapFromFiles({ owner: "acme", repo: "app" }, Object.keys(repo), read) };
}

describe("a whole checkout", () => {
  it.each([["IOS", IOS, 6], ["ANDROID", ANDROID, 5], ["ANDROID_MODULAR", ANDROID_MODULAR, 4], ["FLUTTER", FLUTTER, 3], ["EXPO", EXPO, 3], ["WORDPRESS_THEME", WORDPRESS_THEME, 4]] as const)("reads what the map of %s needs", async (_, repo, screens) => {
    const { map } = await checkout(repo);
    expect(map.pageCount).toBe(screens);
    expect(map.run.steps.length).toBeGreaterThan(0);
    expect(map.unmapped).toBeUndefined();
    expect(map.read.truncated).toBe(false);
  });

  it("keeps those files away from the checks, which read every file they are given as web code", async () => {
    const { read } = await checkout({ ...IOS, ...ANDROID, ...FLUTTER, ...SPRING, ...EXPO, "ios/Pods/Thing/Thing.swift": "class ThingViewController: UIViewController {}", "App/DerivedData/A.swift": "", "lib/a.g.dart": "", ".dart_tool/x.dart": "" });
    expect([...read.files.keys()].sort()).toEqual([".env.example", "README.md", "app/(tabs)/_layout.tsx", "app/(tabs)/index.tsx", "app/(tabs)/saved.tsx", "app/+not-found.tsx", "app/_layout.tsx", "app/cafe/[id].tsx", "package.json"]);
    expect(read.of).toBe(read.files.size);
    expect([...read.app!.files.keys()].filter((p) => /Pods\/|DerivedData|\.g\.dart|\.dart_tool/.test(p))).toEqual([]);
    // It is given `files`, and says how many it read: the app's own must not be in that number.
    expect(hiddenCharactersCheck(read.files, true)?.detail).toContain(`the ${read.files.size} source`);
  });

  it("reads nothing extra from a website, and puts the files in the same order every time", async () => {
    const { read } = await checkout({ ...NEXT, "src/app/style.css": "body {}", "public/style.css": "" });
    expect(read.app).toBeUndefined();
    const again = await checkout({ ...NEXT, "src/app/style.css": "body {}" });
    expect([...again.read.files.keys()]).toEqual([...read.files.keys()]);
  });

  it("says a map is part read when an app's files were, without holding back the checks", async () => {
    const files = new Map(Object.entries(NEXT));
    const map = productMapFromFiles({ owner: "a", repo: "b" }, [...files.keys()], { files, of: files.size, partRead: false, app: { files: new Map(), of: 9000, partRead: true } });
    expect([map.routesComplete, map.read.truncated, map.read.of]).toEqual([false, true, files.size + 9000]);
    expect(map.openWrites).toBeDefined();
  });
});
