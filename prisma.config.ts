/**
 * What Prisma's own commands (`generate`, `db push`, `studio`, `db seed`) need to know (§495).
 * The app doesn't read this: it connects through src/lib/prisma-client.ts.
 *
 * ⚠️ No imports from packages. The deploy runs `npx prisma db push` inside the app image, which
 * has neither the prisma package nor dotenv, so an import here would stop every deploy.
 */

// Prisma 7 no longer reads .env by itself. In production Docker has already set these.
try {
  process.loadEnvFile();
} catch {
  // No .env: CI, Docker and anyone who exports the variables.
}

const config = {
  schema: "prisma/schema.prisma",
  migrations: { seed: "tsx prisma/seed.ts" },
  // Empty is fine for `generate`, which needs no database; anything that connects says so itself.
  datasource: { url: process.env.DIRECT_URL || process.env.DATABASE_URL || "" },
};

export default config;
