import { PGlite } from "@electric-sql/pglite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/pglite";
import { Type } from "typebox";
import { Value } from "typebox/value";
import {
  createDrizzleOutcomeStore,
  OutcomeArtifactInsertSchema,
  OutcomeArtifactSelectSchema,
  OutcomeEventInsertSchema,
  OutcomeEventSelectSchema,
  outcomeArtifacts,
  outcomeEvents,
} from "../src/drizzle";

const createTestStore = async () => {
  const client = new PGlite();
  await client.exec(`
    CREATE TABLE outcome_artifacts (
      id text PRIMARY KEY,
      owner_id text NOT NULL,
      kind text NOT NULL,
      features jsonb NOT NULL,
      variant text,
      experiment_id text,
      at timestamptz NOT NULL
    );
    CREATE TABLE outcome_events (
      id bigserial PRIMARY KEY,
      artifact_id text NOT NULL REFERENCES outcome_artifacts(id) ON DELETE CASCADE,
      outcome text NOT NULL,
      at timestamptz NOT NULL,
      UNIQUE (artifact_id, outcome)
    );
  `);

  return {
    client,
    store: createDrizzleOutcomeStore({ db: drizzle({ client }) }),
  };
};

describe("createDrizzleOutcomeStore", () => {
  test("exports database TypeBoxes generated from the Drizzle tables", () => {
    expect(
      Value.Check(OutcomeArtifactInsertSchema, {
        at: new Date(),
        features: { cta: "start" },
        id: "page-1",
        kind: "landing_page",
        ownerId: "owner-a",
      }),
    ).toBe(true);
    expect(
      Value.Check(OutcomeEventInsertSchema, {
        artifactId: "page-1",
        at: new Date(),
        outcome: "conversion",
      }),
    ).toBe(true);
  });

  test("exports typebox 1.x schemas that validate real rows", async () => {
    expect(Type.IsObject(OutcomeArtifactInsertSchema)).toBe(true);
    expect(Type.IsObject(OutcomeArtifactSelectSchema)).toBe(true);
    expect(Type.IsObject(OutcomeEventInsertSchema)).toBe(true);
    expect(Type.IsObject(OutcomeEventSelectSchema)).toBe(true);

    const { client, store } = await createTestStore();
    await store.recordArtifact({
      at: new Date("2026-01-01T00:00:00.000Z"),
      features: { cta: "start" },
      id: "page-1",
      kind: "landing_page",
      ownerId: "owner-a",
    });
    await store.recordOutcome({
      artifactId: "page-1",
      outcome: "conversion",
      ownerId: "owner-a",
    });
    const db = drizzle({ client });
    const [artifactRow] = await db.select().from(outcomeArtifacts);
    const [eventRow] = await db.select().from(outcomeEvents);
    expect(Value.Check(OutcomeArtifactSelectSchema, artifactRow)).toBe(true);
    expect(Value.Check(OutcomeEventSelectSchema, eventRow)).toBe(true);
  });

  test("stores features as a jsonb object, not a double-encoded string", async () => {
    const { client, store } = await createTestStore();
    await store.recordArtifact({
      features: { cta: "start" },
      id: "page-1",
      kind: "landing_page",
      ownerId: "owner-a",
    });
    const result = await client.query<{ type: string }>(
      "select jsonb_typeof(features) as type from outcome_artifacts",
    );
    expect(result.rows).toEqual([{ type: "object" }]);
  });

  test("persists typed features and fences outcome writes by owner", async () => {
    const { store } = await createTestStore();
    await store.recordArtifact({
      at: new Date("2026-01-01T00:00:00.000Z"),
      features: { cta: "start" },
      id: "page-1",
      kind: "landing_page",
      ownerId: "owner-a",
      variant: "hero-a",
    });
    await store.recordArtifact({
      features: { cta: "must-not-replace-frozen-features" },
      id: "page-1",
      kind: "landing_page",
      ownerId: "owner-a",
    });
    await store.recordOutcome({
      artifactId: "page-1",
      outcome: "conversion",
      ownerId: "owner-b",
    });
    await store.recordOutcome({
      artifactId: "page-1",
      outcome: "conversion",
      ownerId: "owner-a",
    });
    await store.recordOutcome({
      artifactId: "page-1",
      outcome: "conversion",
      ownerId: "owner-a",
    });
    await store.recordOutcome({
      artifactId: "missing",
      outcome: "conversion",
      ownerId: "owner-a",
    });

    expect(
      await store.listArtifactsWithOutcomes(
        "owner-a",
        "landing_page",
        new Date(0),
      ),
    ).toEqual([
      {
        at: new Date("2026-01-01T00:00:00.000Z"),
        features: { cta: "start" },
        id: "page-1",
        outcomes: ["conversion"],
        variant: "hero-a",
      },
    ]);
    expect(
      await store.listArtifactsWithOutcomes(
        "owner-b",
        "landing_page",
        new Date(0),
      ),
    ).toEqual([]);
    expect(
      await store.listAllArtifactsWithOutcomes?.("landing_page", new Date(0)),
    ).toHaveLength(1);
  });
});
