import { readFileSync, statSync, type Stats } from "node:fs";
import type { ServerConfig } from "../config.js";
import { fsErrorToToolError, isBinary, resolveInRoot, ToolError } from "../safety.js";

export interface MetricEntry {
  name: string;
  value: number;
  unit?: string;
}

export interface EvalMetricsResult {
  file: string;
  totalMetrics: number;
  metrics: MetricEntry[];
  truncated: boolean;
}

export interface EvalMetricsOptions {
  file?: string;
  metric?: string;
  limit?: number;
}

const MAX_DEPTH = 6;
const MAX_EXTRACTED = 2000;

function entryFromNamed(item: unknown): MetricEntry | null {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const rec = item as Record<string, unknown>;
  if (typeof rec.name !== "string" || typeof rec.value !== "number" || !Number.isFinite(rec.value)) {
    return null;
  }
  if (typeof rec.unit === "string" && rec.unit !== "") {
    return { name: rec.name, value: rec.value, unit: rec.unit };
  }
  return { name: rec.name, value: rec.value };
}

function flattenObject(
  obj: Record<string, unknown>,
  prefix: string,
  depth: number,
  out: MetricEntry[],
): void {
  if (depth > MAX_DEPTH || out.length >= MAX_EXTRACTED) return;
  for (const [key, value] of Object.entries(obj)) {
    const name = prefix === "" ? key : `${prefix}.${key}`;
    if (typeof value === "number" && Number.isFinite(value)) {
      out.push({ name, value });
    } else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      flattenObject(value as Record<string, unknown>, name, depth + 1, out);
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (typeof item === "number" && Number.isFinite(item)) {
          out.push({ name: `${name}.${index}`, value: item });
        } else if (item !== null && typeof item === "object" && !Array.isArray(item)) {
          flattenObject(item as Record<string, unknown>, `${name}.${index}`, depth + 1, out);
        }
      });
    }
    if (out.length >= MAX_EXTRACTED) return;
  }
}

/**
 * Extract numeric metrics from common eval-report shapes:
 * - [{ name, value, unit? }, ...]
 * - { metrics: [{ name, value, unit? }, ...], ...extra }
 * - any nested JSON object: numeric leaves become dotted metric names
 */
export function extractMetrics(data: unknown): MetricEntry[] {
  if (Array.isArray(data)) {
    const named = data.map(entryFromNamed).filter((m): m is MetricEntry => m !== null);
    if (named.length > 0) return named;
    return [];
  }
  if (data !== null && typeof data === "object") {
    const rec = data as Record<string, unknown>;
    if (Array.isArray(rec.metrics)) {
      const named = rec.metrics.map(entryFromNamed).filter((m): m is MetricEntry => m !== null);
      if (named.length > 0) return named;
    }
    const out: MetricEntry[] = [];
    flattenObject(rec, "", 0, out);
    return out;
  }
  return [];
}

/** Read and summarize numeric metrics from a JSON report inside the repository root. */
export function loadEvalMetrics(
  cfg: ServerConfig,
  opts: EvalMetricsOptions = {},
): EvalMetricsResult {
  const file = opts.file ?? "eval-metrics.json";
  const { abs, rel } = resolveInRoot(cfg.root, file);
  let st: Stats;
  let buf: Buffer;
  try {
    st = statSync(abs);
    if (st.isDirectory()) {
      throw new ToolError("E_BAD_INPUT", `path is a directory: ${rel}`);
    }
    if (st.size > cfg.limits.maxReadFileBytes) {
      throw new ToolError(
        "E_TOO_LARGE",
        `file is ${st.size} bytes (limit ${cfg.limits.maxReadFileBytes}): ${rel}`,
      );
    }
    buf = readFileSync(abs);
  } catch (err) {
    throw fsErrorToToolError(err, rel);
  }
  if (isBinary(buf)) {
    throw new ToolError("E_BINARY", `file looks binary: ${rel}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(buf.toString("utf8"));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ToolError("E_BAD_INPUT", `invalid JSON in ${rel}: ${message}`);
  }

  let entries = extractMetrics(parsed);
  if (opts.metric !== undefined && opts.metric !== "") {
    entries = entries.filter((m) => m.name === opts.metric);
    if (entries.length === 0) {
      throw new ToolError("E_NOT_FOUND", `metric not found in ${rel}: ${opts.metric}`);
    }
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));

  const totalMetrics = entries.length;
  const limit = Math.min(Math.max(opts.limit ?? cfg.limits.maxEvalMetrics, 1), 200);
  const metrics = entries.slice(0, limit);

  return {
    file: rel,
    totalMetrics,
    metrics,
    truncated: metrics.length < totalMetrics,
  };
}

/** Trim the metrics list (setting truncated=true) until the pretty JSON fits maxOutputBytes. */
export function enforceMetricsBudget(
  cfg: ServerConfig,
  result: EvalMetricsResult,
): EvalMetricsResult {
  const fits = (candidate: EvalMetricsResult): boolean =>
    Buffer.byteLength(JSON.stringify(candidate, null, 2), "utf8") <= cfg.maxOutputBytes;

  if (fits(result)) return result;

  let metrics = [...result.metrics];
  const base: EvalMetricsResult = { ...result, metrics, truncated: true };
  while (metrics.length > 0 && !fits({ ...base, metrics })) {
    metrics = metrics.slice(0, -1);
  }
  return { ...base, metrics };
}
