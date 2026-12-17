# repo-lens-mcp — live MCP client transcript

Generated: 2026-12-17T04:23:45.977Z
Client: @modelcontextprotocol/sdk `Client` + `StdioClientTransport`
Server command: `node dist/index.js --root .`
Node: v26.8.1

Every JSON block below is the raw text returned by the stdio server in this run. Long responses are clipped and marked.

## Server

- name: `repo-lens-mcp`, version: `0.1.0`

## Tools/list

- `search_files` (read-only) — Read-only literal search across repository files (ignores .git, node_modules, dist, build, coverage, virtualenvs and symlinks). Use mode 'content' for matching lines or mode 'path' for matching file paths.
- `read_file` (read-only) — Read a line range from a text file inside the repository root. Rejects paths outside the root (including symlink escapes), binary files and files larger than 2 MiB; returns at most 400 lines and respects the output byte budget.
- `git_info` (read-only) — Read-only git metadata for the served repository: branch, HEAD commit, commit count, working-tree status, recent log, or local branches. Uses a fixed allowlist of git subcommands with no shell and no network access.
- `eval_metrics` (read-only) — Read numeric metrics from a JSON eval report in the repository: [{name, value, unit?}], {metrics: [...]}, or any nested JSON object (numeric leaves become dotted names like 'baseline.accuracy'). Does not execute the report or any scripts.

## Tool calls

### search_files

Arguments: `{"query":"E_OUTSIDE_ROOT","glob":"src/**/*.ts","maxResults":3}`

```json
{
  "mode": "content",
  "query": "E_OUTSIDE_ROOT",
  "glob": "src/**/*.ts",
  "filesScanned": 15,
  "matches": [
    {
      "path": "src/safety.ts",
      "line": 54,
      "text": "throw new ToolError(\"E_OUTSIDE_ROOT\", `path escapes repository root: ${requested}`);"
    },
    {
      "path": "src/safety.ts",
      "line": 70,
      "text": "throw new ToolError(\"E_OUTSIDE_ROOT\", `absolute paths are not allowed: ${relPath}`);"
    },
    {
      "path": "src/safety.ts",
      "line": 85,
      "text": "throw new ToolError(\"E_OUTSIDE_ROOT\", `symlink loop rejected: ${relPath}`);"
    }
  ],
  "truncated": false
}
```

### read_file

Arguments: `{"path":"src/tools/searchFiles.ts","startLine":1,"endLine":22}`

```json
{
  "path": "src/tools/searchFiles.ts",
  "totalLines": 84,
  "startLine": 1,
  "endLine": 22,
  "truncated": false,
  "content": "import { z } from \"zod\";\nimport type { McpServer } from \"@modelcontextprotocol/sdk/server/mcp.js\";\nimport type { ServerConfig } from \"../config.js\";\nimport { searchFiles } from \"../core/walk.js\";\nimport { toolErrorResult, toolOkResult } from \"../safety.js\";\n\nconst inputSchema = z.object({\n  query: z\n    .string()\n    .min(1)\n    .max(500)\n    .describe(\"Literal text to search for (no regex).\"),\n  mode: z\n    .enum([\"content\", \"path\"])\n    .optional()\n    .describe(\"content = line matches (default); path = repository-relative path matches.\"),\n  glob: z\n    .string()\n    .max(200)\n    .optional()\n    .describe(\n      \"Glob filter such as 'src/**/*.ts' or '*.md'. Matched against the repository-relative path; slash-less patterns also match basenames.\","
}
```

### read_file (path-jail check, expected error)

Arguments: `{"path":"../etc/passwd"}`

isError: `true`

```json
E_OUTSIDE_ROOT: path escapes repository root: ../etc/passwd
```

### git_info

Arguments: `{"section":"summary"}`

```json
{
  "section": "summary",
  "branch": "main",
  "head": {
    "sha": "4380179",
    "subject": "Initial commit: TypeScript stdio MCP server repo-lens-mcp",
    "author": "yqecea",
    "date": "2026-12-17T09:23:44+05:00"
  },
  "commitCount": 1,
  "dirty": false,
  "changedFiles": []
}
```

### eval_metrics

Arguments: `{"file":"examples/sample-eval-report.json"}`

`examples/sample-eval-report.json` is a small synthetic report kept in the repo to exercise the reader; the numbers are not benchmark results of this project.

```json
{
  "file": "examples/sample-eval-report.json",
  "totalMetrics": 4,
  "metrics": [
    {
      "name": "baseline.recall_at_5",
      "value": 0.62
    },
    {
      "name": "cases",
      "value": 18
    },
    {
      "name": "retrieval.mrr",
      "value": 0.71
    },
    {
      "name": "retrieval.recall_at_5",
      "value": 0.86
    }
  ],
  "truncated": false
}
```

