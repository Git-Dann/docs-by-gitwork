import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { DEVELOPER_RECORD, MISSING_DEVELOPER_DETAILS, archivedTeamEmails } from "@/server/codeclear-archived";
import { buildCandidateWhere } from "@/server/codeclear-candidate-where";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { DUPLICATE_HANDLE, isDuplicateHandle, rateCardInWorkspace } from "@/server/codeclear-placements";
import { buildCodeClearListInclude, serializeCandidateListItem } from "@/server/codeclear";
import {
  assertCan,
  canManageCode,
  canViewRates,
  canViewStaff,
  getEffectiveUserOrNull,
} from "@/server/auth/effective-user";
import {
  candidateBulkUpdateSchema,
  candidateCreateSchema,
} from "@/server/validators";
import { isAtLeast } from "@/types/auth";
import { requestActor, workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

function parsePositiveInt(value: string | null, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function buildCandidateOrderBy(
  sortBy: string,
  sortDir: Prisma.SortOrder,
): Prisma.CandidateOrderByWithRelationInput {
  switch (sortBy) {
    case "name":
      return { name: sortDir };
    case "status":
      return { status: sortDir };
    case "updatedAt":
      return { updatedAt: sortDir };
    case "recheckDueAt":
      return { recheckDueAt: sortDir };
    case "overallScore":
      return { score: { overallScore: sortDir } };
    case "createdAt":
    default:
      return { createdAt: sortDir };
  }
}

export async function GET(request: NextRequest) {
  try {
    // §430: the same rule as the /app/staff page (the `codeclear` module in MODULE_PATHS).
    // Without it any member, a GUEST included, read every Staff record with notes and analysis.
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canViewStaff, "view Staff");
    const workspace = { id: await workspaceIdForRequest(request) };
    // Field gate: blank candidate rates for users without `code.viewRates`.
    // A trusted API_KEY-only call (no user identity) keeps full visibility.
    const showRates = user ? canViewRates(user) : true;
    const searchParams = request.nextUrl.searchParams;
    const page = parsePositiveInt(searchParams.get("page"), 1);
    const pageSize = parsePositiveInt(searchParams.get("pageSize"), 20);
    const sortBy = searchParams.get("sortBy")?.trim() || "createdAt";
    const sortDir = searchParams.get("sortDir") === "asc" ? "asc" : "desc";
    const archivedEmails = await archivedTeamEmails(workspace.id);
    const where = buildCandidateWhere(workspace.id, searchParams, archivedEmails);
    // Active developers whose card is missing a handle or stack, whatever the filters, so
    // the page can say so and offer to show them.
    const missingWhere: Prisma.CandidateWhereInput = {
      AND: [buildCandidateWhere(workspace.id, new URLSearchParams(), archivedEmails), MISSING_DEVELOPER_DETAILS],
    };

    const [items, total, stackRecords, missingDetails] = await Promise.all([
      prisma.candidate.findMany({
        where,
        include: buildCodeClearListInclude(),
        orderBy: buildCandidateOrderBy(sortBy, sortDir),
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.candidate.count({ where }),
      prisma.candidate.findMany({
        // Developers only: anyone can list skills on their profile, and a tester's or an office
        // manager's don't belong in the stack filter.
        where: {
          workspaceId: workspace.id,
          ...DEVELOPER_RECORD,
        },
        orderBy: {
          primaryStack: "asc",
        },
        select: {
          primaryStack: true,
          techStacks: true,
        },
      }),
      prisma.candidate.count({ where: missingWhere }),
    ]);

    const stacks = [...new Set(
      stackRecords.flatMap((entry) => [entry.primaryStack, ...entry.techStacks].filter(Boolean)),
    )].sort((a, b) => a.localeCompare(b));

    return apiOk({
      items: items.map((candidate) => serializeCandidateListItem(candidate, { canViewRates: showRates })),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        sortBy,
        sortDir,
        missingDetails,
      },
      facets: {
        stacks,
      },
    });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const viewer = await getEffectiveUserOrNull(request);
    assertCan(viewer, canManageCode, "manage candidates");
    const { workspace, user } = await requestActor(request);
    const body = candidateCreateSchema.parse(await request.json());
    if (body.rateCardPersonId && !(await rateCardInWorkspace(workspace.id, body.rateCardPersonId))) {
      return apiError("Rate card entry not found in this workspace.", 404);
    }

    const candidate = await prisma.candidate.create({
      data: {
        workspaceId: workspace.id,
        rateCardPersonId: body.rateCardPersonId ?? null,
        name: body.name,
        githubHandle: body.githubHandle,
        email: body.email ?? null,
        primaryStack: body.primaryStack,
        techStacks: body.techStacks?.length ? body.techStacks : [body.primaryStack],
        signalSources: body.signalSources?.length ? body.signalSources : ["GITHUB"],
        location: body.location ?? null,
        bio: body.bio ?? null,
        wikiBio: body.wikiBio ?? null,
        tier: body.tier,
        tierManualOverride: body.tierManualOverride ?? null,
        origin: body.origin,
        devGroup: body.devGroup,
        published: body.published ?? false,
        linkedinUrl: body.linkedinUrl ?? null,
        cvUrl: body.cvUrl ?? null,
        portfolioUrl: body.portfolioUrl ?? null,
        yearsExperience: body.yearsExperience ?? null,
        hourlyRate: body.hourlyRate ?? null,
        currency: body.currency ?? null,
        timezone: body.timezone ?? null,
        availability: body.availability ?? null,
        status: "SOURCED",
      },
      include: buildCodeClearListInclude(),
    });

    await prisma.activityLog.create({
      data: {
        candidateId: candidate.id,
        eventType: "SOURCED",
        metadata: {
          by: user.name ?? user.email,
        } as Prisma.InputJsonValue,
      },
    });

    return apiOk({ candidate: serializeCandidateListItem(candidate, { canViewRates: viewer ? canViewRates(viewer) : true }) }, { status: 201 });
  } catch (error) {
    if (isDuplicateHandle(error)) return apiError(DUPLICATE_HANDLE, 409);
    return fromError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const effectiveUser = await getEffectiveUserOrNull(request);
    assertCan(effectiveUser, canManageCode, "manage candidates");
    const { workspace, user } = await requestActor(request);
    const body = candidateBulkUpdateSchema.parse(await request.json());

    // Moving devs between Bench / Off Bench is stricter — admin+ only.
    // Staff with `code.manage` can move stages and flag re-checks but
    // can't reshape the bench/off-bench split.
    if (body.action === "SET_DEV_GROUP") {
      if (!effectiveUser || !isAtLeast(effectiveUser.role, "ADMIN")) {
        return apiError("Admins only.", 403);
      }
    }
    const candidates = await prisma.candidate.findMany({
      where: {
        workspaceId: workspace.id,
        id: {
          in: body.ids,
        },
      },
    });

    if (candidates.length !== body.ids.length) {
      return apiError("One or more selected candidates could not be found.", 404);
    }

    await prisma.$transaction(
      candidates.map((candidate) => {
        if (body.action === "MOVE_STAGE") {
          return prisma.candidate.update({
            where: { id: candidate.id },
            data: {
              status: body.status,
              ...(body.status !== "RECHECK_DUE"
                ? {
                    recheckDueAt: null,
                  }
                : {}),
              activityLog: candidate.status !== body.status
                ? {
                    create: {
                      eventType: "STATUS_CHANGE",
                      metadata: {
                        from: candidate.status,
                        to: body.status,
                        by: user.name ?? user.email,
                      } as Prisma.InputJsonValue,
                    },
                  }
                : undefined,
            },
          });
        }

        if (body.action === "SET_DEV_GROUP") {
          return prisma.candidate.update({
            where: { id: candidate.id },
            data: { devGroup: body.devGroup },
          });
        }

        const recheckDueAt =
          body.recheckDueAt ??
          new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

        return prisma.candidate.update({
          where: { id: candidate.id },
          data: {
            status: "RECHECK_DUE",
            recheckDueAt,
            activityLog: {
              create: {
                eventType: "RECHECK_FLAGGED",
                metadata: {
                  by: user.name ?? user.email,
                  recheckDueAt: recheckDueAt.toISOString(),
                } as Prisma.InputJsonValue,
              },
            },
          },
        });
      }),
    );

    const refreshed = await prisma.candidate.findMany({
      where: {
        id: {
          in: body.ids,
        },
      },
      include: buildCodeClearListInclude(),
      orderBy: {
        name: "asc",
      },
    });

    return apiOk({
      candidates: refreshed.map((candidate) => serializeCandidateListItem(candidate, { canViewRates: effectiveUser ? canViewRates(effectiveUser) : true })),
    });
  } catch (error) {
    return fromError(error);
  }
}
