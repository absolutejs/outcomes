import { expect, test } from "bun:test";
import type { PgTable } from "drizzle-orm/pg-core";
import { outcomeArtifacts, outcomeEvents } from "../src/drizzle";

// Compile-time proof: the exported tables are assignable to drizzle's PgTable
// under the drizzle-orm version this package is built against (rc.6 adds the
// required `isAlias` table config field). `bun run typecheck` fails otherwise.
const tables: ReadonlyArray<PgTable> = [outcomeArtifacts, outcomeEvents];

test("exported tables are PgTables", () => {
  expect(tables).toHaveLength(2);
});
