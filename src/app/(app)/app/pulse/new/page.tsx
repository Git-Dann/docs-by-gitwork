import { AppShell } from "@/components/app-shell";
import { PulseNewScanForm } from "@/components/pulse/pulse-new-scan-form";
import { prisma } from "@/lib/prisma";
import { findSessionMembership } from "@/server/auth/home-membership";
import { pageUser } from "@/server/auth/page-user";
import { auth } from "@/auth";
import { isAtLeast } from "@/types/auth";
import { aiKeyFor } from "@/server/ai-keys";
import { modelFor } from "@/server/ai-provider";

export const dynamic = "force-dynamic";

async function getPageData(workspaceId: string) {
  const workspace = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: {
      id: true,
      aiProvider: true,
      anthropicApiKey: true,
      platformAiKeysAllowed: true,
      anthropicModel: true,
      openaiApiKey: true,
      openaiModel: true,
      geminiApiKey: true,
      geminiModel: true,
      localLlmUrl: true,
      localLlmModel: true,
    },
  });

  // ⚠️ Scoped to the VIEWER. This used to list every client in the workspace and hand
  // the names to the form, so a guest opening this page saw Gitwork's entire client
  // roster in a dropdown — a disclosure on its own, and an invitation to file their
  // scan against someone else's account.
  //
  // A guest has no assignments, so they get an empty list and the form drops the
  // picker entirely: their scan is theirs, attributed to no client. That is the
  // intended shape, not a degraded one.
  const session = await auth();
  const home = session?.user?.id ? await findSessionMembership(session.user) : null;
  const viewer = home && session?.user?.id ? { ...home, userId: session.user.id } : null;

  const seesAllClients =
    !!viewer &&
    (isAtLeast(viewer.role, "ADMIN") ||
      ((viewer.permissions as string[]) ?? []).includes("seeAllClients"));

  const clients = !workspace
    ? []
    : seesAllClients
      ? await prisma.workspaceClient.findMany({
          where: { workspaceId: workspace.id },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        })
      : viewer
        ? await prisma.workspaceClient.findMany({
            where: {
              workspaceId: workspace.id,
              assignments: { some: { userId: viewer.userId } },
            },
            select: { id: true, name: true },
            orderBy: { name: "asc" },
          })
        : [];

  type Provider = { id: "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL"; label: string; model: string };
  const configuredProviders: Provider[] = [];

  if (aiKeyFor("ANTHROPIC", workspace, "env")) {
    configuredProviders.push({ id: "ANTHROPIC", label: "Claude", model: modelFor("ANTHROPIC", workspace?.anthropicModel) });
  }
  if (aiKeyFor("OPENAI", workspace, "env")) {
    configuredProviders.push({ id: "OPENAI", label: "OpenAI", model: modelFor("OPENAI", workspace?.openaiModel) });
  }
  if (aiKeyFor("GEMINI", workspace, "env")) {
    configuredProviders.push({ id: "GEMINI", label: "Gemini", model: modelFor("GEMINI", workspace?.geminiModel) });
  }
  if (workspace?.localLlmUrl) {
    const localModel = modelFor("LOCAL", workspace?.localLlmModel);
    const localLabel = workspace?.localLlmUrl?.includes("ollama") || workspace?.localLlmUrl?.includes("11434")
      ? "Ollama"
      : workspace?.localLlmUrl?.includes("lmstudio") || workspace?.localLlmUrl?.includes("1234")
        ? "LM Studio"
        : "Local LLM";
    configuredProviders.push({ id: "LOCAL", label: localLabel, model: localModel });
  }

  return {
    clients,
    configuredProviders,
    activeProvider: (workspace?.aiProvider ?? "ANTHROPIC") as "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL",
  };
}

export default async function PulseNewScanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await pageUser();
  if (!user) return null; // a link preview: the page's title and image, and nothing in it
  const [{ clients, configuredProviders, activeProvider }, params] = await Promise.all([getPageData(user.workspaceId), searchParams]);
  const param = (key: string) => {
    const v = params[key];
    return typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : undefined;
  };

  return (
    <AppShell title="New scan" subtitle="Check a live product, its code, or both.">
      <div className="mx-auto w-full max-w-xl px-1 pt-2 sm:pt-6">
        <PulseNewScanForm
          clients={clients}
          configuredProviders={configuredProviders}
          activeProvider={activeProvider}
          initial={{ url: param("url"), repo: param("repo"), clientId: param("client"), platform: param("platform"), name: param("name") }}
        />
      </div>
    </AppShell>
  );
}
