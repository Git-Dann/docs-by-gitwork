/**
 * golf-clubs.ts — the canonical golf **equipment (clubs)** dataset: the
 * "Equipment" domain of the Gitwork Golf Data platform, consumed by Wedge and
 * partner developers through the `/api/golf/clubs` export endpoints.
 *
 * Schema mirrors the gitwork-golf-data repo's `EquipmentModelRecord`
 * (manufacturer / category / model / family / year / specifications) with
 * variants (lofts / flex / handedness / sku) inline.
 *
 * `SEED_CLUBS` is a real, curated starter catalogue of current-generation club
 * models (public manufacturer product data) so the endpoint returns real data
 * from day one; it is upserted idempotently by `seedGolfClubs()` from bootstrap
 * and can be extended over time.
 */

import { prisma } from "@/lib/prisma";
import { csvCell } from "@/lib/payments-rules";
import type { Prisma } from "@prisma/client";

export interface GolfClubVariant {
  name: string;
  loft?: string;
  flex?: string;
  handedness?: string;
  sku?: string;
}

export interface GolfClubInput {
  manufacturer: string;
  category: string;
  modelName: string;
  modelFamily?: string | null;
  modelYear?: number | null;
  status?: string;
  aliases?: string[];
  imageUrls?: string[];
  specs?: Record<string, string | number | boolean | null>;
  variants?: GolfClubVariant[];
}

