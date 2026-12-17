# repo-lens-mcp

[![CI](https://github.com/yqecea/repo-lens-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/yqecea/repo-lens-mcp/actions/workflows/ci.yml)

A small, read-only **MCP server (stdio) in TypeScript** that gives AI coding agents
repository intelligence: file search, bounded file reads, git metadata, and eval-metric
summaries.

Built on `@modelcontextprotocol/sdk` `1.32.2`, Node.js `>= 22`, TypeScript, and Vitest.
No LLM calls, no network access, and no write operations: every tool only reads inside the
repository root you configure.

## Why

Coding agents (Claude Code, Claude Desktop, and any other MCP client) see a shell and a
patch tool by default. Narrow, read-only tools are often a better fit for exploration:
they are deterministic, cheap, bounded, and easy to audit.

This server packages the read-only parts of a repository-intelligence workflow as a real
MCP surface:

- **4 tools** — `search_files`, `read_file`, `git_info`, `eval_metrics`
- **3 resources + 1 resource template** — `repo://summary`, `repo://readme`,
  `repo://eval-metrics`, `repo://file/{+path}`
- **3 prompts** — `explain-repo`, `review-change`, `summarize-eval`
- **Hard safety boundaries** — root jail (including symlink escapes), static ignore list,
  binary/size limits, allowlisted git subcommands, per-call output budget
- **Real tests** — 65 Vitest tests (unit + an end-to-end test that spawns the built
  server over stdio with the official SDK client)
- **Working example client** — `examples/client.ts` spawns the server, calls every tool and
  prompt, reads `repo://summary`, `repo://readme` and the file template, and writes a real
  transcript to [`demo/transcript.md`](demo/transcript.md)

## Architecture

```mermaid
flowchart LR
    C["MCP client<br/>Claude Code / Claude Desktop / example client"]
    subgraph S["repo-lens-mcp (Node, stdio JSON-RPC)"]
        T["Tools<br/>search_files · read_file · git_info · eval_metrics"]
        R["Resources<br/>repo://summary · repo://readme · repo://eval-metrics · repo://file/{+path}"]
        P["Prompts<br/>explain-repo · review-change · summarize-eval"]
        G["Safety layer<br/>root jail · ignore list · size/binary caps · output budget"]
        T --> G
        R --> G
    end
    W["walk/search<br/>literal content · path · glob"]
    F["file reader<br/>line ranges ≤ 400 lines"]
    GIT["git allowlist<br/>rev-parse · log · status · symbolic-ref · for-each-ref"]
    M["metrics parser<br/>JSON only, no execution"]

    C -->|"stdio"| S
    G --> W
    G --> F
    G --> GIT
    G --> M
    W --> Repo[("Repository root<br/>files + .git")]
    F --> Repo
    GIT --> Repo
    M --> Repo
```

### Source layout

| Path | Responsibility |
| --- | --- |
| `src/index.ts` | CLI entry point: config, stdio transport, stderr diagnostics |
| `src/server.ts` | `createServer(cfg)` registers tools, resources and prompts |
| `src/config.ts` | `--root` / `--max-bytes` parsing, env vars, ignored dirs, limits |
| `src/safety.ts` | root jail (`resolveInRoot`), binary sniffing, UTF-8 truncation, tool errors |
| `src/core/walk.ts` | deterministic file walk, glob matching, literal search |
| `src/core/files.ts` | line-range file reader with caps |
| `src/core/git.ts` | read-only git metadata via allowlisted `execFileSync` calls |
| `src/core/metrics.ts` | numeric metric extraction from JSON eval reports |
| `src/core/repo.ts` | `repo://summary` aggregation |
| `src/tools/*.ts` | tool schemas (Zod) and handlers returning JSON `structuredContent` |
| `src/resources/index.ts` | static resources + `repo://file/{+path}` template |
| `src/prompts/index.ts` | prompt texts that reference the tools and resources |
| `examples/client.ts` | real SDK client + transcript generator (`npm run demo`) |
| `tests/` | unit tests and stdio integration test |

## MCP surface

### Tools

Every tool declares `readOnlyHint: true` and returns JSON in both `content[0].text` and
`structuredContent` (validated against its Zod `outputSchema`).

| Tool | Input | Output / behavior |
| --- | --- | --- |
| `search_files` | `query` (literal string, no regex), `mode` (`content` default or `path`), `glob?`, `maxResults?` (1–100, default 20), `caseSensitive?` | `{ mode, query, glob, filesScanned, matches: [{ path, line?, text? }], truncated }`. Content mode scans lines of text files; path mode matches repository-relative paths. Glob examples: `src/**/*.ts`, `*.md`. |
| `read_file` | `path` (repo-relative), `startLine?`, `endLine?` | `{ path, totalLines, startLine, endLine, truncated, content }`. Max 400 lines per call, max 2 MiB file size, rejects binary files and paths outside the root. |
| `git_info` | `section` (`summary` default, `log`, `status`, `branches`), `limit?` (1–50, default 10 for `log`) | `summary`: branch, HEAD commit, commit count, dirty flag, changed files. `log`: recent commits. `status`: porcelain status entries. `branches`: local branches with last commit. Missing git or non-repo yields `E_GIT_UNAVAILABLE` / `E_NOT_A_REPO`. |
| `eval_metrics` | `file?` (default `eval-metrics.json`), `metric?` (exact dotted name), `limit?` (1–200, default 50) | `{ file, totalMetrics, metrics: [{ name, value, unit? }], truncated }`. Accepts `[{name, value, unit?}]`, `{ metrics: [...] }`, or any nested JSON object where numeric leaves become dotted names (`baseline.accuracy`). |

Errors are returned as MCP tool errors (`isError: true`) with a short code prefix:
`E_OUTSIDE_ROOT`, `E_NOT_FOUND`, `E_BINARY`, `E_TOO_LARGE`, `E_BAD_INPUT`,
`E_PERMISSION`, `E_GIT_UNAVAILABLE`, `E_NOT_A_REPO`, `E_INTERNAL`. No stack traces and no
host absolute paths are returned.

### Resources

| URI | MIME type | Content |
| --- | --- | --- |
| `repo://summary` | `application/json` | `{ name, files, bytes, byExtension, git }` — repository snapshot + git branch/HEAD/dirty |
| `repo://readme` | `text/markdown` | `README.md` at the root, clipped to the output budget |
| `repo://eval-metrics` | `application/json` | Same payload as `eval_metrics` with default arguments (requires `eval-metrics.json` at the root) |
| `repo://file/{+path}` | `text/plain` | Template: `repo://file/src/index.ts` returns the same JSON as `read_file` for that path (path jail applies) |

### Prompts

| Prompt | Arguments | What the prompt asks the model to do |
| --- | --- | --- |
| `explain-repo` | `focus?` | Read `repo://summary`, use `search_files`, `read_file` and `git_info` to explain the repository with path/line citations |
| `review-change` | `base?` | Inspect `git_info` status/log and read changed files; report risks with `file:line` references; modify nothing |
| `summarize-eval` | `file?` | Call `eval_metrics`, present a metric table, flag outliers; use only returned numbers |

## Quickstart

Requirements: Node.js `>= 22` (tested on Node 26 locally and in CI on Node 22/24), npm,
and `git` on `PATH` for the `git_info` tool (other tools work without git).

```bash
npm ci            # installs dependencies and runs prepare -> build
npm run typecheck # tsc --noEmit
npm test          # builds, then runs 65 Vitest tests incl. a real stdio MCP client
npm run demo      # builds, runs examples/client.ts, writes demo/transcript.md
```

Run the server directly:

```bash
# from a local clone
node dist/index.js --root /absolute/path/to/any/repo

# or during development
npm run dev -- --root /absolute/path/to/any/repo
```

`stdout` carries JSON-RPC only. Startup logs and config errors go to `stderr`.

### Configuration

| Flag | Environment variable | Default | Meaning |
| --- | --- | --- | --- |
| `--root <dir>` | `REPO_LENS_ROOT` | current working directory | Repository root to serve (resolved through `realpath`) |
| `--max-bytes <n>` | `REPO_LENS_MAX_BYTES` | `32768` | Soft byte budget per tool output (min 1024, max 1048576) |
| `--help` | — | — | Print usage and exit |

## Using it from MCP clients

The package is not published to npm; run it straight from GitHub with `npx` (the
`prepare` script builds `dist/` on install):

### Claude Code

```bash
claude mcp add repo-lens -- npx -y github:yqecea/repo-lens-mcp --root /absolute/path/to/repo
```

Or add a project-scoped `.mcp.json`:

```json
{
  "mcpServers": {
    "repo-lens": {
      "command": "npx",
      "args": ["-y", "github:yqecea/repo-lens-mcp", "--root", "/absolute/path/to/repo"]
    }
  }
}
```

### Claude Desktop

Add to `claude_desktop_config.json` (macOS:
`~/Library/Application Support/Claude/claude_desktop_config.json`, Windows:
`%APPDATA%\Claude\claude_desktop_config.json`) and restart Claude Desktop:

```json
{
  "mcpServers": {
    "repo-lens": {
      "command": "npx",
      "args": ["-y", "github:yqecea/repo-lens-mcp", "--root", "/absolute/path/to/repo"]
    }
  }
}
```

### From a local clone (no network)

```json
{
  "mcpServers": {
    "repo-lens": {
      "command": "node",
      "args": ["/absolute/path/to/repo-lens-mcp/dist/index.js", "--root", "/absolute/path/to/repo"]
    }
  }
}
```

Point `--root` at the repository the agent should inspect. One server instance serves one
root; start several instances for several repositories.

## Example client and demo

[`examples/client.ts`](examples/client.ts) is a runnable MCP client using the official SDK
`Client` and `StdioClientTransport`. It spawns the built server, lists the surface, calls
all four tools (including a deliberately escaping `read_file` call that must fail), reads
the `repo://summary`, `repo://readme` and `repo://file/src/index.ts` resources, fetches
all three prompts, and prints a markdown transcript.

```bash
npm run demo
# equivalent to: npm run build && tsx examples/client.ts --root . --out demo/transcript.md
```

The committed transcript is [`demo/transcript.md`](demo/transcript.md). It is raw output
from a real stdio MCP session against this repository — no hand-written results. Because
the transcript includes `git_info` output, re-run `npm run demo` to refresh the commit SHA
after new commits (the committed transcript was generated from commit `4380179`). The
`eval_metrics` demo reads [`examples/sample-eval-report.json`](examples/sample-eval-report.json),
a small synthetic report kept only to exercise the reader; its numbers are not benchmark
results of this project.

Example excerpt from the committed transcript (path-jail check):

```text
### read_file (path-jail check, expected error)

Arguments: `{"path":"../etc/passwd"}`

isError: `true`

E_OUTSIDE_ROOT: path escapes repository root: ../etc/passwd
```

## Tests and CI

`npm test` runs `pretest` (`npm run build`) and then Vitest:

| Test file | Covers |
| --- | --- |
| `tests/safety.test.ts` | root jail (`..`, absolute paths, symlink escape), binary sniffing, UTF-8 truncation, sanitized error results, config parsing |
| `tests/walk.test.ts` | ignore list, symlink skipping, glob matching (incl. non-backtracking globstars), content/path search, truncation, binary skipping |
| `tests/files.test.ts` | line ranges, 400-line cap, JSON-escaped byte budget, permission errors (`E_PERMISSION`, no host path), empty/binary/oversized/directory/missing files |
| `tests/git.test.ts` | real throwaway git repos: summary, status, log limit, branches, empty repo, non-repo, `core.fsmonitor` disabled, arrow-named files, detached HEAD, budget trimming |
| `tests/metrics.test.ts` | dotted flattening (objects and indexed arrays), array/`{metrics}` formats, filtering, limits, invalid JSON, traversal, budget trimming |
| `tests/integration.test.ts` | spawns `dist/index.js` over stdio with the SDK client; verifies tools, resources, template, prompts and real calls |

GitHub Actions (`.github/workflows/ci.yml`) runs `npm ci`, `typecheck`, `build`,
`npm test` and the example client on Node 22 and 24 for every push to `main` and every
pull request.

## Safety model and limitations

- **Read-only by construction.** Tools never write files, never run shell commands from
  user input, never fetch remotes and never call an LLM or any network service.
- **Root jail.** All paths are resolved against the real root and rejected if they escape
  it; existing targets are re-checked through `realpath` so symlinks pointing outside the
  root are refused. Symlinks are not followed during traversal.
- **Static ignore list.** `.git`, `node_modules`, `dist`, `build`, `coverage`, `.next`,
  `.venv`, `venv`, `__pycache__`, `.cache`, `.turbo`, `.worktrees` are skipped. This is
  intentionally simple and does not parse `.gitignore`; add project-specific ignores only
  by changing the code.
- **Size caps and output budget.** Files over 1 MiB are skipped in search; files over 2 MiB
  are refused by `read_file`; content search ignores binary files (NUL byte in the first
  8 KiB); reads are capped at 400 lines. The per-call byte budget (`--max-bytes`, default
  32 KiB) is enforced on the serialized JSON response including string escaping: list
  fields (`matches`, `commits`, `changedFiles`, `branches`, `metrics`, `byExtension`) and
  `read_file` content are trimmed with `truncated: true`.
- **Git allowlist and hardening.** Only `rev-parse`, `log`, `status`, `symbolic-ref`,
  `rev-list` and `for-each-ref` are invoked through `execFileSync` argument arrays (no
  shell), with `-c core.fsmonitor=false -c core.hooksPath=/dev/null`, `GIT_OPTIONAL_LOCKS=0`,
  `GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS=echo` and a 5 s timeout. Repository-controlled
  `core.fsmonitor` commands are therefore not executed. There is no `fetch`, `pull`,
  `checkout` or remote access. If `--root` is a subdirectory of a larger repository, git
  metadata describes the enclosing repository. Error messages from git are reduced to
  codes and generic text rather than raw stderr.
- **Search is literal.** `search_files` does substring matching, not regex or semantic
  search. Globs support `*`, `**` and `?` with a memoized segment matcher (no regex
  backtracking). Returned `text` is trimmed and clipped to 240 characters per line.
- **Metrics are data, not code.** `eval_metrics` only parses JSON; it never executes a
  report or a script. Only finite numbers become metrics; strings such as `run_id` are
  ignored (except in `{metrics: [...]}` entries where `name`/`value`/`unit` are read).
  Arrays of numbers or objects are flattened with index segments such as
  `results.0.accuracy`.
- **Trust boundary.** This is a local stdio server: anything that can spawn it can read
  files under the configured root. There is no authentication, sandboxing or multi-root
  isolation. Do not point it at directories you would not let the MCP client read.
- **Scale.** Search walks the tree on every call and reads candidate files fully; it is
  designed for small and medium repositories, not monorepos with hundreds of thousands of
  files. There is no persistent index or cache.
- **Not production infrastructure.** It is a focused, tested reference implementation of
  an MCP server, not a hosted service.

## Status

`v0.1.0` — focused reference implementation of a local, read-only MCP server, not a hosted service. Not published to npm; run it from GitHub with `npx` or from a local clone. CI is green on Node 22 and 24, and the current tree has 65 Vitest tests plus the committed stdio demo transcript.

## Links

- Repository: <https://github.com/yqecea/repo-lens-mcp>
- Raw demo transcript: [`demo/transcript.md`](demo/transcript.md)
- CI workflow: [`.github/workflows/ci.yml`](.github/workflows/ci.yml)
- Issues: <https://github.com/yqecea/repo-lens-mcp/issues>

## License

MIT — see [LICENSE](LICENSE).
