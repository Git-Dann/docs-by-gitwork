import { apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { couponDraftSchema, createBillingCoupon } from "@/server/billing/admin-actions";
import { billingConfigured } from "@/server/billing/stripe";
import type { PlatformCoupon } from "@/lib/payments-types";

/**
 * GET  /api/platform/billing/coupons — Foundry's coupons, live first (CLAUDE.md §421).
 * POST /api/platform/billing/coupons { name, code, kind, … } — create one in Stripe and here.
 * Platform admins only; creating needs Stripe (409 without).
 */
export const dynamic = "force-dynamic";

type Row = Awaited<ReturnType<typeof prisma.billingCoupon.findMany>>[number];

function toCoupon(c: Row): PlatformCoupon {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    percentOff: c.percentOff,
    amountOff: c.amountOff,
    currency: c.currency,
    duration: c.duration as PlatformCoupon["duration"],
    durationInMonths: c.durationInMonths,
    maxRedemptions: c.maxRedemptions,
    timesRedeemed: c.timesRedeemed,
    expiresAt: c.expiresAt?.toISOString() ?? null,
    archivedAt: c.archivedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
  };
}

export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    const rows = await prisma.billingCoupon.findMany({
      orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }],
      take: 200,
    });
    return apiOk({ coupons: rows.map(toCoupon), configured: billingConfigured() });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requirePlatformAdmin(request);
    const body = couponDraftSchema.parse(await request.json());
    return apiOk({ coupon: toCoupon(await createBillingCoupon(actor.id, body)) }, { status: 201 });
  } catch (error) {
    return fromError(error);
  }
}
