import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "../config.js";
import { readFileSlice } from "../core/files.js";
import { toolErrorResult, toolOkResult } from "../safety.js";

const inputSchema = z.object({
  path: z.string().min(1).max(1000).describe("Repository-relative file path, e.g. 'src/index.ts'."),
  startLine: z.number().int().min(1).optional().describe("First line to read (1-based, default 1)."),
  endLine: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Last line to read (inclusive). Defaults to the end of the file, capped at 400 lines."),
});

const outputSchema = z.object({
  path: z.string(),
  totalLines: z.number().int(),
  startLine: z.number().int(),
  endLine: z.number().int(),
  truncated: z.boolean(),
  content: z.string(),
});

export function registerReadFile(server: McpServer, cfg: ServerConfig): void {
  server.registerTool(
    "read_file",
    {
      title: "Read repository file",
      description:
        "Read a line range from a text file inside the repository root. Rejects paths outside the root (including symlink escapes), binary files and files larger than 2 MiB; returns at most 400 lines and respects the output byte budget.",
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
        const payload = readFileSlice(cfg, args.path, args.startLine, args.endLine);
        return toolOkResult(payload);
      } catch (err) {
        return toolErrorResult(err);
      }
    },
  );
}
