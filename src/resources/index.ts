import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "../config.js";
import { readFileSlice } from "../core/files.js";
import { loadEvalMetrics } from "../core/metrics.js";
import { repoSummary } from "../core/repo.js";
import { walkFiles } from "../core/walk.js";
import { isBinary, resolveInRoot, ToolError, truncateUtf8 } from "../safety.js";

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function registerResources(server: McpServer, cfg: ServerConfig): void {
  server.registerResource(
    "repo-summary",
    "repo://summary",
    {
      title: "Repository summary",
      description:
        "JSON summary of the served repository: file count, total and per-extension bytes, and git branch/head/dirty state.",
      mimeType: "application/json",
    },
    async (uri) => {
      const summary = repoSummary(cfg);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(summary, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    "repo-readme",
    "repo://readme",
    {
      title: "Repository README",
      description: "The README.md at the repository root, clipped to the output byte budget.",
      mimeType: "text/markdown",
    },
    async (uri) => {
      let text: string;
      try {
        const { abs } = resolveInRoot(cfg.root, "README.md");
        const st = statSync(abs);
        if (st.isDirectory() || st.size > cfg.limits.maxReadFileBytes) {
          text = "README.md is not a readable text file within the size limit.";
        } else {
          const buf = readFileSync(abs);
          if (isBinary(buf)) {
            text = "README.md looks like a binary file.";
          } else {
            const raw = buf.toString("utf8");
            const clipped = truncateUtf8(raw, cfg.maxOutputBytes);
            text = clipped.length < raw.length ? `${clipped}\n\n[... truncated ...]` : raw;
          }
        }
      } catch (err) {
        if (err instanceof ToolError) {
          text = `README.md not available: ${err.code}: ${err.message}`;
        } else {
          throw err;
        }
      }
      return {
        contents: [{ uri: uri.href, mimeType: "text/markdown", text }],
      };
    },
  );

  server.registerResource(
    "repo-eval-metrics",
    "repo://eval-metrics",
    {
      title: "Eval metrics",
      description:
        "Numeric metrics from eval-metrics.json at the repository root (same payload as the eval_metrics tool with defaults).",
      mimeType: "application/json",
    },
    async (uri) => {
      const payload = loadEvalMetrics(cfg, {});
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    },
  );

  const fileTemplate = new ResourceTemplate("repo://file/{+path}", {
    list: undefined,
    complete: {
      path: (value: string) => {
        const normalized = value.replace(/^\/+/, "");
        try {
          return walkFiles(cfg)
            .filter((file) => file.startsWith(normalized))
            .slice(0, 50);
        } catch {
          return [];
        }
      },
    },
  });

  server.registerResource(
    "repo-file",
    fileTemplate,
    {
      title: "Repository file",
      description:
        "Read a text file inside the repository root via URI, e.g. repo://file/src/index.ts. Same path-jail, binary and output limits as read_file.",
      mimeType: "text/plain",
    },
    async (uri, variables) => {
      const rawVar = variables.path;
      const rawPath = Array.isArray(rawVar) ? rawVar[0] : rawVar;
      if (typeof rawPath !== "string" || rawPath === "") {
        throw new ToolError("E_BAD_INPUT", "missing path in repo://file/{path} URI");
      }
      const relPath = safeDecode(rawPath);
      const payload = readFileSlice(cfg, relPath);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    },
  );
}

/** Utility used by tests to confirm ignored directories never appear. */
export function listRepositoryFiles(cfg: ServerConfig): string[] {
  return walkFiles(cfg).map((rel) => join(rel));
}
