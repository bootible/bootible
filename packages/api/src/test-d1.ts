import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { D1Database } from "@cloudflare/workers-types";
import type { D1Like, D1StmtLike } from "./db";

// Thin adapter so the real D1 data-access runs against an in-memory SQLite,
// exercising the actual migration SQL + queries.
export function d1(sqlite: DatabaseSync): D1Like {
  return {
    prepare(query) {
      const stmt = sqlite.prepare(query);
      let bound: unknown[] = [];
      const api: ReturnType<D1Like["prepare"]> = {
        bind(...values) {
          bound = values;
          return api;
        },
        async all<T>() {
          return { results: stmt.all(...(bound as never[])).map((r) => ({ ...r })) as T[] };
        },
        async run() {
          const { changes } = stmt.run(...(bound as never[]));
          return { meta: { changes: Number(changes) } };
        },
        async first<T>() {
          const r = stmt.get(...(bound as never[]));
          return (r ? { ...r } : null) as T | null;
        },
      };
      return api;
    },
  };
}

const migrations = join(dirname(fileURLToPath(import.meta.url)), "../migrations");

/** An in-memory database with the named migration files (relative to packages/api/migrations) applied. */
export function freshDb(...files: string[]): D1Like {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of files) sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  return d1(sqlite);
}

/**
 * better-auth only starts on a database that has batch, exec and prepare, and its
 * queries read `meta` off every result. This adds those to the in-memory database.
 * It never reaches a transaction (batch, exec) in these tests, so they fail loudly.
 */
export function withAuthShape(db: D1Like): D1Database {
  const unsupported = async () => {
    throw new Error("better-auth used a D1 call this fake does not have");
  };
  const wrap = (stmt: D1StmtLike): unknown => ({
    bind: (...values: unknown[]) => wrap(stmt.bind(...values)),
    all: async () => ({ ...(await stmt.all()), meta: { changes: 0 } }),
    first: () => stmt.first(),
    run: () => stmt.run(),
  });
  return {
    prepare: (q: string) => wrap(db.prepare(q)),
    batch: unsupported,
    exec: unsupported,
  } as unknown as D1Database;
}
