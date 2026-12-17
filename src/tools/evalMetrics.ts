import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "../config.js";
import { loadEvalMetrics } from "../core/metrics.js";
import { toolErrorResult, toolOkResult } from "../safety.js";

const inputSchema = z.object({
  file: z
    .string()
    .min(1)
    .max(1000)
    .optional()
    .describe("Repository-relative path to the JSON eval report (default 'eval-metrics.json')."),
  metric: z
    .string()
    .min(1)
    .max(300)
    .optional()
    .describe("Return only the metric with this exact name (dotted path for nested objects)."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe("Maximum metrics to return (default 50)."),
});

const outputSchema = z.object({
  file: z.string(),
  totalMetrics: z.number().int(),
  metrics: z.array(
    z.object({
      name: z.string(),
      value: z.number(),
      unit: z.string().optional(),
    }),
  ),
  truncated: z.boolean(),
});

export function registerEvalMetrics(server: McpServer, cfg: ServerConfig): void {
  server.registerTool(
    "eval_metrics",
    {
      title: "Read eval metrics",
      description:
        "Read numeric metrics from a JSON eval report in the repository: [{name, value, unit?}], {metrics: [...]}, or any nested JSON object (numeric leaves become dotted names like 'baseline.accuracy'). Does not execute the report or any scripts.",
      inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        let payload = loadEvalMetrics(cfg, {
          file: args.file,
          metric: args.metric,
          limit: args.limit,
        });
        let text = JSON.stringify(payload, null, 2);
        while (Buffer.byteLength(text, "utf8") > cfg.maxOutputBytes && payload.metrics.length > 0) {
          payload = { ...payload, metrics: payload.metrics.slice(0, -1), truncated: true };
          text = JSON.stringify(payload, null, 2);
        }
        return toolOkResult(payload, text);
      } catch (err) {
        return toolErrorResult(err);
      }
    },
  );
}
