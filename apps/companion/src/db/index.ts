import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type CompanionDatabase = NodePgDatabase<typeof schema>;

let pool: Pool | null = null;
let dbInstance: CompanionDatabase | null = null;

export function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error(
        "DATABASE_URL is required to connect to PostgreSQL for vpn_sessions."
      );
    }
    pool = new Pool({ connectionString });
  }
  return pool;
}

export function getDb(): CompanionDatabase {
  if (!dbInstance) {
    dbInstance = drizzle(getPool(), { schema });
  }
  return dbInstance;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    dbInstance = null;
  }
}
