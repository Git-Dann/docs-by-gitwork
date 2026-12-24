import { prisma } from "@/lib/prisma";
import { CHECKS_REGISTRY, DEFAULT_OFF_KEYS, type CheckDefinition } from "./checks-registry";
import type { PulseScanCheckInput } from "@/types/pulse";

export interface CheckConfigRecord {
  checkKey: string;
  category: string;
  label: string;
  enabled: boolean;
  /** Off for everyone until switched on here. */
  defaultOff: boolean;
  labelOverride: string | null;
  severityOverride: string | null;
  isCustom: boolean;
  customConfig: Record<string, unknown> | null;
  sortOrder: number;
}


/** Returns all checks (built-in + custom) merged with workspace overrides. */
export async function listCheckConfigs(workspaceId: string): Promise<CheckConfigRecord[]> {

  const overrides = await prisma.pulseCheckConfig.findMany({
    where: { workspaceId },
    orderBy: { sortOrder: "asc" },
  });

  const overrideMap = new Map(overrides.map((o) => [o.checkKey, o]));

  // Built-in checks with overrides applied
  const builtIn: CheckConfigRecord[] = CHECKS_REGISTRY.map((def: CheckDefinition, i: number) => {
    const override = overrideMap.get(def.key);
    return {
      checkKey: def.key,
      category: def.category,
      label: def.label,
      enabled: override?.enabled ?? !def.defaultOff,
      defaultOff: Boolean(def.defaultOff),
      labelOverride: override?.labelOverride ?? null,
      severityOverride: override?.severityOverride ?? null,
      isCustom: false,
      customConfig: null,
      sortOrder: override?.sortOrder ?? i,
    };
  });

  // Custom checks (stored entirely in DB)
  const custom: CheckConfigRecord[] = overrides
    .filter((o) => o.isCustom)
    .map((o) => ({
      checkKey: o.checkKey,
      category: (o.customConfig as Record<string, unknown> | null)?.category as string ?? "Custom",
      label: o.labelOverride ?? o.checkKey,
      enabled: o.enabled,
      defaultOff: false,
      labelOverride: o.labelOverride,
      severityOverride: o.severityOverride,
      isCustom: true,
      customConfig: (o.customConfig as Record<string, unknown> | null) ?? null,
      sortOrder: o.sortOrder,
    }));

  return [...builtIn, ...custom];
}

export interface CheckConfigInput {
  checkKey: string;
  enabled?: boolean;
  labelOverride?: string | null;
  severityOverride?: string | null;
}

/** Upserts a per-workspace override for one check. */
export async function saveCheckConfig(workspaceId: string, input: CheckConfigInput): Promise<void> {

  await prisma.pulseCheckConfig.upsert({
    where: { workspaceId_checkKey: { workspaceId, checkKey: input.checkKey } },
    create: {
      workspaceId,
      checkKey: input.checkKey,
      // Renaming a check that is off by default must not switch it on.
      enabled: input.enabled ?? !DEFAULT_OFF_KEYS.has(input.checkKey),
      labelOverride: input.labelOverride ?? null,
      severityOverride: input.severityOverride ?? null,
    },
    update: {
      ...(input.enabled !== undefined && { enabled: input.enabled }),
      ...(input.labelOverride !== undefined && { labelOverride: input.labelOverride }),
      ...(input.severityOverride !== undefined && { severityOverride: input.severityOverride }),
    },
  });
}

/** Removes the workspace override for a check (restores defaults). */
export async function resetCheckConfig(workspaceId: string, checkKey: string): Promise<void> {
  await prisma.pulseCheckConfig.deleteMany({
    where: { workspaceId, checkKey },
  });
}

/** Returns a Set of check keys that are disabled for this workspace. */
export async function getDisabledCheckKeys(workspaceId: string): Promise<Set<string>> {
  const disabled = await prisma.pulseCheckConfig.findMany({
    where: { workspaceId, enabled: false },
    select: { checkKey: true },
  });
  return new Set(disabled.map((d) => d.checkKey));
}

/** Returns a map of checkKey → overrides (label, severity) for this workspace. */
export async function getCheckOverrides(workspaceId: string): Promise<Map<string, { labelOverride: string | null; severityOverride: string | null }>> {
  const overrides = await prisma.pulseCheckConfig.findMany({
    where: { workspaceId },
    select: { checkKey: true, labelOverride: true, severityOverride: true },
  });
  return new Map(
    overrides.map((o) => [
      o.checkKey,
      { labelOverride: o.labelOverride, severityOverride: o.severityOverride },
    ]),
  );
}

