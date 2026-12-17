import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { enforceMetricsBudget, extractMetrics, loadEvalMetrics } from "../src/core/metrics.js";
import { ToolError } from "../src/safety.js";
import { cleanupRoot, makeConfig, makeFixtureRoot } from "./helpers.js";

function expectToolError(fn: () => unknown, code: string): void {
  try {
    fn();
    throw new Error("expected ToolError");
  } catch (err) {
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe(code);
  }
}

describe("extractMetrics", () => {
  it("flattens nested objects into dotted metric names", () => {
    const metrics = extractMetrics({ accuracy: 0.9, retrieval: { recall_at_5: 0.86, mrr: 0.71 } });
    expect(metrics).toEqual([
      { name: "accuracy", value: 0.9 },
      { name: "retrieval.recall_at_5", value: 0.86 },
      { name: "retrieval.mrr", value: 0.71 },
    ]);
  });

  it("accepts array and {metrics: []} report shapes", () => {
    expect(
      extractMetrics([
        { name: "pass_rate", value: 0.75, unit: "ratio" },
        { name: "cases", value: 12 },
        { name: "broken", value: "n/a" },
      ]),
    ).toEqual([
      { name: "pass_rate", value: 0.75, unit: "ratio" },
      { name: "cases", value: 12 },
    ]);

    expect(
      extractMetrics({ metrics: [{ name: "precision", value: 0.8 }], run_id: "abc" }),
    ).toEqual([{ name: "precision", value: 0.8 }]);
  });

  it("flattens objects nested inside arrays using indexed names", () => {
    expect(extractMetrics({ results: [{ accuracy: 0.9 }, { accuracy: 0.8 }] })).toEqual([
      { name: "results.0.accuracy", value: 0.9 },
      { name: "results.1.accuracy", value: 0.8 },
    ]);
    expect(extractMetrics({ scores: [0.5, 0.7] })).toEqual([
      { name: "scores.0", value: 0.5 },
      { name: "scores.1", value: 0.7 },
    ]);
  });

  it("returns an empty list for primitives", () => {
    expect(extractMetrics(42)).toEqual([]);
    expect(extractMetrics(null)).toEqual([]);
    expect(extractMetrics("nope")).toEqual([]);
  });
});

describe("loadEvalMetrics", () => {
  let root: string;

  beforeAll(() => {
    root = makeFixtureRoot();
    writeFileSync(join(root, "bad.json"), "{ not json");
  });

  afterAll(() => {
    cleanupRoot(root);
  });

  it("reads dotted metrics from the default file, sorted by name", () => {
    const result = loadEvalMetrics(makeConfig(root));
    expect(result.file).toBe("eval-metrics.json");
    expect(result.totalMetrics).toBe(5);
    expect(result.truncated).toBe(false);
    expect(result.metrics).toEqual([
      { name: "accuracy", value: 0.91 },
      { name: "baseline.accuracy", value: 0.72 },
      { name: "latency_ms", value: 120 },
      { name: "retrieval.mrr", value: 0.71 },
      { name: "retrieval.recall_at_5", value: 0.86 },
    ]);
  });

  it("filters by exact metric name", () => {
    const result = loadEvalMetrics(makeConfig(root), { metric: "baseline.accuracy" });
    expect(result.metrics).toEqual([{ name: "baseline.accuracy", value: 0.72 }]);
    expect(result.totalMetrics).toBe(1);
    expectToolError(
      () => loadEvalMetrics(makeConfig(root), { metric: "missing.metric" }),
      "E_NOT_FOUND",
    );
  });

  it("supports array and metrics-list file formats", () => {
    const array = loadEvalMetrics(makeConfig(root), { file: "eval-array.json" });
    expect(array.metrics).toEqual([
      { name: "cases", value: 12 },
      { name: "pass_rate", value: 0.75, unit: "ratio" },
    ]);

    const list = loadEvalMetrics(makeConfig(root), { file: "eval-metrics-list.json" });
    expect(list.metrics).toEqual([
      { name: "precision", value: 0.8 },
      { name: "recall", value: 0.6, unit: "ratio" },
    ]);
  });

  it("truncates to the requested limit", () => {
    const result = loadEvalMetrics(makeConfig(root), { limit: 2 });
    expect(result.totalMetrics).toBe(5);
    expect(result.metrics).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it("rejects missing, invalid and escaping paths", () => {
    expectToolError(() => loadEvalMetrics(makeConfig(root), { file: "nope.json" }), "E_NOT_FOUND");
    expectToolError(() => loadEvalMetrics(makeConfig(root), { file: "bad.json" }), "E_BAD_INPUT");
    expectToolError(
      () => loadEvalMetrics(makeConfig(root), { file: "../outside.json" }),
      "E_OUTSIDE_ROOT",
    );
  });

  it("trims metrics to fit the output byte budget", () => {
    const probeRoot = makeFixtureRoot();
    try {
      const many: Record<string, number> = {};
      for (let i = 1; i <= 60; i++) many[`metric_with_a_long_name_${i}`] = i / 100;
      writeFileSync(join(probeRoot, "many-metrics.json"), JSON.stringify(many));
      const cfg = makeConfig(probeRoot, { maxOutputBytes: 1024 });
      const loaded = loadEvalMetrics(cfg, { file: "many-metrics.json", limit: 100 });
      expect(loaded.metrics).toHaveLength(60);
      const capped = enforceMetricsBudget(cfg, loaded);
      expect(capped.truncated).toBe(true);
      expect(capped.totalMetrics).toBe(60);
      expect(capped.metrics.length).toBeGreaterThan(0);
      expect(capped.metrics.length).toBeLessThan(60);
      expect(Buffer.byteLength(JSON.stringify(capped, null, 2), "utf8")).toBeLessThanOrEqual(1024);
    } finally {
      cleanupRoot(probeRoot);
    }
  });
});
