import { execFileSync } from "node:child_process";
import type { ServerConfig } from "../config.js";
import { ToolError } from "../safety.js";

export type GitSection = "summary" | "log" | "status" | "branches";

export interface GitCommit {
  sha: string;
  subject: string;
  author: string;
  date: string;
}

export interface ChangedFile {
  status: string;
  path: string;
}

export interface GitBranch {
  name: string;
  sha: string;
  date: string;
}

export interface GitInfoResult {
  section: GitSection;
  branch?: string | null;
  head?: GitCommit | null;
  commitCount?: number;
  dirty?: boolean;
  changedFiles?: ChangedFile[];
  commits?: GitCommit[];
  current?: string | null;
  branches?: GitBranch[];
  truncated?: boolean;
}

const FIELD_SEP = "\x1f";
const LOG_FORMAT = `%h${FIELD_SEP}%s${FIELD_SEP}%an${FIELD_SEP}%aI`;

function runGit(cfg: ServerConfig, args: string[]): string {
  try {
    return execFileSync(
      "git",
      [
        "-C",
        cfg.root,
        "--no-pager",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      {
        encoding: "utf8",
        timeout: 5000,
        maxBuffer: 1024 * 1024,
        env: {
          ...process.env,
          GIT_OPTIONAL_LOCKS: "0",
          GIT_TERMINAL_PROMPT: "0",
          GIT_ASKPASS: "echo",
          LC_ALL: "C",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  } catch (err) {
    const e = err as NodeJS.ErrnoException & {
      stderr?: string | Buffer;
      signal?: string | null;
      killed?: boolean;
    };
    if (e.code === "ENOENT") {
      throw new ToolError("E_GIT_UNAVAILABLE", "git executable not found on PATH");
    }
    if (e.killed || e.signal === "SIGTERM") {
      throw new ToolError("E_GIT_UNAVAILABLE", "git command timed out after 5s");
    }
    const stderr = typeof e.stderr === "string" ? e.stderr : "";
    if (/not a git repository/i.test(stderr)) {
      throw new ToolError("E_NOT_A_REPO", "root is not inside a git repository");
    }
    if (/permission denied/i.test(stderr)) {
      throw new ToolError("E_PERMISSION", "permission denied while reading git metadata");
    }
    throw new ToolError("E_GIT_UNAVAILABLE", `git ${args[0] ?? "command"} failed without usable output`);
  }
}

function ensureGitRepo(cfg: ServerConfig): void {
  let out: string;
  try {
    out = runGit(cfg, ["rev-parse", "--is-inside-work-tree"]).trim();
  } catch (err) {
    if (err instanceof ToolError) throw err;
    throw new ToolError("E_NOT_A_REPO", "root is not inside a git repository");
  }
  if (out !== "true") {
    throw new ToolError("E_NOT_A_REPO", "root is not inside a git work tree");
  }
}

function parseLog(output: string): GitCommit[] {
  const commits: GitCommit[] = [];
  for (const line of output.split("\n")) {
    if (line.trim() === "") continue;
    const [sha, subject, author, date] = line.split(FIELD_SEP);
    if (sha && subject !== undefined && author !== undefined && date !== undefined) {
      commits.push({ sha, subject, author, date });
    }
  }
  return commits;
}

function readBranch(cfg: ServerConfig): string | null {
  try {
    const name = runGit(cfg, ["symbolic-ref", "--short", "-q", "HEAD"]).trim();
    if (name !== "") return name;
  } catch {
    // detached HEAD or unborn branch; fall through
  }
  try {
    const name = runGit(cfg, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    return name === "" || name === "HEAD" ? null : name;
  } catch {
    return null;
  }
}

function readHead(cfg: ServerConfig): GitCommit | null {
  try {
    const out = parseLog(runGit(cfg, ["log", "-1", `--format=${LOG_FORMAT}`]));
    return out[0] ?? null;
  } catch {
    return null;
  }
}

function readChangedFiles(cfg: ServerConfig): ChangedFile[] {
  let out: string;
  try {
    out = runGit(cfg, ["status", "--porcelain", "-z"]);
  } catch {
    return [];
  }
  const records = out.split("\0");
  const files: ChangedFile[] = [];
  for (let i = 0; i < records.length; i++) {
    const record = records[i] as string;
    if (record === "") continue;
    const rawStatus = record.slice(0, 2).trim();
    const path = record.slice(3);
    if (path === "") continue;
    files.push({ status: rawStatus === "" ? "??" : rawStatus, path });
    // Rename/copy entries are followed by a second NUL-terminated record with the old path.
    if (rawStatus.includes("R") || rawStatus.includes("C")) i++;
  }
  return files;
}

function readCommitCount(cfg: ServerConfig): number {
  try {
    const n = Number(runGit(cfg, ["rev-list", "--count", "HEAD"]).trim());
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** Collect read-only git metadata for the configured repository root. */
export function gitInfo(
  cfg: ServerConfig,
  opts: { section?: GitSection; limit?: number } = {},
): GitInfoResult {
  ensureGitRepo(cfg);
  const section = opts.section ?? "summary";
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 50);
  const branch = readBranch(cfg);

  switch (section) {
    case "summary": {
      const head = readHead(cfg);
      const changedFiles = readChangedFiles(cfg);
      return {
        section,
        branch,
        head,
        commitCount: readCommitCount(cfg),
        dirty: changedFiles.length > 0,
        changedFiles,
      };
    }
    case "status": {
      const changedFiles = readChangedFiles(cfg);
      return { section, branch, dirty: changedFiles.length > 0, changedFiles };
    }
    case "log": {
      let commits: GitCommit[] = [];
      try {
        commits = parseLog(
          runGit(cfg, ["log", `-n${limit}`, `--format=${LOG_FORMAT}`]),
        );
      } catch (err) {
        if (err instanceof ToolError && err.code === "E_NOT_A_REPO") throw err;
        commits = [];
      }
      return { section, branch, commits };
    }
    case "branches": {
      const out = runGit(cfg, [
        "for-each-ref",
        "--sort=-committerdate",
        "--format=%(refname:short)\x1f%(objectname:short)\x1f%(committerdate:iso-strict)",
        "refs/heads",
      ]);
      const branches: GitBranch[] = [];
      for (const line of out.split("\n")) {
        if (line.trim() === "") continue;
        const [name, sha, date] = line.split(FIELD_SEP);
        if (name && sha && date) branches.push({ name, sha, date });
      }
      return { section, branch, current: branch, branches };
    }
  }
}

/** Trim the list field (setting truncated=true) until pretty JSON fits maxOutputBytes. */
export function enforceGitBudget(cfg: ServerConfig, payload: GitInfoResult): GitInfoResult {
  const fits = (candidate: GitInfoResult): boolean =>
    Buffer.byteLength(JSON.stringify(candidate, null, 2), "utf8") <= cfg.maxOutputBytes;

  if (fits(payload)) return payload;

  let current: GitInfoResult = { ...payload, truncated: true };
  const listKeys = ["changedFiles", "commits", "branches"] as const;
  for (const key of listKeys) {
    const value = current[key];
    if (value !== undefined) {
      let items = [...value];
      while (items.length > 0 && !fits({ ...current, [key]: items })) {
        items = items.slice(0, -1);
      }
      current = { ...current, [key]: items };
      break;
    }
  }
  return current;
}
