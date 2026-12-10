/**
 * GET  /api/workspace/branding  → current workspace branding JSON (with defaults filled in)
 * PATCH /api/workspace/branding → merge-update the workspace branding JSON
 *
 * Reads and writes the caller's own workspace (`workspaceIdForRequest`).
 *
 * Both answer `{ branding, stored, identity }` (§271): `branding` is what a document renders with
 * (for Gitwork, exactly what is stored), `stored` is the raw saved shape for Settings, and
 * `identity` is `workspaceIdentity()` of the workspace.
 */

import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { recordAuditEntry } from "@/server/audit-log";
import { assertAtLeastAdmin, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import {
  EMPTY_WORKSPACE_BRANDING,
  HEX_COLOUR,
  parseWorkspaceBranding,
  type WorkspaceBranding,
} from "@/lib/workspace-branding";
import { documentBrandingFor, workspaceIdentity } from "@/lib/workspace-identity";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

/**
 * An image the browser may load: empty (clears it), an https URL, a path on this site, or an
 * uploaded image as a data URL (the ImagePicker's output). Never http, javascript: or anything else.
 */
const imageUrl = z
  .string()
  .max(1_500_000, "That image is too large (keep it under about 1MB).")
  .refine(
    (v) =>
      v === "" ||
      /^https:\/\/[^\s"'<>]+$/i.test(v) ||
      /^\/(?!\/)[^\s"'<>]*$/.test(v) ||
      /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(v),
    "Images must be an https:// link, a path on this site, or an uploaded image.",
  );

const shortText = (max: number) => z.string().trim().max(max);

const brandingSchema = z.object({
  brandLogoUrl: z.string().max(2048).optional(),
  coverTopAccentUrl: z.string().max(2048).optional(),
  coverBottomAccentUrl: z.string().max(2048).optional(),
  defaultConfidentialityInternal: z.string().max(2048).optional(),
  defaultConfidentialityExternal: z.string().max(2048).optional(),
  defaultBrandLockup: z.enum(["GITWORK", "CLIENT_X_GITWORK"]).optional(),
  // §271 — branding across the platform.
  companyName: shortText(80).optional(),
  companyFooter: z
    .object({ left: z.array(shortText(200)).max(4).optional(), right: z.array(shortText(200)).max(4).optional() })
    .optional(),
  productName: shortText(40).optional(),
  logoLightUrl: imageUrl.optional(),
  logoDarkUrl: imageUrl.optional(),
  markUrl: imageUrl.optional(),
  faviconUrl: imageUrl.optional(),
  accentHex: z
    .string()
    .refine((v) => v === "" || HEX_COLOUR.test(v), "Accent colour must be a hex colour like #1D4ED8.")
    .optional(),
  legal: z
    .object({
      legalName: shortText(120).optional(),
      companyNumber: shortText(40).optional(),
      vatNumber: shortText(40).optional(),
      address: shortText(300).optional(),
      email: z.union([z.literal(""), z.string().trim().email("Enter a valid email address.").max(200)]).optional(),
      website: z
        .string()
        .trim()
        .max(200)
        .refine((v) => v === "" || /^(https:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/[^\s"'<>]*)?$/i.test(v), "Enter a website like example.com.")
        .optional(),
      phone: shortText(40).optional(),
    })
    .optional(),
  emailFooter: shortText(500).optional(),
  poweredByFoundry: z.boolean().optional(),
});

function brandingResponse(workspace: { slug: string; name: string }, stored: WorkspaceBranding) {
  const identity = workspaceIdentity({ slug: workspace.slug, name: workspace.name, branding: stored });
  return { branding: documentBrandingFor(identity, stored), stored, identity };
}

export async function GET(request: Request) {
  try {
    const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: await workspaceIdForRequest(request) } });
    const current = parseWorkspaceBranding(workspace.branding);
    return apiOk(brandingResponse(workspace, current));
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    assertAtLeastAdmin(await getEffectiveUserOrNull(request));
    const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: await workspaceIdForRequest(request) } });

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return apiError("Invalid JSON body", 400);
    }

    const parsed = brandingSchema.safeParse(body);
    if (!parsed.success) {
      const message = parsed.error.issues.map((issue) => issue.message).join(", ");
      return apiError(message, 400);
    }

    const current = parseWorkspaceBranding(workspace.branding);
    const next: WorkspaceBranding = {
      ...EMPTY_WORKSPACE_BRANDING,
      ...current,
      ...parsed.data,
      // Legal details merge field by field, so saving the VAT number keeps the address.
      ...(parsed.data.legal ? { legal: { ...current.legal, ...parsed.data.legal } } : {}),
    };

    const updated = await prisma.workspace.update({
      where: { id: workspace.id },
      // WorkspaceBranding is a structured shape; serialize to Prisma's InputJsonValue so the
      // generic constraint on `branding Json?` is satisfied.
      data: { branding: next as unknown as Prisma.InputJsonValue },
      select: { branding: true, slug: true, name: true },
    });

    const session = await auth();
    const changedFields = Object.keys(parsed.data).filter(
      (key) =>
        JSON.stringify(parsed.data[key as keyof typeof parsed.data]) !==
        JSON.stringify(current[key as keyof typeof current]),
    );
    if (changedFields.length > 0) {
      await recordAuditEntry({
        workspaceId: workspace.id,
        actorId: session?.user?.id ?? null,
        action: "settings.branding.updated",
        target: `workspace.branding.${changedFields.join("+")}`,
        metadata: { changedFields },
      });
    }

    return apiOk(brandingResponse(updated, parseWorkspaceBranding(updated.branding)));
  } catch (error) {
    return fromError(error);
  }
}
