// Test doubles for running the real Worker in Node: an in-memory D1
// (node:sqlite, with every migration applied) and a stand-in for the static
// assets. Only what the Worker calls is implemented. Worker code must not
// import this.

import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

// FAKE D1

// `beforeMigration` runs just before the migration file it names, so a test
// can store rows the way an older release did.
export const fakeD1 = (
  beforeMigration: Readonly<Record<string, (db: DatabaseSync) => void>> = {},
): D1Database => {
  const db = new DatabaseSync(':memory:')
  for (const file of [...readdirSync('migrations')].sort()) {
    beforeMigration[file]?.(db)
    db.exec(readFileSync(`migrations/${file}`, 'utf8'))
  }
  const statement = (sql: string, params: ReadonlyArray<unknown>) => {
    const run = (asArrays: boolean) => {
      const prepared = db.prepare(sql)
      prepared.setReturnArrays(asArrays)
      return prepared.all(...params)
    }
    return {
      bind: (...next: ReadonlyArray<unknown>) => statement(sql, next),
      all: async () => ({ results: run(false), success: true, meta: {} }),
      raw: async () => run(true),
      run: async () => ({ results: run(false), success: true, meta: {} }),
      first: async () => run(false)[0] ?? null,
    }
  }
  const fake = {
    prepare: (sql: string) => statement(sql, []),
    batch: async (statements: ReadonlyArray<{ all: () => unknown }>) =>
      Promise.all(statements.map(prepared => prepared.all())),
    exec: async (sql: string) => {
      db.exec(sql)
      return { count: 0, duration: 0 }
    },
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- a test double with only what the Worker calls
  return fake as unknown as D1Database
}

// FAKE ASSETS

export const fakeAssets = {
  fetch: async (request: Request) =>
    new Response(`asset ${new URL(request.url).pathname}`, { status: 200 }),
}
