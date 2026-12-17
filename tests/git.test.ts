import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gitInfo } from "../src/core/git.js";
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
});
