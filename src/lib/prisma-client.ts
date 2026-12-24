import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "@prisma/client";

/**
 * Makes a database client. Prisma 7 connects through a driver (`pg`) rather than its own engine,
 * so every client needs one: use this instead of `new PrismaClient()` (§495).
 *
 * `pg`'s own defaults are wrong for us: it waits for ever for a connection, and throws an idle one
 * away after ten seconds. These are what Prisma 6 did.
 */
export function createPrismaClient(url: string | undefined = process.env.DATABASE_URL, options: Omit<Prisma.PrismaClientOptions, "adapter" | "accelerateUrl"> = {}) {
  const adapter = new PrismaPg({ connectionString: url, max: 15, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 300_000 });
  return new PrismaClient({ ...options, adapter });
}
