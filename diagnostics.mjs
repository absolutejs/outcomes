// Static source review. Keep owners, feature values and outcome names out of messages.
const from = "@absolutejs/outcomes";
const methods = [
  "recordArtifact",
  "recordOutcome",
  "listArtifactsWithOutcomes",
  "listAllArtifactsWithOutcomes",
];
const targets = [
  ...[
    "defineOutcomeVocabulary",
    "bucketFeatureValue",
    "computeOutcomeStats",
    "compareOutcomeSlices",
    "renderEvidence",
  ].map((name) => ({ name, from })),
  { from, name: "createMemoryOutcomeStore", methods },
  { from: from + "/drizzle", name: "createDrizzleOutcomeStore", methods },
  { from: from + "/health", name: "createOutcomesHealthChecks" },
  { from: from + "/health", name: "watchOutcomeStore" },
];
function inspectOutcomes(r, { absent, unknown }) {
  const { call: c, get, errors, pending, warnings } = r;
  const text = (v) => typeof v === "string" && v.trim().length > 0;
  const positive = (v) => Number.isSafeInteger(v) && v > 0;
  function check(v, key, test = text, optional = false) {
    if (optional && v === absent) return;
    if (v === unknown) pending.add(key);
    else if (!test(v)) errors.add("Check " + key);
  }
  function names(items, v, key) {
    if (!items) {
      if (v === unknown) pending.add(key);
      else errors.add("Provide a list for " + key);
      return;
    }
    if (!items.length) errors.add("Provide at least one " + key);
    const seen = new Set();
    for (const item of items) {
      const label = item.literal("$self");
      check(label, key);
      if (text(label) && seen.has(label)) errors.add("Use distinct " + key);
      seen.add(label);
    }
  }
  function feature(value, list) {
    const type = value("type");
    check(type, "feature type", (v) =>
      ["boolean", "number", "string"].includes(v),
    );
    if (type === "string" && value("values") !== absent)
      names(list("values"), value("values"), "values");
    if (type !== "number") return;
    const overflow = value("overflowLabel");
    check(overflow, "overflowLabel");
    const buckets = list("buckets");
    if (!buckets) {
      if (value("buckets") === unknown) pending.add("buckets");
      else errors.add("Supply numeric buckets");
      return;
    }
    let last = -Infinity;
    const labels = new Set([overflow]);
    for (const item of buckets) {
      const max = item.literal("max"),
        label = item.literal("label");
      check(max, "bucket max", Number.isFinite);
      check(label, "bucket label");
      if (Number.isFinite(max)) {
        if (max <= last) errors.add("Use strictly increasing bucket maxima");
        last = max;
      }
      if (text(label) && labels.has(label))
        errors.add("Use distinct bucket and overflow labels");
      labels.add(label);
    }
  }
  const arg = (i) => c.argumentLiteral(i);
  const date = (i, k) => {
    const v = c.argumentLiteral(i, k);
    if (v === unknown) pending.add("date");
    else if (v !== absent || !k) errors.add("Supply a Date for the timestamp");
  };
  if (c.method) {
    if (c.method === "recordArtifact" || c.method === "recordOutcome") {
      r.text("ownerId");
      if (c.method === "recordArtifact") {
        r.text("id");
        r.text("kind");
        if (r.object("features"))
          for (const entry of c.members("features", "registry") ?? [])
            check(
              entry.literal("$self"),
              "feature value",
              (v) =>
                typeof v === "string" ||
                typeof v === "boolean" ||
                Number.isFinite(v),
            );
        for (const key of ["variant", "experimentId"])
          if (get(key) !== null) r.optionalText(key);
      } else {
        r.text("artifactId");
        r.text("outcome");
      }
      date(0, "at");
    } else {
      const all = c.method === "listAllArtifactsWithOutcomes";
      if (!all) check(arg(0), "ownerId");
      check(arg(all ? 0 : 1), "kind");
      date(all ? 1 : 2);
      if (all && r.prod)
        warnings.add("Confirm product-wide access before listing every owner");
    }
    return;
  }
  switch (c.name) {
    case "createMemoryOutcomeStore":
      if (r.prod) warnings.add("Memory outcomes are lost on restart");
      break;
    case "createDrizzleOutcomeStore":
      if (r.object("db")) r.methods("db", "select", "insert");
      break;
    case "watchOutcomeStore": {
      const f = c.argumentAdapters(0, false)?.[0];
      if (
        !targets.some(
          (t) => t.methods && t.from === f?.from && t.name === f.name,
        )
      ) {
        for (const name of methods)
          r.callback(name, name === "listAllArtifactsWithOutcomes");
      }
      break;
    }
    case "createOutcomesHealthChecks":
      r.optionalText("group");
      r.callback("now", true);
      r.limit("windowMs");
      r.limit("graceMs", 0);
      r.limit("failAfter");
      break;
    case "defineOutcomeVocabulary": {
      names(c.members("outcomes", "list"), get("outcomes"), "outcomes");
      if (r.object("artifacts")) {
        const entries = c.members("artifacts", "registry");
        if (!entries) pending.add("artifacts");
        else if (!entries.length)
          errors.add("Define at least one artifact kind");
        for (const item of entries ?? []) {
          check(item.name, "kind");
          check(item.literal("label"), "artifact label");
          const features = item.entries("features");
          if (!features) {
            if (item.literal("features") === unknown) pending.add("features");
            else errors.add("Define artifact features");
          }
          for (const spec of features ?? []) {
            check(spec.name, "feature name");
            feature(spec.literal, spec.items);
          }
        }
      }
      break;
    }
    case "bucketFeatureValue":
      feature(get, (key) => c.members(key, "list"));
      if (["string", "number", "boolean"].includes(get("type")))
        check(arg(1), "feature value", (v) => typeof v === get("type"), true);
      break;
    case "computeOutcomeStats": {
      const f = c.argumentAdapters(0, false)?.[0];
      if (f?.name !== "defineOutcomeVocabulary" || f.from !== from) {
        r.object("artifacts");
        names(c.members("outcomes", "list"), get("outcomes"), "outcomes");
      }
      check(arg(1), "kind");
      const rows = c.argumentMembers(2, "$self", "list");
      if (!rows) {
        if (arg(2) === unknown) pending.add("artifacts");
        else errors.add("Supply an artifact list");
      }
      for (const row of rows ?? []) {
        check(row.literal("id"), "artifact id");
        if (!row.object("features"))
          check(row.literal("features"), "features", () => false);
        const items = row.items("outcomes");
        if (!items || items.length)
          names(items, row.literal("outcomes"), "outcomes");
      }
      check(c.argumentLiteral(3, "minSample"), "minSample", positive);
      break;
    }
    case "renderEvidence":
    case "compareOutcomeSlices": {
      const f = c.argumentAdapters(0, false)?.[0];
      if (f?.from !== from || f.name !== "computeOutcomeStats") {
        check(get("ready"), "ready", (v) => typeof v === "boolean");
        for (const k of ["sampleSize", "needed"]) {
          r.required(k);
          r.limit(k, 0);
        }
        if (
          get("ready") === true &&
          typeof get("needed") === "number" &&
          get("needed") !== 0
        )
          errors.add("Ready stats need zero remaining artifacts");
        if (c.name === "compareOutcomeSlices" || get("ready") === true) {
          r.object("overall");
          r.object("byFeature");
        }
      }
      if (c.name === "compareOutcomeSlices") {
        check(arg(1), "outcome");
        check(c.argumentLiteral(2, "sliceFloor"), "sliceFloor", positive, true);
        check(
          c.argumentLiteral(2, "minAbsoluteLift"),
          "minAbsoluteLift",
          (v) => Number.isFinite(v) && v >= 0 && v <= 1,
          true,
        );
        if (get("ready") === false)
          warnings.add(
            "Wait for the sample threshold before interpreting lift",
          );
      }
    }
  }
}
export default {
  contract: 1,
  check(context) {
    if (!context.reviewSource)
      return [
        {
          id: "source",
          label: "outcomes diagnostics",
          status: "skip",
          detail: "Use Doctor 0.147.0 or later for package source checks.",
        },
      ];
    return context.reviewSource(targets, inspectOutcomes);
  },
};
