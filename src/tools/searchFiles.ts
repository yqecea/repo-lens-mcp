import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "../config.js";
import { searchFiles } from "../core/walk.js";
import { toolErrorResult, toolOkResult } from "../safety.js";

const inputSchema = z.object({
  query: z
    .string()
    .min(1)
    .max(500)
    .describe("Literal text to search for (no regex)."),
  mode: z
    .enum(["content", "path"])
    .optional()
    .describe("content = line matches (default); path = repository-relative path matches."),
  glob: z
    .string()
    .max(200)
    .optional()
    .describe(
      "Glob filter such as 'src/**/*.ts' or '*.md'. Matched against the repository-relative path; slash-less patterns also match basenames.",
    ),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Maximum matches to return (default 20)."),
  caseSensitive: z.boolean().optional().describe("Case-sensitive matching (default false)."),
});

const outputSchema = z.object({
  mode: z.enum(["content", "path"]),
  query: z.string(),
  glob: z.string().nullable(),
  filesScanned: z.number().int(),
  matches: z.array(
    z.object({
      path: z.string(),
      line: z.number().int().optional(),
      text: z.string().optional(),
    }),
  ),
  truncated: z.boolean(),
});

export function registerSearchFiles(server: McpServer, cfg: ServerConfig): void {
  server.registerTool(
    "search_files",
    {
      title: "Search repository files",
      description:
        "Read-only literal search across repository files (ignores .git, node_modules, dist, build, coverage, virtualenvs and symlinks). Use mode 'content' for matching lines or mode 'path' for matching file paths.",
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
        let payload = searchFiles(cfg, args.query, {
          mode: args.mode,
          glob: args.glob,
          maxResults: args.maxResults,
          caseSensitive: args.caseSensitive,
        });
        let text = JSON.stringify(payload, null, 2);
        while (Buffer.byteLength(text, "utf8") > cfg.maxOutputBytes && payload.matches.length > 0) {
          payload = { ...payload, matches: payload.matches.slice(0, -1), truncated: true };
          text = JSON.stringify(payload, null, 2);
        }
        return toolOkResult(payload, text);
      } catch (err) {
        return toolErrorResult(err);
      }
    },
  );
}
