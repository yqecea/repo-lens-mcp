import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "../config.js";
import { gitInfo } from "../core/git.js";
import { toolErrorResult, toolOkResult } from "../safety.js";

const inputSchema = z.object({
  section: z
    .enum(["summary", "log", "status", "branches"])
    .optional()
    .describe("Which git view to return: summary (default), log, status or branches."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("Maximum commits for section='log' (default 10)."),
});

const commitSchema = z.object({
  sha: z.string(),
  subject: z.string(),
  author: z.string(),
  date: z.string(),
});

const outputSchema = z.object({
  section: z.enum(["summary", "log", "status", "branches"]),
  branch: z.string().nullable().optional(),
  head: commitSchema.nullable().optional(),
  commitCount: z.number().int().optional(),
  dirty: z.boolean().optional(),
  changedFiles: z
    .array(z.object({ status: z.string(), path: z.string() }))
    .optional(),
  commits: z.array(commitSchema).optional(),
  current: z.string().nullable().optional(),
  branches: z
    .array(z.object({ name: z.string(), sha: z.string(), date: z.string() }))
    .optional(),
});

export function registerGitInfo(server: McpServer, cfg: ServerConfig): void {
  server.registerTool(
    "git_info",
    {
      title: "Read git metadata",
      description:
        "Read-only git metadata for the served repository: branch, HEAD commit, commit count, working-tree status, recent log, or local branches. Uses a fixed allowlist of git subcommands with no shell and no network access.",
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
        const payload = gitInfo(cfg, { section: args.section, limit: args.limit });
        const text = JSON.stringify(payload, null, 2);
        return toolOkResult(payload, text);
      } catch (err) {
        return toolErrorResult(err);
      }
    },
  );
}
