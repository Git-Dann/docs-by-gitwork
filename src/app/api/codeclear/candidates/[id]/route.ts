import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { DUPLICATE_HANDLE, isDuplicateHandle, rateCardInWorkspace } from "@/server/codeclear-placements";
import { codeClearDetailInclude, serializeCandidateDetails } from "@/server/codeclear";
import {
  assertCan,
  canManageCode,
  canViewRates,
  canViewStaff,
  getEffectiveUserOrNull,
} from "@/server/auth/effective-user";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { archiveMember } from "@/server/team";
import { normalizeToMonthly } from "@/server/rate-card";
import { candidateUpdateSchema } from "@/server/validators";
import { requestActor, workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    // §430: the same rule as the /app/staff page (the `codeclear` module); see the list route.
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canViewStaff, "view Staff");
    const workspace = { id: await workspaceIdForRequest(request) };
    const { id } = await context.params;
    const candidate = await prisma.candidate.findFirst({
      where: {
        id,
        workspaceId: workspace.id,
      },
      include: codeClearDetailInclude,
    });

    if (!candidate) {
      return apiError("Candidate not found.", 404);
    }

    // Field gate: blank rates for users without `code.viewRates` (API_KEY-only → full).
    const showRates = user ? canViewRates(user) : true;
    return apiOk({ candidate: serializeCandidateDetails(candidate, { canViewRates: showRates }) });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const effective = await getEffectiveUserOrNull(request);
    assertCan(effective, canManageCode, "edit candidates");
    const { workspace, user } = await requestActor(request);
    const { id } = await context.params;
    const parsed = candidateUpdateSchema.parse(await request.json());
    // §430: rates are written only by someone allowed to see them (`code.viewRates`; API_KEY-only
    // → full, as GET). Without it the rate fields are ignored, never cleared.
    const showRates = effective ? canViewRates(effective) : true;
    const body = showRates ? parsed : { ...parsed, hourlyRate: undefined, currency: undefined };
    const existing = await prisma.candidate.findFirst({
      where: {
        id,
        workspaceId: workspace.id,
      },
    });

    if (!existing) {
      return apiError("Candidate not found.", 404);
    }
    if (body.rateCardPersonId && !(await rateCardInWorkspace(workspace.id, body.rateCardPersonId))) {
      return apiError("Rate card entry not found in this workspace.", 404);
    }

    // Atomic: candidate update + (optional) rate-card sync both succeed
    // or both roll back. Rate-card sync has two branches:
    //   1. Candidate already has a linked rate-card row → update it.
    //   2. Candidate has no link AND a rate is being saved → CREATE a
    //      rate-card row + link the candidate to it. Handles the
    //      "manually-added dev with no seed entry" case (e.g. Sibghat).
    // Either way the next read returns the fresh rate via the join, so
    // the display works without falling back to Candidate.hourlyRate.
    // Switched to an interactive transaction because the create+link
    // path needs the new row's id to wire onto the candidate row.
    const rateBeingSet = body.hourlyRate !== undefined && body.hourlyRate != null;

    const candidate = await prisma.$transaction(async (tx) => {
      const updated = await tx.candidate.update({
        where: {
          id: existing.id,
        },
        data: {
        ...(body.name !== undefined ? { name: body.name ?? existing.name } : {}),
        ...(body.githubHandle !== undefined ? { githubHandle: body.githubHandle } : {}),
        ...(body.email !== undefined ? { email: body.email } : {}),
        ...(body.primaryStack !== undefined
          ? { primaryStack: body.primaryStack ?? existing.primaryStack }
          : {}),
        ...(body.techStacks !== undefined
          ? {
              techStacks: body.techStacks.length
                ? body.techStacks
                : [body.primaryStack ?? existing.primaryStack],
            }
          : {}),
        ...(body.signalSources !== undefined ? { signalSources: body.signalSources } : {}),
        ...(body.requestSignalSource && body.signalSources === undefined
          ? {
              signalSources: existing.signalSources.includes(body.requestSignalSource)
                ? existing.signalSources
                : [...existing.signalSources, body.requestSignalSource],
            }
          : {}),
        ...(body.scrapeSignalSource && body.signalSources === undefined
          ? {
              signalSources: existing.signalSources.includes(body.scrapeSignalSource)
                ? existing.signalSources
                : [...existing.signalSources, body.scrapeSignalSource],
            }
          : {}),
        ...(body.location !== undefined ? { location: body.location } : {}),
        ...(body.bio !== undefined ? { bio: body.bio } : {}),
        ...(body.wikiBio !== undefined ? { wikiBio: body.wikiBio } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.tier !== undefined ? { tier: body.tier } : {}),
        ...(body.tierManualOverride !== undefined
          ? { tierManualOverride: body.tierManualOverride }
          : {}),
        ...(body.origin !== undefined ? { origin: body.origin } : {}),
        ...(body.devGroup !== undefined ? { devGroup: body.devGroup } : {}),
        ...(body.published !== undefined ? { published: body.published } : {}),
        ...(body.linkedinUrl !== undefined ? { linkedinUrl: body.linkedinUrl } : {}),
        ...(body.cvUrl !== undefined ? { cvUrl: body.cvUrl } : {}),
        ...(body.portfolioUrl !== undefined ? { portfolioUrl: body.portfolioUrl } : {}),
        ...(body.yearsExperience !== undefined
          ? { yearsExperience: body.yearsExperience }
          : {}),
        ...(body.hourlyRate !== undefined ? { hourlyRate: body.hourlyRate } : {}),
        ...(body.currency !== undefined ? { currency: body.currency } : {}),
        ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
        ...(body.availability !== undefined ? { availability: body.availability } : {}),
        ...(body.rateCardPersonId !== undefined
          ? { rateCardPersonId: body.rateCardPersonId }
          : {}),
        ...(body.recheckDueAt !== undefined ? { recheckDueAt: body.recheckDueAt } : {}),
        ...((body.status && body.status !== existing.status) ||
        body.requestSignalSource ||
        body.scrapeSignalSource
          ? {
              activityLog: {
                create: [
                  ...(body.status && body.status !== existing.status
                    ? [
                        {
                          eventType: "STATUS_CHANGE",
                          metadata: {
                            from: existing.status,
                            to: body.status,
                            by: user.name ?? user.email,
                          } as Prisma.InputJsonValue,
                        },
                      ]
                    : []),
                  ...(body.requestSignalSource
                    ? [
                        {
                          eventType: "SIGNAL_REQUESTED",
                          metadata: {
                            source: body.requestSignalSource,
                            by: user.name ?? user.email,
                          } as Prisma.InputJsonValue,
                        },
                      ]
                    : []),
                  ...(body.scrapeSignalSource
                    ? [
                        {
                          eventType: "SIGNAL_SCRAPED",
                          metadata: {
                            source: body.scrapeSignalSource,
                            by: user.name ?? user.email,
                          } as Prisma.InputJsonValue,
                        },
                      ]
                    : []),
                ],
              },
            }
          : {}),
      },
      include: codeClearDetailInclude,
    });

      if (rateBeingSet) {
        const rate = new Prisma.Decimal(body.hourlyRate as number);
        const currency = body.currency || "USD";
        // §430: the link this save leaves in place — a rateCardPersonId in the same body wins,
        // so a combined re-link + rate edit prices the NEW card, not the one being left.
        const linkId = body.rateCardPersonId !== undefined ? body.rateCardPersonId : existing.rateCardPersonId;

        if (linkId) {
          // Branch 1 — candidate has a rate-card link. Update the linked row in place, but
          // only when the figure actually differs from it (§430): the form re-sends the rate
          // on every save, and an unchanged save must not rewrite the rate card.
          const card = await tx.rateCardPerson.findUnique({
            where: { id: linkId },
            select: { sourceRate: true, billingPeriod: true, sourceCurrencyCode: true },
          });
          const unchanged =
            card != null &&
            normalizeToMonthly(card.sourceRate, card.billingPeriod) === Number(rate.toString()) &&
            card.sourceCurrencyCode === currency;
          if (card && !unchanged) {
            await tx.rateCardPerson.update({
              where: { id: linkId },
              data: {
                sourceRate: rate,
                billingPeriod: "MONTH",
                sourceCurrencyCode: currency,
              },
            });
          }
        } else if (body.rateCardPersonId === undefined) {
          // Branch 2 — no link. Create a rate-card row from the
          // candidate's identity and wire it onto the candidate so
          // future reads + saves go through the join cleanly. Area
          // defaults to the primary stack since we don't carry a
          // separate role string on Candidate.
          const newRateCard = await tx.rateCardPerson.create({
            data: {
              workspaceId: existing.workspaceId,
              name: updated.name,
              area: updated.primaryStack || "Developer",
              sourceRate: rate,
              sourceCurrencyCode: currency,
              billingPeriod: "MONTH",
            },
          });
          await tx.candidate.update({
            where: { id: updated.id },
            data: { rateCardPersonId: newRateCard.id },
          });
        }
      }

      return updated;
    });

    // Re-fetch when the rate path ran so the response carries the
    // freshly-linked + freshly-priced rate-card row through the join.
    const fresh = rateBeingSet
      ? await prisma.candidate.findFirstOrThrow({
          where: { id: candidate.id },
          include: codeClearDetailInclude,
        })
      : candidate;

    return apiOk({ candidate: serializeCandidateDetails(fresh, { canViewRates: showRates }) });
  } catch (error) {
    if (isDuplicateHandle(error)) return apiError(DUPLICATE_HANDLE, 409);
    return fromError(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const actor = await getEffectiveUserOrNull(request);
    assertCan(actor, canManageCode, "delete candidates");
    const workspace = { id: await workspaceIdForRequest(request) };
    const { id } = await context.params;
    const existing = await prisma.candidate.findFirst({
      where: {
        id,
        workspaceId: workspace.id,
      },
      select: {
        id: true,
        email: true,
        rateCardPerson: {
          select: {
            id: true,
            seedIdentifier: true,
          },
        },
      },
    });

    if (!existing) {
      return apiError("Candidate not found.", 404);
    }

    // Their HR documents have no database link to the record: deleting it would leave them stored
    // with nobody able to see or remove them. Staff refuses the same way (deleteBlockReason).
    const documents = await prisma.staffDocument.count({ where: { workspaceId: workspace.id, recordId: existing.id } });
    if (documents) return apiError("They have HR documents on file, so archive them on Staff instead.", 400);

    const writes: Prisma.PrismaPromise<unknown>[] = [];
    if (existing.rateCardPerson?.seedIdentifier?.startsWith("gitwork.")) {
      writes.push(
        prisma.rateCardPerson.update({
          where: { id: existing.rateCardPerson.id },
          data: { archivedAt: new Date() },
        }),
      );
    }
    // Deleting a colleague's record also takes away their Foundry access. That goes through the
    // same rules as archiving them on Staff: never yourself, nobody at or above your own role,
    // never the last Super Admin, and it can be undone for 30 days. The row used to be deleted
    // outright here, with none of those checks.
    if (existing.email?.toLowerCase().endsWith("@gitwork.co.uk")) {
      const member = await prisma.workspaceMember.findFirst({
        where: {
          workspaceId: workspace.id,
          ...ACTIVE_MEMBER,
          user: { email: { equals: existing.email, mode: "insensitive" } },
        },
        select: { id: true },
      });
      if (member) {
        if (!actor) return apiError("They sign in to Foundry, so archive them on Staff first.", 400);
        await archiveMember(member.id, actor);
      }
    }
    writes.push(prisma.candidate.delete({ where: { id: existing.id } }));

    await prisma.$transaction(writes);

    return apiOk({ ok: true });
  } catch (error) {
    return fromError(error);
  }
}
