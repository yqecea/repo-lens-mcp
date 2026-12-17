import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { matchesGlob, searchFiles, walkFiles } from "../src/core/walk.js";
import { cleanupRoot, makeConfig, makeFixtureRoot } from "./helpers.js";

describe("walkFiles", () => {
  let root: string;

  beforeAll(() => {
    root = makeFixtureRoot();
  });

  afterAll(() => {
    cleanupRoot(root);
  });

  it("returns sorted repository-relative files and skips ignored dirs", () => {
    const files = walkFiles(makeConfig(root));
    expect(files).toEqual([
      "README.md",
      "docs/guide.md",
      "eval-array.json",
      "eval-metrics-list.json",
      "eval-metrics.json",
      "src/app.ts",
      "src/util.ts",
    ]);
    expect(files.some((f) => f.startsWith("node_modules/"))).toBe(false);
    expect(files.some((f) => f.startsWith(".git/"))).toBe(false);
  });

  it("skips symlinks inside the repository", () => {
    const probeRoot = makeFixtureRoot();
    try {
      symlinkSync(join(probeRoot, "README.md"), join(probeRoot, "linked.md"));
      const files = walkFiles(makeConfig(probeRoot));
      expect(files).not.toContain("linked.md");
    } finally {
      cleanupRoot(probeRoot);
    }
  });
});

describe("globs", () => {
  it("matches slash-less patterns against basenames", () => {
    expect(matchesGlob("src/app.ts", "*.ts")).toBe(true);
    expect(matchesGlob("src/app.js", "*.ts")).toBe(false);
    expect(matchesGlob("README.md", "*.md")).toBe(true);
  });

  it("matches path patterns including globstar", () => {
    expect(matchesGlob("src/app.ts", "src/**/*.ts")).toBe(true);
    expect(matchesGlob("src/nested/deep/x.ts", "src/**/*.ts")).toBe(true);
    expect(matchesGlob("docs/guide.md", "src/**/*.ts")).toBe(false);
    expect(matchesGlob("docs/guide.md", "docs/*.md")).toBe(true);
    expect(matchesGlob("docs/a/b.md", "docs/*.md")).toBe(false);
    expect(matchesGlob("src/app.ts", "src/*.ts")).toBe(true);
    expect(matchesGlob("src/nested/x.ts", "src/*.ts")).toBe(false);
  });

  it("treats regex metacharacters in globs literally", () => {
    expect(matchesGlob("a+b.ts", "a+b.ts")).toBe(true);
    expect(matchesGlob("aab.ts", "a+b.ts")).toBe(false);
  });

  it("does not backtrack catastrophically on repeated globstar patterns", () => {
    const glob = "**/".repeat(10) + "*.ts";
    const target = "a/".repeat(20) + "x.tsX";
    const started = Date.now();
    expect(matchesGlob(target, glob)).toBe(false);
    expect(Date.now() - started).toBeLessThan(100);
  });

  it("matches globstar against zero segments", () => {
    expect(matchesGlob("app.ts", "**/*.ts")).toBe(true);
    expect(matchesGlob("app.ts", "src/**")).toBe(false);
    expect(matchesGlob("src/app.ts", "src/**")).toBe(true);
  });
});

describe("searchFiles", () => {
  let root: string;

  beforeAll(() => {
    root = makeFixtureRoot();
  });

  afterAll(() => {
    cleanupRoot(root);
  });

  it("finds literal content matches with line numbers (case-insensitive by default)", () => {
    const result = searchFiles(makeConfig(root), "alpha-beta-gamma");
    expect(result.mode).toBe("content");
    expect(result.truncated).toBe(false);
    expect(result.matches).toEqual([
      { path: "docs/guide.md", line: 5, text: "Set ALPHA-BETA-GAMMA as the marker." },
      { path: "src/app.ts", line: 5, text: "// search marker: alpha-beta-gamma" },
    ]);
    expect(result.filesScanned).toBe(7);
  });

  it("respects caseSensitive and glob filters", () => {
    const sensitive = searchFiles(makeConfig(root), "ALPHA-BETA-GAMMA", {
      caseSensitive: true,
    });
    expect(sensitive.matches.map((m) => m.path)).toEqual(["docs/guide.md"]);

    const scoped = searchFiles(makeConfig(root), "alpha-beta-gamma", { glob: "src/**/*.ts" });
    expect(scoped.matches.map((m) => m.path)).toEqual(["src/app.ts"]);
    expect(scoped.filesScanned).toBe(2);
    expect(scoped.glob).toBe("src/**/*.ts");
  });

  it("supports path mode", () => {
    const result = searchFiles(makeConfig(root), "guide", { mode: "path" });
    expect(result.matches).toEqual([{ path: "docs/guide.md" }]);
  });

  it("marks truncated when maxResults is reached", () => {
    const result = searchFiles(makeConfig(root), "the", { maxResults: 1 });
    expect(result.matches).toHaveLength(1);
    expect(result.truncated).toBe(true);
  });

  it("skips binary and oversized files", () => {
    const probeRoot = makeFixtureRoot();
    try {
      writeFileSync(join(probeRoot, "binary.dat"), Buffer.from([0x6e, 0x65, 0x65, 0x64, 0x00, 0x6c, 0x65]));
      const result = searchFiles(makeConfig(probeRoot), "needle");
      expect(result.matches).toEqual([]);
      expect(result.filesScanned).toBe(7);
    } finally {
      cleanupRoot(probeRoot);
    }
  });
});
