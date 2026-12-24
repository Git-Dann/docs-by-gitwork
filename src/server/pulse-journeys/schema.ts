import { z } from "zod";
import { FIND_BY, KEYS, MAX_SECRETS, MAX_STEPS, MAX_STEP_SECONDS, MIN_SECRET_LENGTH, ROLES, STEP_KINDS } from "@/lib/pulse-journeys/steps";

const text = (max: number) => z.string().trim().max(max);

export const journeyStepSchema = z.object({
  id: z.string().min(1).max(40),
  kind: z.enum(STEP_KINDS),
  target: text(200).optional(),
  by: z.enum(FIND_BY).optional(),
  role: z.enum(ROLES).optional(),
  value: z.string().max(500).optional(),
  secret: text(40).optional(),
  submits: z.boolean().optional(),
  untick: z.boolean().optional(),
  seconds: z.number().int().min(1).max(MAX_STEP_SECONDS).optional(),
}).refine((s) => s.kind !== "press" || !s.value || (KEYS as readonly string[]).includes(s.value), "Pick a key from the list.");

/** Name to value; null takes one away. A value goes in and never comes back out. */
const secretsSchema = z
  .record(
    z.string().trim().min(1).max(40).regex(/^[^[\]"]+$/, "A secret's name can't contain brackets or quotes."),
    z.string().min(MIN_SECRET_LENGTH, `A saved secret needs at least ${MIN_SECRET_LENGTH} characters, so Pulse can hide it reliably.`).max(500).nullable(),
  )
  .refine((r) => Object.keys(r).length <= MAX_SECRETS, `Up to ${MAX_SECRETS} saved secrets.`);

const fields = {
  name: z.string().trim().min(1, "Give the journey a name.").max(80),
  steps: z.array(journeyStepSchema).min(1, "Add at least one step.").max(MAX_STEPS),
  baseUrl: z.string().trim().max(500).optional(),
  viewport: z.enum(["PHONE", "DESKTOP"]).optional(),
  frequency: z.enum(["OFF", "HOURLY", "DAILY"]).optional(),
  notifyOnBreak: z.boolean().optional(),
  notifyOnRecovery: z.boolean().optional(),
  secrets: secretsSchema.optional(),
};

export const createJourneySchema = z.object({ project: z.string().min(1).max(600), ...fields });
export const updateJourneySchema = z.object({ ...fields, name: fields.name.optional(), steps: fields.steps.optional(), isActive: z.boolean().optional() });
export const suggestSchema = z.object({ project: z.string().min(1).max(600), baseUrl: z.string().trim().max(500).optional() });
export type CreateJourneyInput = z.infer<typeof createJourneySchema>;
export type UpdateJourneyInput = z.infer<typeof updateJourneySchema>;
