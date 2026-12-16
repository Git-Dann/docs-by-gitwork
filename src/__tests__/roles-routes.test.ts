import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The routes that change a business's roles and products (§379). Read as source, like the other
 * gate tests: what matters is that each writer checks a Super Admin from the database and only
 * ever touches the caller's own workspace.
 */

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

const WRITERS: { file: string; handlers: string[] }[] = [
  { file: "src/app/api/roles/route.ts", handlers: ["POST"] },
  { file: "src/app/api/roles/[key]/route.ts", handlers: ["PATCH"] },
  { file: "src/app/api/settings/features/route.ts", handlers: ["GET", "PUT"] },
];

function handlerBody(src: string, name: string): string {
  const start = src.indexOf(`export async function ${name}(`);
  expect(start, `${name} handler`).toBeGreaterThan(-1);
  const next = src.indexOf("export async function", start + 10);
  return src.slice(start, next === -1 ? undefined : next);
}

describe("role and feature routes", () => {
  it.each(WRITERS)("$file: every writer resolves the caller from the database and needs a Super Admin", ({ file, handlers }) => {
    const src = read(file);
    for (const h of handlers) {
      const body = handlerBody(src, h);
      expect(body, `${file} ${h}`).toContain("requireAuthedUser(request)");
      expect(body, `${file} ${h}`).toContain("assertSuperAdmin(");
      // Never auth()/session: a role baked into a token outlives a demotion (§88).
      expect(body, `${file} ${h}`).not.toMatch(/\bauth\(\)/);
    }
  });

  it.each(WRITERS)("$file: writes only to the caller's own workspace", ({ file }) => {
    const src = read(file);
    // The workspace comes from the resolved caller, never from the body, a query or a header.
    expect(src).toMatch(/actor\.workspaceId|user\.workspaceId/);
    expect(src).not.toMatch(/workspaceId:\s*(body|parsed\.data|searchParams)/);
    expect(src).not.toContain("workspaceIdForRequest");
  });

  it("every change is audit-logged", () => {
    for (const { file } of WRITERS) {
      if (file.endsWith("features/route.ts") || file.includes("roles")) {
        expect(read(file), file).toContain("recordAuditEntry(");
      }
    }
  });

  it("reading the role list is refused to guests", () => {
    const body = handlerBody(read("src/app/api/roles/route.ts"), "GET");
    expect(body).toContain("isExternalRole(user.role)");
    // Only Admins and up see what a custom role grants.
    expect(body).toMatch(/admin\s*\?\s*roles\s*:/);
  });

  it("the member PATCH accepts a business's own role key, and updateMember checks it exists", () => {
    expect(read("src/app/api/team/members/[id]/route.ts")).toContain("CUSTOM_ROLE_PREFIX");
    const team = read("src/server/team.ts");
    expect(team).toContain("resolveRoleAssignment(await getRoleSettings(existing.workspaceId), input.role)");
    // The rank rule is checked against the role's LEVEL.
    expect(team).toContain("canManageRole(actorRole, assignment.role)");
  });
});

describe("every place that resolves permissions knows about custom roles", () => {
  const files = [
    "src/server/auth/effective-user.ts",
    "src/server/mcp/auth.ts",
    "src/server/hr/digest.ts",
    "src/server/permissions.ts",
  ];
  it.each(files)("%s passes the custom role's base", (file) => {
    const src = read(file);
    const calls = src.match(/resolveEffectivePermissions\(/g)?.length ?? 0;
    const withCustom = src.match(/customRoleBase\(/g)?.length ?? 0;
    // permissions.ts also resolves during the one-time legacy migration, before any custom
    // role can exist, and names the function once in a comment; every other call passes the base.
    const legacy = file.endsWith("permissions.ts") ? 2 : 0;
    expect(withCustom, file).toBeGreaterThanOrEqual(calls - legacy);
  });
});