export interface GolfClubDTO {
  id: string;
  manufacturer: string;
  category: string;
  modelName: string;
  modelFamily: string | null;
  modelYear: number | null;
  status: string;
  naturalKey: string;
  aliases: string[];
  imageUrls: string[];
  specifications: Record<string, unknown>;
  variants: GolfClubVariant[];
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function naturalKeyFor(input: GolfClubInput): string {
  const year = input.modelYear ?? "unknown";
  return `${slugify(input.manufacturer)}:${slugify(input.category)}:${year}:${slugify(input.modelName)}`;
}

// ── Real curated starter catalogue (public product data) ───────────────────────

const flexRSX = ["Regular", "Stiff", "X-Stiff"];

function loftVariants(lofts: string[], flexes: string[] = flexRSX): GolfClubVariant[] {
  return lofts.flatMap((loft) =>
    flexes.map((flex) => ({ name: `${loft}° ${flex}`, loft: `${loft}°`, flex })),
  );
}

function lengthVariants(lengths: string[]): GolfClubVariant[] {
  return lengths.map((l) => ({ name: `${l}"`, handedness: "Right" }));
}

export const SEED_CLUBS: GolfClubInput[] = [
  // ── Drivers ──────────────────────────────────────────────────────────────
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Qi10", modelFamily: "Qi10", modelYear: 2024, aliases: ["Qi10 Standard"], specs: { headMaterial: "Titanium / Carbon", adjustableLoft: true, forgiveness: "High", headSizeCc: 460 }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Qi10 Max", modelFamily: "Qi10", modelYear: 2024, specs: { forgiveness: "Max", moiGmm2: 10000, adjustableLoft: true }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Qi10 LS", modelFamily: "Qi10", modelYear: 2024, specs: { spin: "Low", adjustableLoft: true }, variants: loftVariants(["8", "9", "10.5"]) },
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Stealth 2", modelFamily: "Stealth", modelYear: 2023, specs: { headMaterial: "60X Carbon Twist Face", adjustableLoft: true }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Callaway", category: "Driver", modelName: "Paradym Ai Smoke Max", modelFamily: "Ai Smoke", modelYear: 2024, specs: { face: "Ai Smart Face", adjustableLoft: true, forgiveness: "High" }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Callaway", category: "Driver", modelName: "Paradym Ai Smoke Triple Diamond", modelFamily: "Ai Smoke", modelYear: 2024, aliases: ["Ai Smoke TD"], specs: { spin: "Low", profile: "Tour" }, variants: loftVariants(["8", "9", "10.5"]) },
  { manufacturer: "Titleist", category: "Driver", modelName: "GT2", modelFamily: "GT", modelYear: 2024, specs: { forgiveness: "High", adjustableLoft: true }, variants: loftVariants(["9", "10", "11"]) },
  { manufacturer: "Titleist", category: "Driver", modelName: "GT3", modelFamily: "GT", modelYear: 2024, specs: { adjustableWeight: true, profile: "Tour" }, variants: loftVariants(["8", "9", "10"]) },
  { manufacturer: "Titleist", category: "Driver", modelName: "TSR2", modelFamily: "TSR", modelYear: 2022, variants: loftVariants(["8", "9", "10", "11"]) },
  { manufacturer: "Ping", category: "Driver", modelName: "G430 Max 10K", modelFamily: "G430", modelYear: 2024, specs: { moiGmm2: 10000, forgiveness: "Max" }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Ping", category: "Driver", modelName: "G430 LST", modelFamily: "G430", modelYear: 2023, specs: { spin: "Low" }, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "Cobra", category: "Driver", modelName: "Darkspeed X", modelFamily: "Darkspeed", modelYear: 2024, specs: { forgiveness: "High" }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Cobra", category: "Driver", modelName: "Darkspeed LS", modelFamily: "Darkspeed", modelYear: 2024, specs: { spin: "Low" }, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "Mizuno", category: "Driver", modelName: "ST-Max 230", modelFamily: "ST", modelYear: 2023, variants: loftVariants(["9.5", "10.5", "12"]) },
  { manufacturer: "Srixon", category: "Driver", modelName: "ZX5 Mk II", modelFamily: "ZX", modelYear: 2023, variants: loftVariants(["9.5", "10.5"]) },
  { manufacturer: "PXG", category: "Driver", modelName: "0311 Black Ops", modelFamily: "0311", modelYear: 2024, specs: { adjustableWeight: true }, variants: loftVariants(["9", "10.5"]) },

  // ── Fairway Woods ──────────────────────────────────────────────────────────
  { manufacturer: "TaylorMade", category: "Fairway Wood", modelName: "Qi10 Fairway", modelFamily: "Qi10", modelYear: 2024, variants: loftVariants(["15", "16.5", "18", "21"]) },
  { manufacturer: "Callaway", category: "Fairway Wood", modelName: "Paradym Ai Smoke Max Fairway", modelFamily: "Ai Smoke", modelYear: 2024, variants: loftVariants(["15", "16.5", "18", "21"]) },
  { manufacturer: "Titleist", category: "Fairway Wood", modelName: "GT2 Fairway", modelFamily: "GT", modelYear: 2024, variants: loftVariants(["15", "16.5", "18"]) },
  { manufacturer: "Ping", category: "Fairway Wood", modelName: "G430 Max Fairway", modelFamily: "G430", modelYear: 2023, variants: loftVariants(["15", "18", "21"]) },

  // ── Hybrids ────────────────────────────────────────────────────────────────
  { manufacturer: "TaylorMade", category: "Hybrid", modelName: "Qi10 Rescue", modelFamily: "Qi10", modelYear: 2024, variants: loftVariants(["19", "22", "25"]) },
  { manufacturer: "Callaway", category: "Hybrid", modelName: "Apex 24 Hybrid", modelFamily: "Apex", modelYear: 2024, variants: loftVariants(["18", "20", "23"]) },
  { manufacturer: "Ping", category: "Hybrid", modelName: "G430 Hybrid", modelFamily: "G430", modelYear: 2023, variants: loftVariants(["17", "19", "22", "26"]) },
  { manufacturer: "Titleist", category: "Hybrid", modelName: "TSR2 Hybrid", modelFamily: "TSR", modelYear: 2022, variants: loftVariants(["18", "21", "24"]) },

  // ── Iron Sets ──────────────────────────────────────────────────────────────
  { manufacturer: "TaylorMade", category: "Iron Set", modelName: "P790 (2023)", modelFamily: "P7", modelYear: 2023, aliases: ["P790"], specs: { construction: "Hollow body", setComposition: "4-PW", tungstenWeighting: true }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "TaylorMade", category: "Iron Set", modelName: "P770 (2023)", modelFamily: "P7", modelYear: 2023, specs: { profile: "Players", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "TaylorMade", category: "Iron Set", modelName: "Qi10 Irons", modelFamily: "Qi10", modelYear: 2024, specs: { profile: "Game improvement", setComposition: "5-PW, AW" }, variants: flexRSX.map((f) => ({ name: `5-AW ${f}`, flex: f })) },
  { manufacturer: "Callaway", category: "Iron Set", modelName: "Apex Pro 24", modelFamily: "Apex", modelYear: 2024, specs: { profile: "Players", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Callaway", category: "Iron Set", modelName: "Apex CB 24", modelFamily: "Apex", modelYear: 2024, specs: { construction: "Cavity back", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Titleist", category: "Iron Set", modelName: "T100 (2023)", modelFamily: "T-Series", modelYear: 2023, specs: { profile: "Tour", setComposition: "3-PW" }, variants: flexRSX.map((f) => ({ name: `3-PW ${f}`, flex: f })) },
  { manufacturer: "Titleist", category: "Iron Set", modelName: "T150 (2023)", modelFamily: "T-Series", modelYear: 2023, specs: { profile: "Players", setComposition: "3-PW" }, variants: flexRSX.map((f) => ({ name: `3-PW ${f}`, flex: f })) },
  { manufacturer: "Titleist", category: "Iron Set", modelName: "T200 (2023)", modelFamily: "T-Series", modelYear: 2023, specs: { setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Titleist", category: "Iron Set", modelName: "T350 (2023)", modelFamily: "T-Series", modelYear: 2023, specs: { profile: "Game improvement", setComposition: "5-PW, W" }, variants: flexRSX.map((f) => ({ name: `5-W ${f}`, flex: f })) },
  { manufacturer: "Ping", category: "Iron Set", modelName: "i230", modelFamily: "i-Series", modelYear: 2023, specs: { profile: "Players", setComposition: "3-PW" }, variants: flexRSX.map((f) => ({ name: `3-PW ${f}`, flex: f })) },
  { manufacturer: "Ping", category: "Iron Set", modelName: "Blueprint S", modelFamily: "Blueprint", modelYear: 2024, specs: { profile: "Players distance", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Ping", category: "Iron Set", modelName: "G430 Irons", modelFamily: "G430", modelYear: 2023, specs: { profile: "Game improvement", setComposition: "4-PW, UW" }, variants: flexRSX.map((f) => ({ name: `4-UW ${f}`, flex: f })) },
  { manufacturer: "Mizuno", category: "Iron Set", modelName: "Pro 241", modelFamily: "Pro", modelYear: 2024, specs: { construction: "Muscle back", forged: true, setComposition: "3-PW" }, variants: flexRSX.map((f) => ({ name: `3-PW ${f}`, flex: f })) },
  { manufacturer: "Mizuno", category: "Iron Set", modelName: "Pro 243", modelFamily: "Pro", modelYear: 2024, specs: { forged: true, setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Mizuno", category: "Iron Set", modelName: "JPX 923 Hot Metal", modelFamily: "JPX", modelYear: 2022, specs: { setComposition: "4-PW, GW" }, variants: flexRSX.map((f) => ({ name: `4-GW ${f}`, flex: f })) },
  { manufacturer: "Srixon", category: "Iron Set", modelName: "ZX5 Mk II Irons", modelFamily: "ZX", modelYear: 2023, specs: { setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },

  // ── Wedges ─────────────────────────────────────────────────────────────────
  { manufacturer: "Titleist", category: "Wedge", modelName: "Vokey SM10", modelFamily: "Vokey", modelYear: 2024, specs: { grinds: "F, S, M, K, L, D, T" }, variants: loftVariants(["46", "50", "52", "54", "56", "58", "60", "62"], ["Wedge"]) },
  { manufacturer: "Cleveland", category: "Wedge", modelName: "RTX 6 ZipCore", modelFamily: "RTX", modelYear: 2023, specs: { grinds: "Low, Mid, Full XLow" }, variants: loftVariants(["46", "48", "50", "52", "54", "56", "58", "60"], ["Wedge"]) },
  { manufacturer: "Callaway", category: "Wedge", modelName: "Jaws Raw", modelFamily: "Jaws", modelYear: 2022, variants: loftVariants(["48", "50", "52", "54", "56", "58", "60"], ["Wedge"]) },
  { manufacturer: "TaylorMade", category: "Wedge", modelName: "Milled Grind 4", modelFamily: "Milled Grind", modelYear: 2024, aliases: ["MG4"], variants: loftVariants(["46", "48", "50", "52", "54", "56", "58", "60"], ["Wedge"]) },
  { manufacturer: "Ping", category: "Wedge", modelName: "Glide 4.0", modelFamily: "Glide", modelYear: 2022, variants: loftVariants(["46", "50", "52", "54", "56", "58", "60"], ["Wedge"]) },
  { manufacturer: "Mizuno", category: "Wedge", modelName: "T24", modelFamily: "T-Series", modelYear: 2024, variants: loftVariants(["46", "50", "52", "54", "56", "58", "60", "62"], ["Wedge"]) },

  // ── Putters ────────────────────────────────────────────────────────────────
  { manufacturer: "Scotty Cameron", category: "Putter", modelName: "Special Select Newport 2", modelFamily: "Special Select", modelYear: 2023, specs: { headStyle: "Blade" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Scotty Cameron", category: "Putter", modelName: "Phantom 11", modelFamily: "Phantom", modelYear: 2024, specs: { headStyle: "Mallet" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Odyssey", category: "Putter", modelName: "Ai-ONE Milled Seven", modelFamily: "Ai-ONE", modelYear: 2024, specs: { headStyle: "Mallet", insert: "Ai-milled" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Odyssey", category: "Putter", modelName: "White Hot OG #1", modelFamily: "White Hot OG", modelYear: 2023, specs: { headStyle: "Blade" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "TaylorMade", category: "Putter", modelName: "Spider Tour", modelFamily: "Spider", modelYear: 2023, specs: { headStyle: "Mallet" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Ping", category: "Putter", modelName: "PLD Anser", modelFamily: "PLD", modelYear: 2023, specs: { headStyle: "Blade", milled: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Bettinardi", category: "Putter", modelName: "Studio Stock 8", modelFamily: "Studio Stock", modelYear: 2023, specs: { headStyle: "Mallet", milled: true }, variants: lengthVariants(["33", "34", "35"]) },

  // ── Batch 2: broader brand + 2024–25 model coverage ────────────────────────
  // Drivers
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Qi35", modelFamily: "Qi35", modelYear: 2025, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Qi35 Max", modelFamily: "Qi35", modelYear: 2025, specs: { forgiveness: "Max" }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Qi35 LS", modelFamily: "Qi35", modelYear: 2025, specs: { spin: "Low" }, variants: loftVariants(["8", "9", "10.5"]) },
  { manufacturer: "Callaway", category: "Driver", modelName: "Elyte", modelFamily: "Elyte", modelYear: 2025, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Callaway", category: "Driver", modelName: "Elyte Triple Diamond", modelFamily: "Elyte", modelYear: 2025, specs: { spin: "Low", profile: "Tour" }, variants: loftVariants(["8", "9", "10.5"]) },
  { manufacturer: "Ping", category: "Driver", modelName: "G440 Max", modelFamily: "G440", modelYear: 2025, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Ping", category: "Driver", modelName: "G440 LST", modelFamily: "G440", modelYear: 2025, specs: { spin: "Low" }, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "Cobra", category: "Driver", modelName: "DS-Adapt Max-D", modelFamily: "DS-Adapt", modelYear: 2025, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Cobra", category: "Driver", modelName: "DS-Adapt LS", modelFamily: "DS-Adapt", modelYear: 2025, specs: { spin: "Low" }, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "Titleist", category: "Driver", modelName: "GT4", modelFamily: "GT", modelYear: 2024, specs: { spin: "Low", profile: "Tour" }, variants: loftVariants(["9", "10"]) },
  { manufacturer: "Mizuno", category: "Driver", modelName: "ST-Z 230", modelFamily: "ST", modelYear: 2023, variants: loftVariants(["9.5", "10.5"]) },
  { manufacturer: "Wilson", category: "Driver", modelName: "Dynapwr Carbon", modelFamily: "Dynapwr", modelYear: 2024, variants: loftVariants(["9", "10.5", "13"]) },
  { manufacturer: "Honma", category: "Driver", modelName: "TR20 460", modelFamily: "TR", modelYear: 2023, variants: loftVariants(["9.5", "10.5"]) },
  { manufacturer: "XXIO", category: "Driver", modelName: "XXIO 13", modelFamily: "XXIO", modelYear: 2024, specs: { profile: "Lightweight" }, variants: loftVariants(["9.5", "10.5", "11.5"]) },
  { manufacturer: "Tour Edge", category: "Driver", modelName: "Exotics E724", modelFamily: "Exotics", modelYear: 2024, variants: loftVariants(["9", "10.5"]) },

  // Fairway woods / hybrids
  { manufacturer: "Ping", category: "Fairway Wood", modelName: "G440 Max Fairway", modelFamily: "G440", modelYear: 2025, variants: loftVariants(["15", "18", "21"]) },
  { manufacturer: "TaylorMade", category: "Fairway Wood", modelName: "Qi35 Fairway", modelFamily: "Qi35", modelYear: 2025, variants: loftVariants(["15", "16.5", "18", "21"]) },
  { manufacturer: "Callaway", category: "Fairway Wood", modelName: "Elyte Fairway", modelFamily: "Elyte", modelYear: 2025, variants: loftVariants(["15", "16.5", "18", "21"]) },
  { manufacturer: "Ping", category: "Hybrid", modelName: "G440 Hybrid", modelFamily: "G440", modelYear: 2025, variants: loftVariants(["17", "19", "22", "26"]) },
  { manufacturer: "TaylorMade", category: "Hybrid", modelName: "Qi35 Rescue", modelFamily: "Qi35", modelYear: 2025, variants: loftVariants(["19", "22", "25"]) },
  { manufacturer: "Titleist", category: "Hybrid", modelName: "GT2 Hybrid", modelFamily: "GT", modelYear: 2024, variants: loftVariants(["18", "21", "24"]) },

  // Iron sets
  { manufacturer: "TaylorMade", category: "Iron Set", modelName: "P7MC", modelFamily: "P7", modelYear: 2023, specs: { profile: "Players", setComposition: "3-PW" }, variants: flexRSX.map((f) => ({ name: `3-PW ${f}`, flex: f })) },
  { manufacturer: "TaylorMade", category: "Iron Set", modelName: "P7MB", modelFamily: "P7", modelYear: 2023, specs: { construction: "Muscle back", setComposition: "3-PW" }, variants: flexRSX.map((f) => ({ name: `3-PW ${f}`, flex: f })) },
  { manufacturer: "Callaway", category: "Iron Set", modelName: "Paradym Ai200", modelFamily: "Paradym", modelYear: 2025, specs: { setComposition: "5-PW" }, variants: flexRSX.map((f) => ({ name: `5-PW ${f}`, flex: f })) },
  { manufacturer: "Callaway", category: "Iron Set", modelName: "Paradym Ai300", modelFamily: "Paradym", modelYear: 2025, specs: { profile: "Game improvement", setComposition: "5-PW" }, variants: flexRSX.map((f) => ({ name: `5-PW ${f}`, flex: f })) },
  { manufacturer: "Titleist", category: "Iron Set", modelName: "T250 (2025)", modelFamily: "T-Series", modelYear: 2025, specs: { setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Ping", category: "Iron Set", modelName: "i530", modelFamily: "i-Series", modelYear: 2024, specs: { profile: "Players distance", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Ping", category: "Iron Set", modelName: "Blueprint T", modelFamily: "Blueprint", modelYear: 2024, specs: { construction: "Muscle back", setComposition: "3-PW" }, variants: flexRSX.map((f) => ({ name: `3-PW ${f}`, flex: f })) },
  { manufacturer: "Mizuno", category: "Iron Set", modelName: "Pro 245", modelFamily: "Pro", modelYear: 2024, specs: { setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Mizuno", category: "Iron Set", modelName: "JPX 925 Hot Metal", modelFamily: "JPX", modelYear: 2024, specs: { setComposition: "4-PW, GW" }, variants: flexRSX.map((f) => ({ name: `4-GW ${f}`, flex: f })) },
  { manufacturer: "Srixon", category: "Iron Set", modelName: "ZXi5", modelFamily: "ZX", modelYear: 2025, specs: { setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Srixon", category: "Iron Set", modelName: "ZXi7", modelFamily: "ZX", modelYear: 2025, specs: { profile: "Players", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Wilson", category: "Iron Set", modelName: "Staff Model CB", modelFamily: "Staff Model", modelYear: 2023, specs: { construction: "Cavity back", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Ben Hogan", category: "Iron Set", modelName: "Icon", modelFamily: "Icon", modelYear: 2023, specs: { profile: "Players", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Honma", category: "Iron Set", modelName: "TW757 P", modelFamily: "TW", modelYear: 2023, specs: { setComposition: "5-PW" }, variants: flexRSX.map((f) => ({ name: `5-PW ${f}`, flex: f })) },
  { manufacturer: "Takomo", category: "Iron Set", modelName: "201", modelFamily: "Takomo", modelYear: 2023, specs: { profile: "Players", setComposition: "4-PW", directToConsumer: true }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Sub 70", category: "Iron Set", modelName: "699 Pro", modelFamily: "699", modelYear: 2023, specs: { setComposition: "4-PW", directToConsumer: true }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Miura", category: "Iron Set", modelName: "MB-101", modelFamily: "MB", modelYear: 2022, specs: { construction: "Muscle back", forged: true, setComposition: "3-PW" }, variants: flexRSX.map((f) => ({ name: `3-PW ${f}`, flex: f })) },

  // Utility / driving irons
  { manufacturer: "Titleist", category: "Utility Iron", modelName: "U505 (2023)", modelFamily: "U-Series", modelYear: 2023, variants: loftVariants(["18", "20", "23"]) },
  { manufacturer: "Ping", category: "Utility Iron", modelName: "iCrossover", modelFamily: "i-Series", modelYear: 2024, variants: loftVariants(["18", "20", "22"]) },
  { manufacturer: "TaylorMade", category: "Utility Iron", modelName: "P·UDI", modelFamily: "P7", modelYear: 2024, variants: loftVariants(["17", "19", "21"]) },

  // Wedges
  { manufacturer: "Cleveland", category: "Wedge", modelName: "RTX 6 Full-Face", modelFamily: "RTX", modelYear: 2023, variants: loftVariants(["54", "56", "58", "60", "64"], ["Wedge"]) },
  { manufacturer: "Cleveland", category: "Wedge", modelName: "CBX4 ZipCore", modelFamily: "CBX", modelYear: 2024, variants: loftVariants(["48", "50", "52", "54", "56", "58", "60"], ["Wedge"]) },
  { manufacturer: "Callaway", category: "Wedge", modelName: "Opus", modelFamily: "Opus", modelYear: 2024, variants: loftVariants(["48", "50", "52", "54", "56", "58", "60"], ["Wedge"]) },
  { manufacturer: "TaylorMade", category: "Wedge", modelName: "Hi-Toe 4", modelFamily: "Hi-Toe", modelYear: 2024, variants: loftVariants(["50", "52", "54", "56", "58", "60"], ["Wedge"]) },
  { manufacturer: "Ping", category: "Wedge", modelName: "s159", modelFamily: "s-Series", modelYear: 2024, variants: loftVariants(["46", "50", "52", "54", "56", "58", "60"], ["Wedge"]) },
  { manufacturer: "Cobra", category: "Wedge", modelName: "Snakebite", modelFamily: "Snakebite", modelYear: 2023, variants: loftVariants(["48", "52", "54", "56", "58", "60"], ["Wedge"]) },
  { manufacturer: "Titleist", category: "Wedge", modelName: "Vokey SM9", modelFamily: "Vokey", modelYear: 2021, variants: loftVariants(["46", "50", "52", "54", "56", "58", "60"], ["Wedge"]) },

  // Putters
  { manufacturer: "L.A.B. Golf", category: "Putter", modelName: "DF3", modelFamily: "DF", modelYear: 2024, specs: { headStyle: "Mallet", torqueBalanced: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "L.A.B. Golf", category: "Putter", modelName: "Mezz.1 Max", modelFamily: "Mezz", modelYear: 2023, specs: { headStyle: "Mallet", torqueBalanced: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "L.A.B. Golf", category: "Putter", modelName: "Link.1", modelFamily: "Link", modelYear: 2024, specs: { headStyle: "Blade", torqueBalanced: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Odyssey", category: "Putter", modelName: "Ai-ONE Rossie", modelFamily: "Ai-ONE", modelYear: 2024, specs: { headStyle: "Mallet" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Odyssey", category: "Putter", modelName: "Tri-Hot 5K Rossie", modelFamily: "Tri-Hot 5K", modelYear: 2023, specs: { headStyle: "Mallet" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Evnroll", category: "Putter", modelName: "ER2", modelFamily: "ER", modelYear: 2023, specs: { headStyle: "Blade", milled: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "TaylorMade", category: "Putter", modelName: "Spider Tour X", modelFamily: "Spider", modelYear: 2024, specs: { headStyle: "Mallet" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "TaylorMade", category: "Putter", modelName: "TP Reserve B13", modelFamily: "TP Reserve", modelYear: 2023, specs: { headStyle: "Mallet", milled: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Scotty Cameron", category: "Putter", modelName: "Super Select Newport 2", modelFamily: "Super Select", modelYear: 2023, specs: { headStyle: "Blade", milled: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Scotty Cameron", category: "Putter", modelName: "Phantom 5.5", modelFamily: "Phantom", modelYear: 2024, specs: { headStyle: "Mallet", milled: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Ping", category: "Putter", modelName: "PLD Milled DS72", modelFamily: "PLD", modelYear: 2023, specs: { headStyle: "Mallet", milled: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Bettinardi", category: "Putter", modelName: "Queen B 6", modelFamily: "Queen B", modelYear: 2024, specs: { headStyle: "Blade", milled: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Wilson", category: "Putter", modelName: "Infinite Buckhorn", modelFamily: "Infinite", modelYear: 2023, specs: { headStyle: "Mallet" }, variants: lengthVariants(["34", "35"]) },

  // ── Batch 3: 2026 model-year releases (+ 2025 models previously missed) ────
  // Drivers — 2026
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Qi4D", modelFamily: "Qi4D", modelYear: 2026, specs: { face: "5th-gen carbon composite", adjustableLoft: true }, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Qi4D LS", modelFamily: "Qi4D", modelYear: 2026, specs: { spin: "Low", adjustableLoft: true }, variants: loftVariants(["8", "9", "10.5"]) },
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Qi4D Max", modelFamily: "Qi4D", modelYear: 2026, specs: { forgiveness: "Max", adjustableLoft: true }, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "TaylorMade", category: "Driver", modelName: "Qi4D Max Lite", modelFamily: "Qi4D", modelYear: 2026, specs: { profile: "Lightweight", drawBias: true }, variants: loftVariants(["10.5", "12"]) },
  { manufacturer: "Callaway", category: "Driver", modelName: "Quantum Max", modelFamily: "Quantum", modelYear: 2026, specs: { face: "Tri-Force Face", forgiveness: "High" }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Callaway", category: "Driver", modelName: "Quantum Max D", modelFamily: "Quantum", modelYear: 2026, specs: { drawBias: true }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Callaway", category: "Driver", modelName: "Quantum Triple Diamond", modelFamily: "Quantum", modelYear: 2026, aliases: ["Quantum TD"], specs: { spin: "Low", profile: "Tour" }, variants: loftVariants(["8", "9", "10.5"]) },
  { manufacturer: "Callaway", category: "Driver", modelName: "Quantum Triple Diamond Max", modelFamily: "Quantum", modelYear: 2026, specs: { profile: "Tour" }, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "Callaway", category: "Driver", modelName: "Quantum Max Fast", modelFamily: "Quantum", modelYear: 2026, specs: { profile: "Lightweight" }, variants: loftVariants(["10.5", "12"]) },
  { manufacturer: "Titleist", category: "Driver", modelName: "GTS2", modelFamily: "GTS", modelYear: 2026, specs: { forgiveness: "High", adjustableLoft: true }, variants: loftVariants(["8", "9", "10", "11"]) },
  { manufacturer: "Titleist", category: "Driver", modelName: "GTS3", modelFamily: "GTS", modelYear: 2026, specs: { adjustableWeight: true, profile: "Tour" }, variants: loftVariants(["8", "9", "10", "11"]) },
  { manufacturer: "Titleist", category: "Driver", modelName: "GTS4", modelFamily: "GTS", modelYear: 2026, specs: { spin: "Low", profile: "Tour" }, variants: loftVariants(["8", "9", "10"]) },
  { manufacturer: "Ping", category: "Driver", modelName: "G440 K", modelFamily: "G440", modelYear: 2026, specs: { forgiveness: "Max", adjustableWeight: true }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Cobra", category: "Driver", modelName: "OPTM LS", modelFamily: "OPTM", modelYear: 2026, specs: { spin: "Low" }, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "Cobra", category: "Driver", modelName: "OPTM X", modelFamily: "OPTM", modelYear: 2026, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "Cobra", category: "Driver", modelName: "OPTM Max-K", modelFamily: "OPTM", modelYear: 2026, specs: { forgiveness: "Max" }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Cobra", category: "Driver", modelName: "OPTM Max-D", modelFamily: "OPTM", modelYear: 2026, specs: { drawBias: true }, variants: loftVariants(["10.5", "12"]) },
  { manufacturer: "Mizuno", category: "Driver", modelName: "JPX One", modelFamily: "JPX One", modelYear: 2026, specs: { face: "NanoAlloy", adjustableLoft: true }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Mizuno", category: "Driver", modelName: "JPX One Select", modelFamily: "JPX One", modelYear: 2026, specs: { profile: "Tour" }, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "Srixon", category: "Driver", modelName: "ZXi RKT", modelFamily: "ZXi", modelYear: 2026, specs: { adjustableWeight: true, headSizeCc: 460 }, variants: loftVariants(["8", "9", "10.5"]) },
  { manufacturer: "Srixon", category: "Driver", modelName: "ZXi RKT LS", modelFamily: "ZXi", modelYear: 2026, specs: { spin: "Low", profile: "Tour" }, variants: loftVariants(["8", "9", "10.5"]) },
  { manufacturer: "Srixon", category: "Driver", modelName: "ZXi RKT Max", modelFamily: "ZXi", modelYear: 2026, specs: { forgiveness: "Max" }, variants: loftVariants(["8", "9", "10.5", "12"]) },
  { manufacturer: "PXG", category: "Driver", modelName: "Lightning Tour", modelFamily: "Lightning", modelYear: 2026, specs: { profile: "Tour", adjustableWeight: true } },
  { manufacturer: "PXG", category: "Driver", modelName: "Lightning Tour Mid", modelFamily: "Lightning", modelYear: 2026, specs: { adjustableWeight: true } },
  { manufacturer: "PXG", category: "Driver", modelName: "Lightning Max-10k+", modelFamily: "Lightning", modelYear: 2026, specs: { forgiveness: "Max", moiGmm2: 10000 } },
  { manufacturer: "PXG", category: "Driver", modelName: "Lightning Max Lite", modelFamily: "Lightning", modelYear: 2026, specs: { profile: "Lightweight" } },

  // Drivers — 2025 (previously missing from the catalogue)
  { manufacturer: "Srixon", category: "Driver", modelName: "ZXi", modelFamily: "ZXi", modelYear: 2025, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "Srixon", category: "Driver", modelName: "ZXi LS", modelFamily: "ZXi", modelYear: 2025, specs: { spin: "Low" }, variants: loftVariants(["8", "9", "10.5"]) },
  { manufacturer: "Srixon", category: "Driver", modelName: "ZXi MAX", modelFamily: "ZXi", modelYear: 2025, specs: { forgiveness: "High" }, variants: loftVariants(["9", "10.5", "12"]) },

  // Fairway woods — 2026
  { manufacturer: "TaylorMade", category: "Fairway Wood", modelName: "Qi4D Fairway", modelFamily: "Qi4D", modelYear: 2026, variants: loftVariants(["15", "16.5", "18", "21", "24"]) },
  { manufacturer: "Callaway", category: "Fairway Wood", modelName: "Quantum Max Fairway", modelFamily: "Quantum", modelYear: 2026, variants: loftVariants(["15", "16.5", "18", "21", "24", "27"]) },
  { manufacturer: "Callaway", category: "Fairway Wood", modelName: "Quantum Triple Diamond Fairway", modelFamily: "Quantum", modelYear: 2026, specs: { profile: "Tour" }, variants: loftVariants(["15", "18", "21"]) },
  { manufacturer: "Titleist", category: "Fairway Wood", modelName: "GTS2 Fairway", modelFamily: "GTS", modelYear: 2026, specs: { adjustableWeight: true }, variants: loftVariants(["13.5", "15", "16.5", "18", "21"]) },
  { manufacturer: "Titleist", category: "Fairway Wood", modelName: "GTS3 Fairway", modelFamily: "GTS", modelYear: 2026, specs: { profile: "Tour" }, variants: loftVariants(["15", "16.5", "18", "21"]) },
  { manufacturer: "Mizuno", category: "Fairway Wood", modelName: "JPX One Fairway", modelFamily: "JPX One", modelYear: 2026, specs: { adjustableLoft: true }, variants: loftVariants(["15", "18", "21", "24"]) },

  // Hybrids — 2026
  { manufacturer: "TaylorMade", category: "Hybrid", modelName: "Qi4D Rescue", modelFamily: "Qi4D", modelYear: 2026, variants: loftVariants(["17", "19", "22", "25"]) },
  { manufacturer: "Mizuno", category: "Hybrid", modelName: "JPX One Hybrid", modelFamily: "JPX One", modelYear: 2026, specs: { adjustableLoft: true }, variants: loftVariants(["19", "22", "25", "28"]) },
  { manufacturer: "Callaway", category: "Hybrid", modelName: "Quantum Max Hybrid", modelFamily: "Quantum", modelYear: 2026, variants: loftVariants(["21", "24"]) },

  // Iron sets — 2026
  { manufacturer: "TaylorMade", category: "Iron Set", modelName: "Qi Max", modelFamily: "Qi", modelYear: 2026, specs: { profile: "Game improvement", setComposition: "4-PW, AW, SW, LW" }, variants: flexRSX.map((f) => ({ name: `4-LW ${f}`, flex: f })) },
  { manufacturer: "TaylorMade", category: "Iron Set", modelName: "Qi Max HL", modelFamily: "Qi", modelYear: 2026, specs: { profile: "Super game improvement" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "Ping", category: "Iron Set", modelName: "i540", modelFamily: "i-Series", modelYear: 2026, specs: { profile: "Players distance", forged: true, setComposition: "4-9, PW, UW" }, variants: flexRSX.map((f) => ({ name: `4-UW ${f}`, flex: f })) },
  { manufacturer: "Ping", category: "Iron Set", modelName: "G740", modelFamily: "G-Series", modelYear: 2026, specs: { profile: "Super game improvement", setComposition: "5-9, PW, UW, 50°, 56°" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "Mizuno", category: "Iron Set", modelName: "Pro M-13", modelFamily: "Pro", modelYear: 2026, specs: { forged: true, profile: "Players", setComposition: "4-PW, GW" }, variants: flexRSX.map((f) => ({ name: `4-GW ${f}`, flex: f })) },
  { manufacturer: "Mizuno", category: "Iron Set", modelName: "Pro M-15", modelFamily: "Pro", modelYear: 2026, specs: { forged: true, construction: "Hollow body", setComposition: "4-PW, GW" }, variants: flexRSX.map((f) => ({ name: `4-GW ${f}`, flex: f })) },
  { manufacturer: "Srixon", category: "Iron Set", modelName: "ZXiR", modelFamily: "ZXi", modelYear: 2026, specs: { construction: "Cast", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Srixon", category: "Iron Set", modelName: "ZXiR HL", modelFamily: "ZXi", modelYear: 2026, specs: { profile: "High launch", setComposition: "5-PW" }, variants: flexRSX.map((f) => ({ name: `5-PW ${f}`, flex: f })) },
  { manufacturer: "Cobra", category: "Iron Set", modelName: "KING", modelFamily: "KING", modelYear: 2026, specs: { construction: "3D-printed medallion" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "Cobra", category: "Iron Set", modelName: "KING MAX", modelFamily: "KING", modelYear: 2026, specs: { profile: "Game improvement", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Callaway", category: "Iron Set", modelName: "Quantum Max", modelFamily: "Quantum", modelYear: 2026, specs: { setComposition: "5-PW" }, variants: flexRSX.map((f) => ({ name: `5-PW ${f}`, flex: f })) },
  { manufacturer: "Callaway", category: "Iron Set", modelName: "Quantum Max OS", modelFamily: "Quantum", modelYear: 2026, specs: { profile: "Game improvement" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "Callaway", category: "Iron Set", modelName: "Quantum Max Fast", modelFamily: "Quantum", modelYear: 2026, specs: { profile: "Lightweight" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "PXG", category: "Iron Set", modelName: "GEN8 T", modelFamily: "GEN8", modelYear: 2026, specs: { profile: "Tour" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "PXG", category: "Iron Set", modelName: "GEN8 P", modelFamily: "GEN8", modelYear: 2026, specs: { profile: "Players" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "PXG", category: "Iron Set", modelName: "GEN8 XP", modelFamily: "GEN8", modelYear: 2026, specs: { profile: "Game improvement" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "Wilson", category: "Iron Set", modelName: "Staff Model Blade", modelFamily: "Staff Model", modelYear: 2026, specs: { construction: "Muscle back", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Wilson", category: "Iron Set", modelName: "Staff Model CB (2026)", modelFamily: "Staff Model", modelYear: 2026, specs: { construction: "Cavity back", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },
  { manufacturer: "Wilson", category: "Iron Set", modelName: "Staff Model XB", modelFamily: "Staff Model", modelYear: 2026, specs: { construction: "Hollow body", setComposition: "4-PW" }, variants: flexRSX.map((f) => ({ name: `4-PW ${f}`, flex: f })) },

  // Wedges
  { manufacturer: "Ping", category: "Wedge", modelName: "s259", modelFamily: "s-Series", modelYear: 2026, specs: { grinds: "S, H, B, T, W, E", grooves: "MicroMax" }, variants: loftVariants(["46", "50", "52", "54", "56", "58", "60", "62"], ["Wedge"]) },
  { manufacturer: "Cleveland", category: "Wedge", modelName: "RTZ", modelFamily: "RTZ", modelYear: 2025, specs: { material: "Z-Alloy steel" }, variants: loftVariants(["46", "48", "50", "52", "54", "56", "58", "60", "62", "64"], ["Wedge"]) },
  { manufacturer: "Cleveland", category: "Wedge", modelName: "RTZ 2", modelFamily: "RTZ", modelYear: 2026, variants: loftVariants(["46", "48", "50", "52", "54", "56", "58", "60", "62", "64"], ["Wedge"]) },

  // Putters
  { manufacturer: "TaylorMade", category: "Putter", modelName: "Spider Tour F", modelFamily: "Spider", modelYear: 2026, specs: { headStyle: "Mallet" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Odyssey", category: "Putter", modelName: "Ai-ONE Square 2 Square #7", modelFamily: "Ai-ONE", modelYear: 2025, specs: { headStyle: "Mallet", zeroTorque: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Odyssey", category: "Putter", modelName: "Ai-ONE Square 2 Square Jailbird", modelFamily: "Ai-ONE", modelYear: 2025, specs: { headStyle: "Mallet", zeroTorque: true }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Odyssey", category: "Putter", modelName: "Ai-ONE Square 2 Square Double Wide", modelFamily: "Ai-ONE", modelYear: 2025, specs: { headStyle: "Mallet", zeroTorque: true }, variants: lengthVariants(["33", "34", "35"]) },

  // ── Catalogue refresh (Nov 2026) ─────────────────────────────────────────
  // Drivers
  { manufacturer: "Cobra", category: "Driver", modelName: "DS-Adapt X", modelFamily: "DS-Adapt", modelYear: 2025, specs: { adjustableLoft: true }, variants: loftVariants(["9", "10.5"]) },
  { manufacturer: "Cobra", category: "Driver", modelName: "DS-Adapt Max-K", modelFamily: "DS-Adapt", modelYear: 2025, specs: { forgiveness: "Max", adjustableLoft: true }, variants: loftVariants(["9", "10.5", "12"]) },
  { manufacturer: "Tour Edge", category: "Driver", modelName: "Exotics E725", modelFamily: "Exotics", modelYear: 2025, specs: { headSizeCc: 460, moiGmm2: 10000, forgiveness: "Max" }, variants: loftVariants(["9", "10.5", "12"]) },

  // Iron sets
  { manufacturer: "Titleist", category: "Iron Set", modelName: "T100 (2025)", modelFamily: "T-Series", modelYear: 2025, specs: { profile: "Players", forged: true }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "Titleist", category: "Iron Set", modelName: "T150 (2025)", modelFamily: "T-Series", modelYear: 2025, specs: { profile: "Players" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "Titleist", category: "Iron Set", modelName: "T350 (2025)", modelFamily: "T-Series", modelYear: 2025, specs: { profile: "Game improvement" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "TaylorMade", category: "Iron Set", modelName: "P790 (2025)", modelFamily: "P·790", modelYear: 2025, specs: { profile: "Players distance", construction: "Hollow body", setComposition: "4-PW, AW" }, variants: flexRSX.map((f) => ({ name: `4-AW ${f}`, flex: f })) },
  { manufacturer: "Callaway", category: "Iron Set", modelName: "Apex Ai200", modelFamily: "Apex", modelYear: 2024, specs: { profile: "Players distance" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },
  { manufacturer: "Callaway", category: "Iron Set", modelName: "Apex Ai300", modelFamily: "Apex", modelYear: 2024, specs: { profile: "Game improvement" }, variants: flexRSX.map((f) => ({ name: `Set ${f}`, flex: f })) },

  // Wedges
  { manufacturer: "Titleist", category: "Wedge", modelName: "Vokey SM11", modelFamily: "Vokey SM", modelYear: 2026, variants: loftVariants(["44", "46", "48", "50", "52", "54", "56", "58", "60"], ["Wedge"]) },

  // Putters
  { manufacturer: "Scotty Cameron", category: "Putter", modelName: "Studio Style Newport 2", modelFamily: "Studio Style", modelYear: 2025, specs: { headStyle: "Blade", insert: "Studio Carbon Steel" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Scotty Cameron", category: "Putter", modelName: "Studio Style Fastback 1.5", modelFamily: "Studio Style", modelYear: 2025, specs: { headStyle: "Mid-mallet", insert: "Studio Carbon Steel" }, variants: lengthVariants(["33", "34", "35"]) },
  { manufacturer: "Scotty Cameron", category: "Putter", modelName: "Studio Style Catalina", modelFamily: "Studio Style", modelYear: 2025, specs: { headStyle: "Mid-mallet", insert: "Studio Carbon Steel" }, variants: lengthVariants(["33", "34", "35"]) },
];

// ── persistence ────────────────────────────────────────────────────────────────

/**
 * Version-gated seed. Bump GOLF_CLUBS_SEED_VERSION whenever SEED_CLUBS grows and
 * the expanded catalogue ships on the next deploy — upserting by naturalKey, so
 * existing rows are preserved and new models are added (never wipes). Skips once
 * the workspace is already at the current version.
 */
export const GOLF_CLUBS_SEED_VERSION = 4;

export async function seedGolfClubs(workspaceId: string): Promise<number> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { golfClubSeedVersion: true },
  });
  if (ws && ws.golfClubSeedVersion >= GOLF_CLUBS_SEED_VERSION) return 0;

  let written = 0;
  for (const club of SEED_CLUBS) {
    await prisma.golfClub.upsert({
      where: { workspaceId_naturalKey: { workspaceId, naturalKey: naturalKeyFor(club) } },
      create: buildClubData(workspaceId, club),
      update: {},
    });
    written++;
  }
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { golfClubSeedVersion: GOLF_CLUBS_SEED_VERSION },
  });
  return written;
}

function buildClubData(workspaceId: string, club: GolfClubInput): Prisma.GolfClubUncheckedCreateInput {
  return {
    workspaceId,
    manufacturer: club.manufacturer,
    category: club.category,
    modelName: club.modelName,
    modelFamily: club.modelFamily ?? null,
    modelYear: club.modelYear ?? null,
    status: club.status ?? "active",
    naturalKey: naturalKeyFor(club),
    aliases: club.aliases ?? [],
    imageUrls: club.imageUrls ?? [],
    specs: (club.specs ?? {}) as Prisma.InputJsonValue,
    variants: (club.variants ?? []) as unknown as Prisma.InputJsonValue,
  };
}

export interface GolfClubFilters {
  manufacturer?: string;
  category?: string;
  year?: number;
  q?: string;
}

export async function listGolfClubs(
  workspaceId: string,
  filters: GolfClubFilters = {},
): Promise<GolfClubDTO[]> {
  const where: Prisma.GolfClubWhereInput = { workspaceId };
  if (filters.manufacturer) where.manufacturer = { equals: filters.manufacturer, mode: "insensitive" };
  if (filters.category) where.category = { equals: filters.category, mode: "insensitive" };
  if (typeof filters.year === "number") where.modelYear = filters.year;
  if (filters.q) {
    where.OR = [
      { modelName: { contains: filters.q, mode: "insensitive" } },
      { modelFamily: { contains: filters.q, mode: "insensitive" } },
      { manufacturer: { contains: filters.q, mode: "insensitive" } },
    ];
  }

  const rows = await prisma.golfClub.findMany({
    where,
    orderBy: [{ manufacturer: "asc" }, { category: "asc" }, { modelName: "asc" }],
  });

  return rows.map((r) => ({
    id: r.id,
    manufacturer: r.manufacturer,
    category: r.category,
    modelName: r.modelName,
    modelFamily: r.modelFamily,
    modelYear: r.modelYear,
    status: r.status,
    naturalKey: r.naturalKey,
    aliases: r.aliases,
    imageUrls: r.imageUrls,
    specifications: (r.specs as Record<string, unknown>) ?? {},
    variants: (r.variants as unknown as GolfClubVariant[]) ?? [],
  }));
}

// ── exporters (mirror the gitwork-golf-data repo's CSV / OpenAPI outputs) ───────

// One CSV rule for every export: quoted on " , \n \r, and formula-looking text neutralised (§430).

/** Flat CSV — one row per model (matches the repo's example equipment columns). */
export function clubsToCsv(rows: GolfClubDTO[]): string {
  const header = [
    "manufacturer",
    "category",
    "model_name",
    "model_family",
    "model_year",
    "status",
    "aliases",
    "variants",
    "specifications",
    "image_urls",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    const specs = Object.entries(r.specifications)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    const variants = r.variants
      .map((v) => [v.name, v.loft, v.flex, v.handedness].filter(Boolean).join(" "))
      .join(" | ");
    lines.push(
      [
        r.manufacturer,
        r.category,
        r.modelName,
        r.modelFamily ?? "",
        r.modelYear != null ? String(r.modelYear) : "",
        r.status,
        r.aliases.join(" | "),
        variants,
        specs,
        r.imageUrls.join(" | "),
      ]
        .map((c) => csvCell(c))
        .join(","),
    );
  }
  return lines.join("\n");
}

/** Minimal OpenAPI 3.1 spec for the clubs export — hand to devs as the contract. */
export function buildClubsOpenApi(baseUrl: string): Record<string, unknown> {
  return {
    openapi: "3.1.0",
    info: {
      title: "Gitwork Golf Data — Clubs API",
      version: "1.0.0",
      description:
        "Canonical golf equipment (clubs) dataset. All requests require an `Authorization: Bearer <API_KEY>` header.",
    },
    servers: [{ url: baseUrl }],
    paths: {
      "/api/golf/clubs": {
        get: {
          summary: "List golf clubs",
          parameters: [
            { name: "manufacturer", in: "query", schema: { type: "string" }, description: "Filter by manufacturer (exact, case-insensitive)." },
            { name: "category", in: "query", schema: { type: "string" }, description: "Driver · Fairway Wood · Hybrid · Iron Set · Wedge · Putter." },
            { name: "year", in: "query", schema: { type: "integer" }, description: "Filter by model year." },
            { name: "q", in: "query", schema: { type: "string" }, description: "Search model / family / manufacturer." },
            { name: "format", in: "query", schema: { type: "string", enum: ["json", "csv"] }, description: "Response format (default json)." },
          ],
          responses: {
            "200": {
              description: "Clubs dataset",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ClubList" },
                },
                "text/csv": { schema: { type: "string" } },
              },
            },
            "401": { description: "Missing or invalid API key" },
          },
        },
      },
      "/api/golf/clubs/openapi": {
        get: { summary: "This OpenAPI document", responses: { "200": { description: "OpenAPI spec" } } },
      },
    },
    components: {
      schemas: {
        Variant: {
          type: "object",
          properties: {
            name: { type: "string" },
            loft: { type: "string", nullable: true },
            flex: { type: "string", nullable: true },
            handedness: { type: "string", nullable: true },
            sku: { type: "string", nullable: true },
          },
        },
        Club: {
          type: "object",
          properties: {
            id: { type: "string" },
            manufacturer: { type: "string" },
            category: { type: "string" },
            modelName: { type: "string" },
            modelFamily: { type: "string", nullable: true },
            modelYear: { type: "integer", nullable: true },
            status: { type: "string" },
            naturalKey: { type: "string" },
            aliases: { type: "array", items: { type: "string" } },
            imageUrls: { type: "array", items: { type: "string" } },
            specifications: { type: "object", additionalProperties: true },
            variants: { type: "array", items: { $ref: "#/components/schemas/Variant" } },
          },
        },
        ClubList: {
          type: "object",
          properties: {
            count: { type: "integer" },
            clubs: { type: "array", items: { $ref: "#/components/schemas/Club" } },
          },
        },
      },
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer" },
      },
    },
    security: [{ bearerAuth: [] }],
  };
}

/** Count of clubs for a workspace (used by the Golf Data console's Equipment domain). */
export async function countGolfClubs(workspaceId: string): Promise<{
  total: number;
  byCategory: Record<string, number>;
  manufacturers: number;
}> {
  const rows = await prisma.golfClub.findMany({
    where: { workspaceId },
    select: { category: true, manufacturer: true },
  });
  const byCategory: Record<string, number> = {};
  const mfrs = new Set<string>();
  for (const r of rows) {
    byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
    mfrs.add(r.manufacturer);
  }
  return { total: rows.length, byCategory, manufacturers: mfrs.size };
}
