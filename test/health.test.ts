import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/pglite";
import { createDrizzleOutcomeStore } from "../src/drizzle";
import {
  clearOutcomesHealthLog,
  createOutcomesHealthChecks,
  watchOutcomeStore,
} from "../src/health";
import { createMemoryOutcomeStore, type OutcomeStore } from "../src/store";

const check = () => {
  const [outcomes] = createOutcomesHealthChecks({ graceMs: 0 });
  if (!outcomes) throw new Error("no outcomes_store");
  return outcomes.check();
};

const TABLES = `
  CREATE TABLE outcome_artifacts (
    id text PRIMARY KEY, owner_id text NOT NULL, kind text NOT NULL,
    features jsonb NOT NULL, variant text, experiment_id text,
    at timestamptz NOT NULL
  );
  CREATE TABLE outcome_events (
    id bigserial PRIMARY KEY,
    artifact_id text NOT NULL REFERENCES outcome_artifacts(id) ON DELETE CASCADE,
    outcome text NOT NULL, at timestamptz NOT NULL,
    UNIQUE (artifact_id, outcome)
  );
`;

beforeEach(clearOutcomesHealthLog);

describe("outcomes_store", () => {
  test("the Drizzle store records itself; a missing table fails at once", async () => {
    const client = new PGlite();
    await client.exec(TABLES);
    const store = createDrizzleOutcomeStore({ db: drizzle({ client }) });
    await store.recordArtifact({
      features: { length: "short" },
      id: "a1",
      kind: "answer",
      ownerId: "o1",
    });
    await store.recordArtifact({
      features: { length: "short" },
      id: "a1",
      kind: "answer",
      ownerId: "o1",
    }); // a repeat is ignored, not a failure
    await store.recordOutcome({
      artifactId: "a1",
      outcome: "accepted",
      ownerId: "o1",
    });
    expect(await check()).toMatchObject({
      observed: { failures: 0, successes: 3 },
      status: "pass",
    });
    await client.exec("DROP TABLE outcome_events");
    await expect(
      store.recordOutcome({
        artifactId: "a1",
        outcome: "shared",
        ownerId: "o1",
      }),
    ).rejects.toThrow();
    expect(await check()).toMatchObject({
      message:
        "The outcome store failed: its tables are missing or out of date",
      observed: { failing: ["recordOutcome"] },
      status: "fail",
    });
    await client.close();
  });

  test("any other store can be watched", async () => {
    const memory = createMemoryOutcomeStore();
    const store = watchOutcomeStore<OutcomeStore>({
      ...memory,
      recordArtifact: async () => {
        throw Object.assign(new Error("connect ECONNREFUSED"), {
          code: "ECONNREFUSED",
        });
      },
    });
    await store
      .recordArtifact({ features: {}, id: "x", kind: "k", ownerId: "o" })
      .catch(() => undefined);
    expect(await check()).toMatchObject({
      message:
        "The outcome store failed 1 time in the last 15 min: it can't be reached",
      status: "warn",
    });
  });
});
