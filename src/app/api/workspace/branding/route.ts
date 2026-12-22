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
import {
  DOC_FONTS,
  DOC_LOGO_POSITIONS,
  LETTERHEAD_MAX_LINE,
  LETTERHEAD_MAX_LINES,
  type DocFontId,
} from "@/lib/doc-theme";
import { PRESS_COVERS } from "@/types/proposal";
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

const optionalHex = (label: string) =>
  z
    .string()
    .refine((v) => v === "" || HEX_COLOUR.test(v), `${label} must be a hex colour like #1D4ED8.`)
    .optional();

const DOC_FONT_IDS = DOC_FONTS.map((f) => f.id) as [DocFontId, ...DocFontId[]];
const DOC_BODY_FONT_IDS = DOC_FONTS.filter((f) => f.body).map((f) => f.id) as [DocFontId, ...DocFontId[]];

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
  // §423 — the document theme. Fonts only from the vetted list Press can embed.
  // "" clears a choice back to the house default; the parser drops it on read.
  docHeadingFont: z.union([z.enum(DOC_FONT_IDS), z.literal("")]).optional(),
  docBodyFont: z.union([z.enum(DOC_BODY_FONT_IDS), z.literal("")]).optional(),
  docPrimaryHex: optionalHex("Primary colour"),
  docSecondaryHex: optionalHex("Secondary colour"),
  coverStyle: z.union([z.enum(PRESS_COVERS), z.literal("")]).optional(),
  coverImageUrl: imageUrl.optional(),
  letterhead: z
    .object({
      logoPosition: z.enum(DOC_LOGO_POSITIONS).optional(),
      addressLines: z.array(shortText(LETTERHEAD_MAX_LINE)).max(LETTERHEAD_MAX_LINES).optional(),
      footerLines: z.array(shortText(LETTERHEAD_MAX_LINE)).max(LETTERHEAD_MAX_LINES).optional(),
    })
    .optional(),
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
    // "" for a font or a cover style clears the choice; it is stored as "" and the parser reads
    // it as unset, so the cast is only over that one transient shape.
    const next: WorkspaceBranding = {
      ...EMPTY_WORKSPACE_BRANDING,
      ...current,
      ...(parsed.data as Partial<WorkspaceBranding>),
      // Legal details merge field by field, so saving the VAT number keeps the address.
      ...(parsed.data.legal ? { legal: { ...current.legal, ...parsed.data.legal } } : {}),
      // The letterhead merges the same way, so saving the footer keeps the address.
      ...(parsed.data.letterhead ? { letterhead: { ...current.letterhead, ...parsed.data.letterhead } } : {}),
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
