import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BUSINESS_MODULES,
  WORKSPACE_MODULES,
  WORKSPACE_MODULE_IDS,
  resolveWorkspaceModules,
  workspaceAllowsPath,
  workspaceHasModule,
  workspaceModuleForPath,
} from "@/lib/workspace-modules";
import { MODULE_PATHS } from "@/server/auth/module-gate";
import nextConfig from "../../../next.config";

const root = join(__dirname, "../../..");

describe("workspace module switch — rules", () => {
  it("an unrestricted workspace (null) and an old token (undefined) reach everything", () => {
    for (const modules of [null, undefined]) {
      expect(workspaceAllowsPath("/app/pulse", modules)).toBe(true);
      expect(workspaceAllowsPath("/api/support/clients", modules)).toBe(true);
      expect(workspaceAllowsPath("/deck", modules)).toBe(true);
      expect(workspaceHasModule("labs", modules)).toBe(true);
    }
  });

  it("a restricted workspace is refused pages and APIs of modules it does not have", () => {
    const modules = ["clients", "proposals"];
    expect(workspaceAllowsPath("/app/pulse", modules)).toBe(false);
    expect(workspaceAllowsPath("/app/pulse/scan-1", modules)).toBe(false);
    expect(workspaceAllowsPath("/api/pulse/scans", modules)).toBe(false);
    expect(workspaceAllowsPath("/app/care", modules)).toBe(false);
    expect(workspaceAllowsPath("/deck", modules)).toBe(false);
    expect(workspaceAllowsPath("/app/settings/labs", modules)).toBe(false);
    expect(workspaceAllowsPath("/app/docs/d1", modules)).toBe(true);
    expect(workspaceAllowsPath("/app/portal/acme", modules)).toBe(true);
  });

  it("shared ground is never refused, even with no modules at all", () => {
    for (const path of ["/app", "/app/settings", "/app/settings/account", "/app/account-settings", "/app/messages", "/api/account", "/api/notifications", "/api/health"]) {
      expect(workspaceAllowsPath(path, [])).toBe(true);
    }
  });

  it("matches on a path segment, so lookalike paths are not caught", () => {
    expect(workspaceModuleForPath("/apply")).toBeNull();
    expect(workspaceModuleForPath("/app/pulsewave")).toBeNull();
    // The PUBLIC scanner is Gitwork's own sales widget, not the Pulse module.
    expect(workspaceModuleForPath("/api/public/pulse/scan")).toBeNull();
    expect(workspaceModuleForPath("/decks")).toBeNull();
  });

  it("the APIs behind Dispatch, Foreman, Curator, Studio and costing belong to a module (§355)", () => {
    expect(workspaceModuleForPath("/api/dispatch/chat")).toBe("clients");
    expect(workspaceModuleForPath("/api/foreman/findings")).toBe("clients");
    expect(workspaceModuleForPath("/api/curator/runs")).toBe("starters");
    expect(workspaceModuleForPath("/api/studio/templates")).toBe("labs");
    expect(workspaceModuleForPath("/api/costing/preview")).toBe("labs");
    // A default business (no Labs, no Starters) is refused them; Portal keeps Dispatch.
    const bundle = ["clients", "proposals", "codeclear", "backstage", "handbook", "mcp"];
    expect(workspaceAllowsPath("/api/studio/webfont", bundle)).toBe(false);
    expect(workspaceAllowsPath("/api/costing/config", bundle)).toBe(false);
    expect(workspaceAllowsPath("/api/curator/status", bundle)).toBe(false);
    expect(workspaceAllowsPath("/api/dispatch/brief", bundle)).toBe(true);
    expect(workspaceAllowsPath("/api/dispatch/brief", ["proposals"])).toBe(false);
  });

  it("the longest prefix wins: Hiring inside Staff's tree belongs to Hiring", () => {
    expect(workspaceModuleForPath("/app/codeclear/devsignal/ds-1")).toBe("devsignal");
    expect(workspaceModuleForPath("/app/codeclear/candidates")).toBe("codeclear");
    expect(workspaceAllowsPath("/app/codeclear/devsignal", ["codeclear"])).toBe(false);
    expect(workspaceAllowsPath("/app/codeclear/candidates", ["codeclear"])).toBe(true);
    // Canonical paths (§87): all of Hiring, Overview included, belongs to Hiring.
    expect(workspaceModuleForPath("/app/staff/hiring")).toBe("devsignal");
    expect(workspaceModuleForPath("/app/staff/hiring/pipeline")).toBe("devsignal");
    expect(workspaceModuleForPath("/app/staff/hiring/devsignal/ds-1")).toBe("devsignal");
    expect(workspaceModuleForPath("/app/staff/hiring/candidates/c1")).toBe("devsignal");
    expect(workspaceModuleForPath("/app/staff/developers")).toBe("codeclear");
    expect(workspaceAllowsPath("/app/staff/hiring", ["codeclear"])).toBe(false);
    expect(workspaceAllowsPath("/app/staff/developers", ["codeclear"])).toBe(true);
    expect(workspaceAllowsPath("/app/staff/hiring/pipeline", ["codeclear", "devsignal"])).toBe(true);
  });

  it("resolves the stored columns: unrestricted → null, restricted → known ids only", () => {
    expect(resolveWorkspaceModules({ modulesRestricted: false, enabledModules: ["pulse"] })).toBeNull();
    expect(resolveWorkspaceModules(null)).toBeNull();
    expect(resolveWorkspaceModules({ modulesRestricted: true, enabledModules: [] })).toEqual([]);
    expect(resolveWorkspaceModules({ modulesRestricted: true, enabledModules: ["clients", "nonsense"] })).toEqual(["clients"]);
  });

  it("a business's own switches (Settings → Features, §379) only ever narrow the plan", () => {
    // Unrestricted plan, nothing off: still null (everything).
    expect(resolveWorkspaceModules({ modulesRestricted: false, enabledModules: [], disabledModules: [] })).toBeNull();
    // Unrestricted plan with Pulse off: every module but Pulse.
    const offPulse = resolveWorkspaceModules({ modulesRestricted: false, enabledModules: [], disabledModules: ["pulse"] });
    expect(offPulse).toEqual(WORKSPACE_MODULE_IDS.filter((id) => id !== "pulse"));
    expect(workspaceAllowsPath("/app/pulse", offPulse)).toBe(false);
    expect(workspaceAllowsPath("/app/settings/features", offPulse)).toBe(true);
    // Restricted plan: switching off narrows it, and an id outside the plan can't widen it.
    expect(
      resolveWorkspaceModules({ modulesRestricted: true, enabledModules: ["clients", "proposals"], disabledModules: ["proposals", "pulse"] }),
    ).toEqual(["clients"]);
    // Unknown ids are ignored, not treated as "everything off".
    expect(resolveWorkspaceModules({ modulesRestricted: false, enabledModules: [], disabledModules: ["nonsense"] })).toBeNull();
  });

  it("every select that resolves a workspace's modules also reads its switches", () => {
    // resolveWorkspaceModules treats a missing disabledModules as "nothing off", so a caller
    // that forgot to select it would quietly show a product the business switched off.
    const files = [
      "src/server/auth/home-membership.ts",
      "src/auth.ts",
      "src/app/api/account/route.ts",
      "src/server/global-search.ts",
      "src/server/mcp/tool-modules.ts",
      "src/server/needs-you.ts",
      "src/server/hr/digest.ts",
      "src/server/welcome.ts",
    ];
    for (const f of files) {
      const src = readFileSync(join(__dirname, "..", "..", "..", f), "utf8");
      const enabled = (src.match(/enabledModules: true/g) ?? []).length;
      const disabled = (src.match(/disabledModules: true/g) ?? []).length;
      expect(disabled, f).toBe(enabled);
    }
  });
});

