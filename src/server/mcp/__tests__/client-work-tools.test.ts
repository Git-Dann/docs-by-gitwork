import { expect, it, vi } from "vitest";
import type { EffectiveUser } from "@/server/auth/effective-user";

const h = vi.hoisted(() => ({ items: [] as Record<string, unknown>[] }));
vi.mock("@/server/client-work", () => ({
  assertClientWork: (u: { role: string }) => {
    if (u.role === "GUEST") throw new Error("No access");
  },
  loadClientWork: async () => ({
    clients: ["c1", "c2"].map((id) => ({ id, name: id.toUpperCase(), slug: id, open: 9, counts: { replied: 0, late: 1, waiting: 1, stuck: 0, soon: 0 }, tools: [] })),
    items: h.items,
    more: 0,
  }),
}));
import { buildClientWorkTools } from "../client-work-tools";

const [tool] = buildClientWorkTools({
  resolveClient: async (_u, input) => ({ id: input, slug: input, name: input }),
  textResult: (payload, summary) => ({ content: [{ type: "text", text: `${summary}\n${JSON.stringify(payload)}` }] }),
});
const call = async (args: Record<string, unknown>, role = "DEVELOPER") => (await tool.handler({ role } as EffectiveUser, args)).content[0].text as string;

it("lists what needs a look, by group and by client, and refuses a guest", async () => {
  const item = { title: "T", status: "TODO", priority: "LOW", days: 3, late: 3, ask: null, people: [], tool: { provider: "JIRA", key: "AB-1" } };
  h.items = [{ ...item, id: "t1", clientId: "c1", group: "late" }, { ...item, id: "t2", clientId: "c2", group: "waiting", ask: "Which logo?" }];
  const all = await call({});
  expect(all).toMatch(/^2 tasks need a look\./);
  expect(all).toContain('"tool":{"name":"Jira","key":"AB-1"}');
  expect(await call({ limit: 1 })).toMatch(/^2 tasks need a look; the first 1 are listed\./);
  expect(await call({ show: "waiting" })).toMatch(/^1 task needs a look\.\n.*"why":"Waiting 3 days, 3 days late".*"askedTheClient":"Which logo\?"/);
  const one = await call({ client: "c1" });
  expect(one).toContain("t1");
  expect(one).not.toContain("C2");
  await expect(call({ show: "nonsense" })).rejects.toThrow();
  await expect(call({}, "GUEST")).rejects.toThrow("No access");
});
