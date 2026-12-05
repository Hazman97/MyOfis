import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { drizzle, type BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as schema from "./schema.ts";

export type Db = BunSQLiteDatabase<typeof schema>;

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "drizzle");

export function openDb(path: string): { db: Db; sqlite: Database } {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path, { create: true, strict: true });
  // busy_timeout first: on a PM2 restart the old hub can still hold the file (WAL recovery) and the new one
  // crashed with SQLITE_BUSY_RECOVERY on the WAL pragma (2026-12-05). Retry for up to ~15 s, then give up.
  sqlite.exec("PRAGMA busy_timeout = 5000;");
  for (let attempt = 1; ; attempt++) {
    try {
      sqlite.exec("PRAGMA journal_mode = WAL;");
      break;
    } catch (err) {
      const code = (err as { code?: string }).code ?? "";
      if (!code.startsWith("SQLITE_BUSY") || attempt >= 15) throw err;
      Bun.sleepSync(1000);
    }
  }
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db, sqlite };
}

export { schema };