describe("workspace module switch — catalogue", () => {
  it("has unique ids", () => {
    expect(new Set(WORKSPACE_MODULE_IDS).size).toBe(WORKSPACE_MODULE_IDS.length);
  });

  it("every gated /app module path sits under a workspace module, so none escapes the switch", () => {
    for (const { prefix } of MODULE_PATHS) {
      expect(workspaceModuleForPath(prefix), `${prefix} has no workspace module`).not.toBeNull();
    }
  });

  it("every prefix names a route that exists (a typo would silently gate nothing)", async () => {
    // A legacy prefix whose pages became next.config.ts redirects (§371) has no folder any more,
    // and is kept on purpose (as MODULE_PATHS keeps it): it names a real address, just not a page.
    const redirected = new Set(((await nextConfig.redirects?.()) ?? []).map((r) => r.source));
    // A route group, a folder named "(name)", isn't part of the URL: /app/money lives in
    // src/app/(app)/app/(hq)/money (§286). So at each step the next segment may sit inside one.
    const routeExists = (dir: string, segments: string[]): boolean => {
      if (!existsSync(dir) || !statSync(dir).isDirectory()) return false;
      if (segments.length === 0) return true;
      const [head, ...rest] = segments;
      if (routeExists(join(dir, head), rest)) return true;
      return readdirSync(dir).some((child) => /^\(.+\)$/.test(child) && routeExists(join(dir, child), segments));
    };
    const routeDir = (p: string) => {
      if (p.startsWith("/api/")) return { base: join(root, "src/app"), p };
      if (p.startsWith("/app")) return { base: join(root, "src/app/(app)"), p };
      return null;
    };
    for (const m of WORKSPACE_MODULES) {
      for (const p of [...m.pagePrefixes, ...m.apiPrefixes]) {
        const dir = routeDir(p);
        // /app/settings/<section> is a dynamic [section] route, and /deck, /canvas,
        // /edge are static shells or top-level routes — checked separately below.
        if (!dir || p.startsWith("/app/settings/") || redirected.has(p)) continue;
        expect(routeExists(dir.base, dir.p.split("/").filter(Boolean)), `${p} (${m.id}) does not exist`).toBe(true);
      }
    }
    expect(existsSync(join(root, "public/deck/index.html"))).toBe(true);
    expect(existsSync(join(root, "public/canvas/index.html"))).toBe(true);
    expect(existsSync(join(root, "src/app/edge/page.tsx"))).toBe(true);
  });

  it("the default business bundle is real modules, and leaves out Gitwork's own", () => {
    for (const id of DEFAULT_BUSINESS_MODULES) expect(WORKSPACE_MODULE_IDS).toContain(id);
    for (const id of ["pulse", "provenance", "devsignal", "labs", "starters", "analytics", "support"]) {
      expect(DEFAULT_BUSINESS_MODULES as readonly string[]).not.toContain(id);
    }
  });
});

