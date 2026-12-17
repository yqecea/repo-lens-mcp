import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IGNORED_DIRS, type ServerConfig } from "../src/config.js";

const here = dirname(fileURLToPath(import.meta.url));

export const FIXTURE_DIR = join(here, "fixtures", "sample-repo");
export const PROJECT_ROOT = join(here, "..");
export const DIST_ENTRY = join(PROJECT_ROOT, "dist", "index.js");

/** Copy the committed sample fixture into a fresh temp dir and add ignored dirs. */
export function makeFixtureRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "repo-lens-test-"));
  cpSync(FIXTURE_DIR, root, { recursive: true });

  mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
  writeFileSync(
    join(root, "node_modules", "pkg", "index.js"),
    "export const marker = 'alpha-beta-gamma';\n",
  );

  mkdirSync(join(root, ".git"), { recursive: true });
  writeFileSync(join(root, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n");

  return root;
}

export function makeConfig(root: string, overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    root,
    maxOutputBytes: 32_768,
    ignoredDirs: IGNORED_DIRS,
    limits: {
      maxSearchFileBytes: 1_048_576,
      maxReadFileBytes: 2_097_152,
      maxReadLines: 400,
      maxSearchResults: 100,
      maxEvalMetrics: 50,
    },
    ...overrides,
  };
}

function runGit(root: string, args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Turn a fixture root into a real git repository with one commit on main. */
export function initGitRepo(root: string): void {
  rmSync(join(root, ".git"), { recursive: true, force: true });
  runGit(root, ["init", "-b", "main", "-q"]);
  runGit(root, ["config", "user.name", "Repo Lens Test"]);
  runGit(root, ["config", "user.email", "repo-lens-test@example.invalid"]);
  runGit(root, ["config", "commit.gpgsign", "false"]);
  runGit(root, ["add", "-A", "-f"]);
  runGit(root, ["commit", "-q", "-m", "Initial commit"]);
}

export function git(root: string, ...args: string[]): string {
  return runGit(root, args);
}

export function cleanupRoot(root: string): void {
  rmSync(root, { recursive: true, force: true });
}
