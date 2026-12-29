import { expect, test } from "bun:test";
import {
  computeOutcomeStats,
  createMemoryOutcomeStore,
  defineOutcomeVocabulary,
} from "../src/index";

const vocabulary = defineOutcomeVocabulary({
  artifacts: { item: { label: "Item", features: { tag: { type: "string" } } } },
  outcomes: ["read"],
});
const row = {
  id: "a",
  at: new Date(100),
  features: { tag: "early" },
  outcomes: ["read"],
};

test("artifact features and times are snapshots on insertion and read", async () => {
  const store = createMemoryOutcomeStore();
  const input = {
    ...row,
    at: new Date(100),
    features: { tag: "early" },
    ownerId: "owner",
    kind: "item",
  };
  await store.recordArtifact(input);
  await store.recordOutcome({
    artifactId: "a",
    ownerId: "owner",
    outcome: "read",
    at: input.at,
  });
  input.features.tag = "edited";
  input.at.setTime(0);
  const [first] = await store.listArtifactsWithOutcomes(
    "owner",
    "item",
    new Date(1),
  );
  expect(first).toMatchObject(row);
  first!.features.tag = "edited";
  first!.at.setTime(0);
  expect(
    await store.listAllArtifactsWithOutcomes!("item", new Date(1)),
  ).toMatchObject([row]);
  expect(store.events[0]?.at.getTime()).toBe(100);
});

test("repeated vocabulary names cannot count one outcome twice", () => {
  const stats = computeOutcomeStats(
    { ...vocabulary, outcomes: ["read", "read"] },
    "item",
    [row],
    { minSample: 1 },
  );
  expect(stats.overall.outcomes.read).toEqual({ count: 1, rate: 1 });
});

test("open buckets, features and variants accept inherited property names", () => {
  for (const name of ["constructor", "toString", "__proto__"]) {
    const spec = defineOutcomeVocabulary({
      artifacts: {
        item: { label: "Item", features: { [name]: { type: "string" } } },
      },
      outcomes: ["read"],
    });
    const stats = computeOutcomeStats(
      spec,
      "item",
      [{ ...row, features: { [name]: name }, variant: name }],
      { minSample: 1 },
    );
    expect(stats.byFeature[name]?.[name]?.count).toBe(1);
    expect(stats.byVariant?.[name]?.count).toBe(1);
    expect(JSON.parse(JSON.stringify(stats)).byFeature[name][name].count).toBe(
      1,
    );
  }
});