describe("workspace module switch — enforcement order", () => {
  const middleware = readFileSync(join(root, "src/middleware.ts"), "utf8");

  it("runs on /app pages BEFORE every role check, so a Super Admin is refused too", () => {
    const gate = middleware.indexOf("!workspaceAllowsPath(pathname, req.auth.user.workspaceModules)");
    expect(gate).toBeGreaterThan(-1);
    for (const roleCheck of [
      // Starters' editor-only pages (§289): New and Recipes.
      '/^\\/app\\/starters\\/(new|recipes)(\\/|$)/.test(pathname)',
      // The Handbook's one Admin-only page: New article.
      '/^\\/app\\/handbook\\/new(\\/|$)/.test(pathname)',
      'if (!isAtLeast(req.auth.user.role, "ADMIN")) {',
    ]) {
      const at = middleware.indexOf(roleCheck);
      expect(at, roleCheck).toBeGreaterThan(-1);
      expect(gate, `the module switch must run before: ${roleCheck}`).toBeLessThan(at);
    }
  });

  it("also guards the API for signed-in callers, with a 403", () => {
    expect(middleware).toMatch(/req\.auth\?\.user && !workspaceAllowsPath\(pathname, req\.auth\.user\.workspaceModules\)/);
  });

  it("is refreshed on the session recheck, not only at sign-in", () => {
    const auth = readFileSync(join(root, "src/auth.ts"), "utf8");
    // The app's wiki sign-in (§442), the recheck, and the sign-in itself.
    expect(auth.match(/token\.workspaceModules = /g)?.length).toBe(3);
  });

  it("guards /edge, which is outside the middleware's /app branch", () => {
    const edge = readFileSync(join(root, "src/app/edge/page.tsx"), "utf8");
    expect(edge).toContain('workspaceAllowsPath("/edge", session.user.workspaceModules)');
  });
});