export interface CheckPolicy {
  disabledKeys: Set<string>;
  /** Switched on by hand: what brings back a check that is off by default. */
  enabledKeys?: Set<string>;
  overrides: Map<string, { labelOverride: string | null; severityOverride: string | null }>;
  customChecks?: CheckConfigRecord[];
}

/** Load the exact workspace policy used by the scan being executed. */
export async function loadCheckPolicy(workspaceId: string): Promise<CheckPolicy> {
  const rows = await prisma.pulseCheckConfig.findMany({ where: { workspaceId } });
  return {
    disabledKeys: new Set(rows.filter((row) => !row.enabled).map((row) => row.checkKey)),
    enabledKeys: new Set(rows.filter((row) => row.enabled).map((row) => row.checkKey)),
    overrides: new Map(rows.map((row) => [
      row.checkKey,
      { labelOverride: row.labelOverride, severityOverride: row.severityOverride },
    ])),
    customChecks: rows
      .filter((row) => row.isCustom && row.enabled)
      .map((row) => ({
        checkKey: row.checkKey,
        category: String((row.customConfig as Record<string, unknown> | null)?.category ?? "Custom"),
        label: row.labelOverride ?? row.checkKey,
        enabled: row.enabled,
        defaultOff: false,
        labelOverride: row.labelOverride,
        severityOverride: row.severityOverride,
        isCustom: true,
        customConfig: (row.customConfig as Record<string, unknown> | null) ?? null,
        sortOrder: row.sortOrder,
      })),
  };
}

/**
 * Apply policy before persistence and scoring. Disabled controls remain visible
 * as NOT_TESTED so a policy pack can never silently improve a score.
 *
 * Whenever policy changes a verdict it records the detector's own on
 * `detectorStatus`/`detectorDetail`. Without that the rewrite was destructive:
 * a stored scan could not be replayed against a different policy, and there was
 * no way to ask "what did the scanner actually find" about a disabled or
 * re-graded check. The two are separate facts and both are worth keeping — the
 * detector's finding, and the workspace's decision about it.
 *
 * A check that is off by default is different: nobody here hid it, so it leaves no row at
 * all (and counts towards nothing) until the business switches it on. That holds with no
 * policy too, which is how the free public scan runs.
 *
 * `label` is deliberately NOT preserved: the built-in label is recoverable from
 * CHECKS_REGISTRY, so storing it again would be a second copy that can drift.
 */
export function applyCheckPolicy(
  allChecks: PulseScanCheckInput[],
  policy?: CheckPolicy,
): PulseScanCheckInput[] {
  const checks = allChecks.filter((c) => !DEFAULT_OFF_KEYS.has(c.checkKey) || policy?.enabledKeys?.has(c.checkKey));
  if (!policy) return checks;
  return checks.map((check) => {
    if (policy.disabledKeys.has(check.checkKey)) {
      return {
        ...check,
        status: "NOT_TESTED",
        detail: "Check disabled in workspace settings.",
        scoreEligible: false,
        detectorStatus: check.status,
        ...(check.detail ? { detectorDetail: check.detail } : {}),
      };
    }

    const override = policy.overrides.get(check.checkKey);
    if (!override) return check;
    // The override only re-grades an issue the detector already found. A PASS, a
    // SKIP or an INCONCLUSIVE is never rewritten — policy cannot invent a finding.
    const regrades =
      Boolean(override.severityOverride) && (check.status === "WARN" || check.status === "FAIL");
    return {
      ...check,
      ...(override.labelOverride ? { label: override.labelOverride } : {}),
      ...(regrades
        ? {
            status: override.severityOverride as "WARN" | "FAIL",
            detectorStatus: check.status,
          }
        : {}),
    };
  });
}

// `policyDisposition()` — how to read the status/detectorStatus pair — lives in
// pulse-checks/policy-disposition.ts, which is Prisma-free so the report UI can
// import it too.

/** Enabled custom controls are honest manual evidence requests until a typed
 * executor exists for their declared customConfig. They no longer disappear. */
export function customPolicyChecks(policy?: CheckPolicy): PulseScanCheckInput[] {
  return (policy?.customChecks ?? []).map((custom) => ({
    category: custom.category as PulseScanCheckInput["category"],
    checkKey: custom.checkKey,
    label: custom.labelOverride ?? custom.label,
    status: "EVIDENCE_REQUIRED",
    detail: "This workspace-defined control requires a reviewer or trusted integration to supply evidence.",
    scoreEligible: false,
    confidence: "LOW",
    confidenceReason: "No typed automated executor is configured for this custom control.",
  }));
}
