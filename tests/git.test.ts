import { appendFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { enforceGitBudget, gitInfo } from "../src/core/git.js";
import { ToolError } from "../src/safety.js";
import { cleanupRoot, git, initGitRepo, makeConfig, makeFixtureRoot } from "./helpers.js";

describe("gitInfo", () => {
  let root: string;

  beforeEach(() => {
    root = makeFixtureRoot();
  });

  afterEach(() => {
    cleanupRoot(root);
  });

  it("reports not-a-repo when root has no git repository", () => {
    rmSync(join(root, ".git"), { recursive: true, force: true });
    const previousCeiling = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = tmpdir();
    try {
      gitInfo(makeConfig(root));
      throw new Error("expected ToolError");
    } catch (err) {
      expect(err).toBeInstanceOf(ToolError);
      expect((err as ToolError).code).toBe("E_NOT_A_REPO");
    } finally {
      if (previousCeiling === undefined) {
        delete process.env.GIT_CEILING_DIRECTORIES;
      } else {
        process.env.GIT_CEILING_DIRECTORIES = previousCeiling;
      }
    }
  });

  it("returns a clean summary after the initial commit", () => {
    initGitRepo(root);
    const summary = gitInfo(makeConfig(root));
    expect(summary.section).toBe("summary");
    expect(summary.branch).toBe("main");
    expect(summary.commitCount).toBe(1);
    expect(summary.dirty).toBe(false);
    expect(summary.changedFiles).toEqual([]);
    expect(summary.head?.subject).toBe("Initial commit");
    expect(summary.head?.author).toBe("Repo Lens Test");
    expect(summary.head?.sha).toMatch(/^[0-9a-f]{6,}$/);
    expect(Number.isNaN(Date.parse(summary.head?.date as string))).toBe(false);
  });

  it("reports modified and untracked files", () => {
    initGitRepo(root);
    appendFileSync(join(root, "README.md"), "\nmore text\n");
    writeFileSync(join(root, "notes.txt"), "new file\n");

    const status = gitInfo(makeConfig(root), { section: "status" });
    expect(status.dirty).toBe(true);
    expect(status.changedFiles).toEqual(
      expect.arrayContaining([
        { status: "M", path: "README.md" },
        { status: "??", path: "notes.txt" },
      ]),
    );
    expect(status.changedFiles).toHaveLength(2);
  });

  it("returns recent commits with a limit", () => {
    initGitRepo(root);
    writeFileSync(join(root, "notes.txt"), "one\n");
    git(root, "add", "notes.txt");
    git(root, "commit", "-q", "-m", "Add notes");
    writeFileSync(join(root, "notes.txt"), "two\n");
    git(root, "add", "notes.txt");
    git(root, "commit", "-q", "-m", "Update notes");

    const all = gitInfo(makeConfig(root), { section: "log" });
    expect(all.commits?.map((c) => c.subject)).toEqual([
      "Update notes",
      "Add notes",
      "Initial commit",
    ]);

    const limited = gitInfo(makeConfig(root), { section: "log", limit: 1 });
    expect(limited.commits).toHaveLength(1);
    expect(limited.commits?.[0]?.subject).toBe("Update notes");
  });

  it("lists local branches and the current branch", () => {
    initGitRepo(root);
    git(root, "checkout", "-q", "-b", "feature/lens");
    const branches = gitInfo(makeConfig(root), { section: "branches" });
    expect(branches.current).toBe("feature/lens");
    expect(branches.branches?.map((b) => b.name).sort()).toEqual(["feature/lens", "main"]);
    for (const branch of branches.branches ?? []) {
      expect(branch.sha).toMatch(/^[0-9a-f]{6,}$/);
      expect(branch.date).not.toBe("");
    }
  });

  it("handles an empty repository without commits", () => {
    git(root, "init", "-b", "main", "-q");
    const summary = gitInfo(makeConfig(root));
    expect(summary.branch).toBe("main");
    expect(summary.head).toBeNull();
    expect(summary.commitCount).toBe(0);
    const log = gitInfo(makeConfig(root), { section: "log" });
    expect(log.commits).toEqual([]);
  });

  it("does not execute a repository-configured core.fsmonitor command", () => {
    initGitRepo(root);
    const marker = join(root, "fsmonitor-marker.txt");
    git(root, "config", "core.fsmonitor", `sh -c 'echo executed > ${marker}'`);
    const status = gitInfo(makeConfig(root), { section: "status" });
    expect(status.dirty).toBe(false);
    expect(existsSync(marker)).toBe(false);
  });

  it("keeps file names that contain an arrow intact", () => {
    initGitRepo(root);
    const weird = join(root, "a -> b.txt");
    writeFileSync(weird, "first\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "Add arrow-named file");
    appendFileSync(weird, "changed\n");
    const status = gitInfo(makeConfig(root), { section: "status" });
    expect(status.changedFiles).toEqual([{ status: "M", path: "a -> b.txt" }]);
  });

  it("reports a null branch on detached HEAD", () => {
    initGitRepo(root);
    git(root, "checkout", "-q", "--detach", "HEAD");
    const summary = gitInfo(makeConfig(root));
    expect(summary.branch).toBeNull();
    expect(summary.head?.subject).toBe("Initial commit");
    const branches = gitInfo(makeConfig(root), { section: "branches" });
    expect(branches.current).toBeNull();
    expect(branches.branches?.map((b) => b.name)).toEqual(["main"]);
  });

  it("enforces the output budget on log and status lists", () => {
    initGitRepo(root);
    for (let i = 1; i <= 15; i++) {
      git(root, "commit", "--allow-empty", "-q", "-m", `Empty commit number ${i}`);
    }
    for (let i = 1; i <= 30; i++) {
      writeFileSync(join(root, `untracked-file-with-a-long-name-${i}.txt`), "x\n");
    }
    const cfg = makeConfig(root, { maxOutputBytes: 1024 });

    const log = enforceGitBudget(cfg, gitInfo(cfg, { section: "log", limit: 50 }));
    expect(log.truncated).toBe(true);
    expect((log.commits ?? []).length).toBeLessThan(15);
    expect(Buffer.byteLength(JSON.stringify(log, null, 2), "utf8")).toBeLessThanOrEqual(1024);

    const status = enforceGitBudget(cfg, gitInfo(cfg, { section: "status" }));
    expect(status.truncated).toBe(true);
    expect((status.changedFiles ?? []).length).toBeLessThan(30);
    expect(Buffer.byteLength(JSON.stringify(status, null, 2), "utf8")).toBeLessThanOrEqual(1024);
  });
});
