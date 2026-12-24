import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildProductMap } from "@/lib/pulse-map/build";
import { ANDROID, DOTNET, FLUTTER, NEXT, type Repo } from "@/lib/pulse-map/__tests__/fixtures/repos";
import type { ProductMap } from "@/types/pulse-map";
import type { PulseScanRecord } from "@/types/pulse";

const hook = vi.hoisted(() => ({ map: null as unknown }));
vi.mock("@/hooks/use-pulse", () => ({ usePulseProductMap: () => ({ data: { map: hook.map, commitsSince: 0 }, isPending: false, isError: false }), usePulseSignOffs: () => ({ data: { signOffs: [] } }) }));
vi.mock("../pulse-sign-offs", () => ({ PulseSignOffs: () => null }));
import { PulseHandover } from "../pulse-handover";

const mapOf = (files: Repo): ProductMap => buildProductMap({ owner: "acme", repo: "app", paths: Object.keys(files), files: new Map(Object.entries(files)), truncated: false });
const scan = { id: "s1", projectName: "Acme", inputUrl: null, inputGithubRepo: "acme/app", clientSlug: null, clientId: null, codeHealth: null, healthScore: 80, completedAt: null } as unknown as PulseScanRecord;
const text = (map: ProductMap) => {
  hook.map = map;
  return renderToStaticMarkup(<PulseHandover scan={scan} issues={[]} onOpenFindings={() => {}} sendToBoard={null} canManage={false} />).replace(/<wbr\/?>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
};

describe("the Handover tab", () => {
  beforeEach(() => { hook.map = null; });
  it("says it can't map a project, and draws none of the cards it has nothing for", () => {
    const out = text(mapOf(DOTNET));
    expect(out).toContain("Pulse can't map this kind of project yet");
    expect(out).toContain("Most of its code is C#.");
    expect(out).toContain("// OPEN THESE FIRST");
    expect(out).not.toMatch(/RUN IT ON YOUR MACHINE|WHAT IT IS MADE OF|All covered|NOT WRITTEN DOWN/);
  });
  it("calls an app's screens screens, and lists the files and permissions somebody has to know about", () => {
    const out = text(mapOf(ANDROID));
    expect(out).toMatch(/Screens 5/);
    expect(out).not.toMatch(/\bPages\b/);
    expect(out).toContain("Not in the repository, so ask for them app/google-services.json");
    expect(out).toContain("Asks its user for: location.");
    expect(text(mapOf(FLUTTER))).toContain("flutter run --dart-define=API_URL=…");
  });
  it("leaves a website as it was", () => {
    const out = text(mapOf(NEXT));
    expect(out).toMatch(/Pages 2/);
    expect(out).not.toMatch(/can't map|Asks its user|ask for them|does not read/);
  });
});
