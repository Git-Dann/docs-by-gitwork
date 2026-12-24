/**
 * Writes src/generated/schema-models.ts whenever `prisma generate` runs (§495): every model's
 * fields, and which are ids and relations.
 *
 * Exporting or deleting a business works out what belongs to it from the schema
 * (src/server/platform/workspace-scope.ts). Prisma 6's client carried that at runtime; Prisma 7's
 * leaves out ids and relations, so a business's comments and replies were quietly missed.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import helper from "@prisma/generator-helper";

helper.generatorHandler({
  onManifest: () => ({ prettyName: "schema models", defaultOutput: "../src/generated/schema-models.ts" }),
  async onGenerate({ generator, dmmf }) {
    const models = dmmf.datamodel.models.map((m) => ({
      name: m.name,
      fields: m.fields.map((f) => ({
        name: f.name,
        kind: f.kind,
        type: f.type,
        isRequired: f.isRequired,
        isId: f.isId,
        ...(f.relationOnDelete ? { relationOnDelete: f.relationOnDelete } : {}),
        ...(f.relationFromFields?.length ? { relationFromFields: [...f.relationFromFields] } : {}),
      })),
    }));
    const out = generator.output.value;
    await mkdir(dirname(out), { recursive: true });
    // Parsed from a string: a literal this size would cost TypeScript a lot of memory to infer.
    await writeFile(
      out,
      `// Written by \`prisma generate\` (prisma/schema-models.mjs). Don't edit.

export interface SchemaField {
  name: string;
  kind: string;
  type: string;
  isRequired: boolean;
  isId: boolean;
  /** The columns this relation is held through. Absent on the other side of it. */
  relationFromFields?: string[];
  relationOnDelete?: string;
}

export interface SchemaModel {
  name: string;
  fields: SchemaField[];
}

export const SCHEMA_MODELS: readonly SchemaModel[] = JSON.parse(${JSON.stringify(JSON.stringify(models))});
`,
    );
  },
});
