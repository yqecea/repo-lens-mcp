import { realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";

export const SERVER_NAME = "repo-lens-mcp";
export const VERSION = "0.1.0";

export const DEFAULT_MAX_OUTPUT_BYTES = 32_768;
export const MAX_OUTPUT_BYTES_CEILING = 1_048_576;

export const IGNORED_DIRS: ReadonlySet<string> = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".turbo",
  ".worktrees",
]);

export interface Limits {
  /** Largest file searched for content matches. */
  maxSearchFileBytes: number;
  /** Largest file that read_file will open at all. */
  maxReadFileBytes: number;
  /** Maximum lines returned by a single read_file call. */
  maxReadLines: number;
  /** Default maximum matches returned by search_files. */
  maxSearchResults: number;
  /** Maximum metrics returned by eval_metrics. */
  maxEvalMetrics: number;
}

export interface ServerConfig {
  root: string;
  maxOutputBytes: number;
  ignoredDirs: ReadonlySet<string>;
  limits: Limits;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export const HELP_TEXT = `repo-lens-mcp ${VERSION}

Read-only MCP server (stdio) that exposes repository intelligence to AI agents.

Usage:
  repo-lens-mcp [--root <dir>] [--max-bytes <n>]

Options:
  --root <dir>       Repository root to serve (default: cwd; env REPO_LENS_ROOT)
  --max-bytes <n>    Soft output budget per tool call in bytes (default: 32768)
  -h, --help         Show this help and exit

Environment:
  REPO_LENS_ROOT       Same as --root
  REPO_LENS_MAX_BYTES  Same as --max-bytes

stdout carries JSON-RPC only; diagnostics go to stderr.`;

export function helpRequested(argv: readonly string[]): boolean {
  return argv.some((a) => a === "--help" || a === "-h");
}

function parsePositiveInt(raw: string, source: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new ConfigError(`E_BAD_INPUT: ${source} must be a positive integer, got "${raw}"`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ConfigError(`E_BAD_INPUT: ${source} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export function resolveRoot(input: string): string {
  const abs = resolve(input);
  let real: string;
  try {
    real = realpathSync(abs);
  } catch {
    throw new ConfigError(`E_NOT_FOUND: repository root does not exist: ${input}`);
  }
  if (!statSync(real).isDirectory()) {
    throw new ConfigError(`E_BAD_INPUT: repository root is not a directory: ${input}`);
  }
  return real;
}

export function loadConfig(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  let rootArg: string | undefined;
  let maxArg: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--root") {
      const value = argv[i + 1];
      if (value === undefined) throw new ConfigError("E_BAD_INPUT: --root requires a directory");
      rootArg = value;
      i++;
    } else if (arg.startsWith("--root=")) {
      rootArg = arg.slice("--root=".length);
    } else if (arg === "--max-bytes") {
      const value = argv[i + 1];
      if (value === undefined) throw new ConfigError("E_BAD_INPUT: --max-bytes requires a number");
      maxArg = value;
      i++;
    } else if (arg.startsWith("--max-bytes=")) {
      maxArg = arg.slice("--max-bytes=".length);
    } else {
      throw new ConfigError(`E_BAD_INPUT: unknown argument: ${arg}`);
    }
  }

  const root = resolveRoot(rootArg ?? env.REPO_LENS_ROOT ?? process.cwd());

  const rawMax = maxArg ?? env.REPO_LENS_MAX_BYTES;
  let maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES;
  if (rawMax !== undefined && rawMax !== "") {
    maxOutputBytes = parsePositiveInt(rawMax, "--max-bytes");
    if (maxOutputBytes < 1024) {
      throw new ConfigError("E_BAD_INPUT: --max-bytes must be at least 1024");
    }
    if (maxOutputBytes > MAX_OUTPUT_BYTES_CEILING) {
      throw new ConfigError(`E_BAD_INPUT: --max-bytes must be at most ${MAX_OUTPUT_BYTES_CEILING}`);
    }
  }

  return {
    root,
    maxOutputBytes,
    ignoredDirs: IGNORED_DIRS,
    limits: {
      maxSearchFileBytes: 1_048_576,
      maxReadFileBytes: 2_097_152,
      maxReadLines: 400,
      maxSearchResults: 100,
      maxEvalMetrics: 50,
    },
  };
}
