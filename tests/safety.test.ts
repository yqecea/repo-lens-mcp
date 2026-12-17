import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig, resolveRoot, ConfigError } from "../src/config.js";
import { isBinary, resolveInRoot, toPosix, ToolError, toolErrorResult, truncateUtf8 } from "../src/safety.js";
import { cleanupRoot, makeFixtureRoot } from "./helpers.js";

describe("safety: resolveInRoot", () => {
  let root: string;
  let outsideDir: string;

  beforeAll(() => {
    root = makeFixtureRoot();
    outsideDir = mkdtempSync(join(tmpdir(), "repo-lens-outside-"));
    writeFileSync(join(outsideDir, "secret.txt"), "outside secret\n");
    symlinkSync(join(outsideDir, "secret.txt"), join(root, "escape.txt"));
    symlinkSync(join(root, "README.md"), join(root, "readme-link.md"));
  });

  afterAll(() => {
    cleanupRoot(root);
    rmSync(outsideDir, { recursive: true, force: true });
  });

  it("resolves a repository-relative file", () => {
    const { abs, rel } = resolveInRoot(root, "src/app.ts");
    expect(rel).toBe("src/app.ts");
    expect(abs.startsWith(root)).toBe(true);
  });

  it("resolves a symlink whose target stays inside the root", () => {
    const { rel } = resolveInRoot(root, "readme-link.md");
    expect(rel).toBe("README.md");
  });

  it("rejects parent traversal", () => {
    expect(() => resolveInRoot(root, "../outside.txt")).toThrowError(ToolError);
    try {
      resolveInRoot(root, "../outside.txt");
    } catch (err) {
      expect((err as ToolError).code).toBe("E_OUTSIDE_ROOT");
    }
  });

  it("rejects nested traversal back to the parent", () => {
    try {
      resolveInRoot(root, "src/../../etc/passwd");
      throw new Error("should not reach");
    } catch (err) {
      expect((err as ToolError).code).toBe("E_OUTSIDE_ROOT");
    }
  });

  it("rejects absolute paths", () => {
    try {
      resolveInRoot(root, "/etc/passwd");
      throw new Error("should not reach");
    } catch (err) {
      expect((err as ToolError).code).toBe("E_OUTSIDE_ROOT");
    }
  });

  it("rejects the repository root itself", () => {
    try {
      resolveInRoot(root, ".");
      throw new Error("should not reach");
    } catch (err) {
      expect((err as ToolError).code).toBe("E_OUTSIDE_ROOT");
    }
  });

  it("rejects an empty path and NUL bytes", () => {
    for (const bad of ["", "   ", "src/app.ts\0.txt"]) {
      try {
        resolveInRoot(root, bad);
        throw new Error("should not reach");
      } catch (err) {
        expect((err as ToolError).code).toBe("E_BAD_INPUT");
      }
    }
  });

  it("rejects a symlink that points outside the root", () => {
    try {
      resolveInRoot(root, "escape.txt");
      throw new Error("should not reach");
    } catch (err) {
      expect((err as ToolError).code).toBe("E_OUTSIDE_ROOT");
    }
  });

  it("reports a missing file as E_NOT_FOUND", () => {
    try {
      resolveInRoot(root, "missing.txt");
      throw new Error("should not reach");
    } catch (err) {
      expect((err as ToolError).code).toBe("E_NOT_FOUND");
    }
  });
});

describe("safety helpers", () => {
  it("detects binary content via NUL bytes", () => {
    expect(isBinary(Buffer.from("hello world"))).toBe(false);
    expect(isBinary(Buffer.from([0x61, 0x00, 0x62]))).toBe(true);
  });

  it("truncates UTF-8 without exceeding the byte budget or splitting characters", () => {
    expect(truncateUtf8("abc", 10)).toBe("abc");
    const input = "héllo wörld ".repeat(20);
    const out = truncateUtf8(input, 25);
    expect(Buffer.byteLength(out, "utf8")).toBeLessThanOrEqual(25);
    expect(out).not.toContain("\uFFFD");
    expect(input.startsWith(out)).toBe(true);
  });

  it("converts path separators to POSIX", () => {
    expect(toPosix("a/b/c")).toBe("a/b/c");
  });

  it("does not leak host paths or raw messages for unexpected tool errors", () => {
    const errno = Object.assign(new Error("EACCES: open '/home/secret/file'"), { code: "EACCES" });
    expect(toolErrorResult(errno).content[0]?.text).toBe("E_INTERNAL: filesystem error (EACCES)");
    const generic = new Error("boom at /home/secret/file");
    expect(toolErrorResult(generic).content[0]?.text).toBe("E_INTERNAL: unexpected server error");
  });
});

describe("config", () => {
  it("loads root, defaults and explicit max bytes", () => {
    const root = makeFixtureRoot();
    try {
      const defaults = loadConfig(["--root", root], {});
      expect(defaults.root).toBe(resolveRoot(root));
      expect(defaults.maxOutputBytes).toBe(32_768);

      const custom = loadConfig([`--root=${root}`, "--max-bytes=4096"], {});
      expect(custom.maxOutputBytes).toBe(4096);

      const fromEnv = loadConfig([], { REPO_LENS_ROOT: root, REPO_LENS_MAX_BYTES: "2048" });
      expect(fromEnv.root).toBe(resolveRoot(root));
      expect(fromEnv.maxOutputBytes).toBe(2048);
    } finally {
      cleanupRoot(root);
    }
  });

  it("rejects unknown flags and bad values", () => {
    const root = makeFixtureRoot();
    try {
      expect(() => loadConfig(["--root", root, "--bogus"], {})).toThrowError(ConfigError);
      expect(() => loadConfig(["--root", root, "--max-bytes", "abc"], {})).toThrowError(ConfigError);
      expect(() => loadConfig(["--root", root, "--max-bytes", "10"], {})).toThrowError(ConfigError);
      expect(() => loadConfig(["--root", join(root, "does-not-exist")], {})).toThrowError(
        ConfigError,
      );
      expect(() => loadConfig(["--root", join(root, "README.md")], {})).toThrowError(ConfigError);
    } finally {
      cleanupRoot(root);
    }
  });
});
