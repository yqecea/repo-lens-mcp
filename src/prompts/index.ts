import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "explain-repo",
    {
      title: "Explain this repository",
      description:
        "Onboarding prompt that tells the model to use repo://summary, search_files and git_info to explain the codebase.",
      argsSchema: {
        focus: z
          .string()
          .max(300)
          .optional()
          .describe("Optional area to focus on, e.g. 'the MCP tool registration'."),
      },
    },
    async ({ focus }) => {
      const focusLine =
        focus && focus.trim() !== ""
          ? `Focus your explanation on: ${focus.trim()}.`
          : "Explain the repository as a whole.";
      return {
        description: "Explain the repository using read-only repository tools",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                "Explain this repository to a new engineer.",
                "",
                "1. Read the resource repo://summary to get file counts, extensions and git state.",
                "2. Use search_files to locate entry points, configuration and the main modules.",
                "3. Use read_file on the most important files (README first) to confirm how things work.",
                "4. Use git_info with section=\"log\" to describe recent activity.",
                "",
                focusLine,
                "",
                "Rules: cite repository-relative paths and line numbers for claims, say when something is not visible in the repository, and do not modify any files.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "review-change",
    {
      title: "Review current changes",
      description:
        "Review prompt that tells the model to inspect git status, recent log and changed files with read-only tools.",
      argsSchema: {
        base: z
          .string()
          .max(200)
          .optional()
          .describe("Optional base commit or ref to compare the change against, e.g. 'HEAD~1' or 'main'."),
      },
    },
    async ({ base }) => {
      const baseLine =
        base && base.trim() !== ""
          ? `Compare the working tree against base "${base.trim()}".`
          : "Focus on the current working tree state and the latest commit shown by git_info.";
      return {
        description: "Review repository changes using read-only repository tools",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                "Review the pending code changes in this repository.",
                "",
                "1. Call git_info with section=\"status\" to list changed files.",
                "2. Call git_info with section=\"log\" to see recent commits.",
                "3. Use read_file on each changed file to inspect the actual code.",
                "4. Use search_files to find callers and related tests when a change looks risky.",
                "",
                baseLine,
                "",
                "Report: a short summary, concrete risks or regressions with file:line references, missing tests, and open questions. Do not modify files.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "summarize-eval",
    {
      title: "Summarize eval metrics",
      description:
        "Prompt that tells the model to read numeric eval metrics with eval_metrics and report a compact table.",
      argsSchema: {
        file: z
          .string()
          .max(500)
          .optional()
          .describe("Repository-relative JSON report path (default 'eval-metrics.json')."),
      },
    },
    async ({ file }) => {
      const target = file && file.trim() !== "" ? file.trim() : "eval-metrics.json";
      return {
        description: "Summarize eval metrics from a JSON report",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `Summarize the eval metrics in ${target}.`,
                "",
                `1. Call eval_metrics with file="${target}".`,
                "2. Present a compact markdown table of metric name and value (include units when present).",
                "3. Point out the highest and lowest metric and any metric that looks like a regression or outlier.",
                "4. If the report contains nested baseline/improved names, describe the differences using only the returned numbers.",
                "",
                "Do not invent values or run scripts; use only numbers returned by eval_metrics.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );
}