## Resources/list

- `repo://summary` — repo-summary
- `repo://readme` — repo-readme
- `repo://eval-metrics` — repo-eval-metrics
- template `repo://file/{+path}` — repo-file

## Resource reads

### repo://summary

```json
{
  "name": "repo-lens-mcp",
  "files": 40,
  "bytes": 216939,
  "byExtension": {
    ".yml": {
      "files": 1,
      "bytes": 757
    },
    "(none)": {
      "files": 2,
      "bytes": 1109
    },
    ".md": {
      "files": 3,
      "bytes": 13915
    },
    ".ts": {
      "files": 26,
      "bytes": 90418
    },
    ".json": {
      "files": 8,
      "bytes": 110740
    }
  },
  "git": {
    "branch": "main",
    "head": "4380179",
    "dirty": false
  }
}
```

### repo://readme (first lines)

```json
# repo-lens-mcp

[![CI](https://github.com/yqecea/repo-lens-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/yqecea/repo-lens-mcp/actions/workflows/ci.yml)

A small, read-only **MCP server (stdio) in TypeScript** that gives AI coding agents
repository intelligence: file search, bounded file reads, git metadata, and eval-metric
summaries.

Built on `@modelcontextprotocol/sdk` `1.32.2`, Node.js `>= 22`, TypeScript, and Vitest.
No LLM calls, no network access, and no write operations: every tool only reads inside the
repository root you configure.

## Why

Coding agents (Claude Code, C
... [clipped for transcript: 13040 more characters in the raw MCP response]
```

### repo://file/src/index.ts

```json
{
  "path": "src/index.ts",
  "totalLines": 33,
  "startLine": 1,
  "endLine": 33,
  "truncated": false,
  "content": "#!/usr/bin/env node\nimport { StdioServerTransport } from \"@modelcontextprotocol/sdk/server/stdio.js\";\nimport { ConfigError, HELP_TEXT, helpRequested, loadConfig, VERSION } from \"./config.js\";\nimport { createServer } from \"./server.js\";\n\nasync function main(): Promise<void> {\n  const argv = process.argv.slice(2);\n  if (helpRequested(argv)) {\n    process.stdout.write(`${HELP_TEXT}\\n`);\n    return;\n  }\n\n  let cfg;\n  try {\n    cfg = loadConfig(argv);\n  } catch (err) {\n    const message = err instanceof ConfigError ? err.message : String(err);\n    process.stderr.write(`[repo-lens-mcp] ${message}\\n`);\n    process.exitCode = 2;\n    return;\n  }\n\n  con
... [clipped for transcript: 420 more characters in the raw MCP response]
```

## Prompts/list

- `explain-repo` — Onboarding prompt that tells the model to use repo://summary, search_files and git_info to explain the codebase.
- `review-change` — Review prompt that tells the model to inspect git status, recent log and changed files with read-only tools.
- `summarize-eval` — Prompt that tells the model to read numeric eval metrics with eval_metrics and report a compact table.

## Prompt fetches

### explain-repo

Arguments: `{"focus":"how the search tool guards paths"}`

```json
Explain this repository to a new engineer.

1. Read the resource repo://summary to get file counts, extensions and git state.
2. Use search_files to locate entry points, configuration and the main modules.
3. Use read_file on the most important files (README first) to confirm how things work.
4. Use git_info with section="log" to describe recent activity.

Focus your explanation on: how the search tool guards paths.

Rules: cite repository-relative paths and line numbers for claims, say when something is not visible in the repository, and do not modify any files.
```

### review-change

Arguments: `{"base":"HEAD~1"}`

```json
Review the pending code changes in this repository.

1. Call git_info with section="status" to list changed files.
2. Call git_info with section="log" to see recent commits.
3. Use read_file on each changed file to inspect the actual code.
4. Use search_files to find callers and related tests when a change looks risky.

Compare the working tree against base "HEAD~1".

Report: a short summary, concrete risks or regressions with file:line references, missing tests, and open questions. Do not modify files.
```

### summarize-eval

Arguments: `{"file":"examples/sample-eval-report.json"}`

```json
Summarize the eval metrics in examples/sample-eval-report.json.

1. Call eval_metrics with file="examples/sample-eval-report.json".
2. Present a compact markdown table of metric name and value (include units when present).
3. Point out the highest and lowest metric and any metric that looks like a regression or outlier.
4. If the report contains nested baseline/improved names, describe the differences using only the returned numbers.

Do not invent values or run scripts; use only numbers returned by eval_metrics.
```
