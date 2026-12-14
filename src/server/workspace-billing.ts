/**
 * A workspace's bank details and payment terms (§340), stored encrypted on
 * `Workspace.billingDetails` and read by the business suite's invoices, quotes and reminders.
 *
 * Super Admins edit them in Settings → Documents → Bank details. Every Admin who makes an invoice
 * gets them written into it: that is what an invoice is for. Nothing else reads them.
 */

import { prisma } from "@/lib/prisma";
import { decrypt, encrypt } from "@/lib/encryption";
import {
  BillingSettingsSchema,
  DEFAULT_BILLING,
  normaliseBilling,
  type BillingSettings,
} from "@/lib/press-billing";

/** Decrypt and validate. A value that can't be read becomes the defaults, never an error page. */
export function parseStoredBilling(
  stored: string | null | undefined,
): BillingSettings {
  if (!stored) return DEFAULT_BILLING;
  try {
    const parsed = BillingSettingsSchema.safeParse(JSON.parse(decrypt(stored)));
    return parsed.success ? parsed.data : DEFAULT_BILLING;
  } catch (err) {
    console.error(
      "[billing] stored bank details could not be read",
      err instanceof Error ? err.message : err,
    );
    return DEFAULT_BILLING;
  }
}

export async function loadBilling(
  workspaceId: string,
): Promise<BillingSettings> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { billingDetails: true },
  });
  return parseStoredBilling(ws?.billingDetails);
}

export async function saveBilling(
  workspaceId: string,
  input: BillingSettings,
): Promise<BillingSettings> {
  const value = normaliseBilling(input);
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { billingDetails: encrypt(JSON.stringify(value)) },
  });
  return value;
}
