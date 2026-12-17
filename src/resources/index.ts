import { readFileSync, statSync } from "node:fs";
import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "../config.js";
import { readFileSlice } from "../core/files.js";
import { enforceMetricsBudget, loadEvalMetrics } from "../core/metrics.js";
import { repoSummary, type RepoSummary } from "../core/repo.js";
import { walkFiles } from "../core/walk.js";
import {
  fsErrorToToolError,
  isBinary,
  resolveInRoot,
  ToolError,
  truncateUtf8,
} from "../safety.js";

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function enforceSummaryBudget(cfg: ServerConfig, summary: RepoSummary): RepoSummary {
  const fits = (candidate: RepoSummary): boolean =>
    Buffer.byteLength(JSON.stringify(candidate, null, 2), "utf8") <= cfg.maxOutputBytes;
  if (fits(summary)) return summary;

  const entries = Object.entries(summary.byExtension).sort((a, b) => b[1].bytes - a[1].bytes);
  let kept: Record<string, { files: number; bytes: number }> = {};
  for (const [ext, stats] of entries) {
    const candidate: RepoSummary = {
      ...summary,
      byExtension: { ...kept, [ext]: stats },
      truncated: true,
    };
    if (!fits(candidate)) break;
    kept = candidate.byExtension;
  }
  return { ...summary, byExtension: kept, truncated: true };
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
      const summary = enforceSummaryBudget(cfg, repoSummary(cfg));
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
            const budget = Math.max(cfg.maxOutputBytes - 60, 256);
            const clipped = truncateUtf8(raw, budget);
            text = clipped.length < raw.length ? `${clipped}\n\n[... truncated ...]` : raw;
          }
        }
      } catch (err) {
        const toolErr = err instanceof ToolError ? err : fsErrorToToolError(err, "README.md");
        text = `README.md not available: ${toolErr.code}: ${toolErr.message}`;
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
      const payload = enforceMetricsBudget(cfg, loadEvalMetrics(cfg, {}));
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
