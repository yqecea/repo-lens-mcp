import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSlice } from "../src/core/files.js";
import { ToolError } from "../src/safety.js";
import { cleanupRoot, makeConfig, makeFixtureRoot } from "./helpers.js";

function expectToolError(fn: () => unknown, code: string): void {
  try {
    fn();
    throw new Error("expected ToolError");
  } catch (err) {
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe(code);
  }
}

describe("readFileSlice", () => {
  let root: string;

  beforeAll(() => {
    root = makeFixtureRoot();
  });

  afterAll(() => {
    cleanupRoot(root);
  });

  it("returns the whole fixture file by default", () => {
    const result = readFileSlice(makeConfig(root), "src/app.ts");
    expect(result.path).toBe("src/app.ts");
    expect(result.totalLines).toBe(9);
    expect(result.startLine).toBe(1);
    expect(result.endLine).toBe(9);
    expect(result.truncated).toBe(false);
    expect(result.content).toContain("export function greet");
    expect(result.content.split("\n")).toHaveLength(9);
  });

  it("returns a requested line range", () => {
    const result = readFileSlice(makeConfig(root), "src/app.ts", 5, 6);
    expect(result.startLine).toBe(5);
    expect(result.endLine).toBe(6);
    expect(result.truncated).toBe(false);
    expect(result.content).toBe("// search marker: alpha-beta-gamma\nexport const CONFIG = {");
  });

  it("clamps an endLine beyond EOF and marks truncated", () => {
    const result = readFileSlice(makeConfig(root), "src/app.ts", 8, 50);
    expect(result.endLine).toBe(9);
    expect(result.truncated).toBe(true);
  });

  it("caps a long range at 400 lines", () => {
    const probeRoot = makeFixtureRoot();
    try {
      const lines = Array.from({ length: 500 }, (_, i) => `line ${i + 1}`);
      writeFileSync(join(probeRoot, "long.txt"), `${lines.join("\n")}\n`);
      const result = readFileSlice(makeConfig(probeRoot), "long.txt");
      expect(result.totalLines).toBe(500);
      expect(result.endLine).toBe(400);
      expect(result.truncated).toBe(true);
      expect(result.content.split("\n")).toHaveLength(400);
      expect(result.content.endsWith("line 400")).toBe(true);
    } finally {
      cleanupRoot(probeRoot);
    }
  });

  it("clips content to the byte budget even after JSON escaping", () => {
    const probeRoot = makeFixtureRoot();
    try {
      writeFileSync(join(probeRoot, "wide.txt"), `${"x".repeat(4000)}\nshort\n`);
      const cfg = makeConfig(probeRoot, { maxOutputBytes: 1024 });
      const result = readFileSlice(cfg, "wide.txt");
      expect(result.truncated).toBe(true);
      expect(Buffer.byteLength(JSON.stringify(result, null, 2), "utf8")).toBeLessThanOrEqual(1024);

      writeFileSync(join(probeRoot, "quotes.txt"), '"'.repeat(30_000));
      const quoted = readFileSlice(makeConfig(probeRoot), "quotes.txt");
      expect(quoted.truncated).toBe(true);
      expect(quoted.content.length).toBeLessThan(30_000);
      expect(Buffer.byteLength(JSON.stringify(quoted, null, 2), "utf8")).toBeLessThanOrEqual(32_768);
    } finally {
      cleanupRoot(probeRoot);
    }
  });

  it("maps permission errors to E_PERMISSION without leaking the host path", () => {
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const probeRoot = makeFixtureRoot();
    try {
      const secret = join(probeRoot, "secret.txt");
      writeFileSync(secret, "top secret\n");
      chmodSync(secret, 0o000);
      try {
        readFileSlice(makeConfig(probeRoot), "secret.txt");
        throw new Error("expected ToolError");
      } catch (err) {
        expect(err).toBeInstanceOf(ToolError);
        expect((err as ToolError).code).toBe("E_PERMISSION");
        expect((err as ToolError).message).not.toContain(probeRoot);
      }
    } finally {
      chmodSync(join(probeRoot, "secret.txt"), 0o600);
      cleanupRoot(probeRoot);
    }
  });

  it("handles an empty file", () => {
    const probeRoot = makeFixtureRoot();
    try {
      writeFileSync(join(probeRoot, "empty.txt"), "");
      const result = readFileSlice(makeConfig(probeRoot), "empty.txt");
      expect(result).toMatchObject({
        totalLines: 0,
        startLine: 1,
        endLine: 0,
        truncated: false,
        content: "",
      });
    } finally {
      cleanupRoot(probeRoot);
    }
  });

  it("rejects binary, oversized, directory and missing paths", () => {
    const probeRoot = makeFixtureRoot();
    try {
      writeFileSync(join(probeRoot, "binary.dat"), Buffer.from([0x01, 0x02, 0x00, 0x03]));
      writeFileSync(join(probeRoot, "big.txt"), "x".repeat(2_100_000));
      const cfg = makeConfig(probeRoot);

      expectToolError(() => readFileSlice(cfg, "binary.dat"), "E_BINARY");
      expectToolError(() => readFileSlice(cfg, "big.txt"), "E_TOO_LARGE");
      expectToolError(() => readFileSlice(cfg, "src"), "E_BAD_INPUT");
      expectToolError(() => readFileSlice(cfg, "nope.txt"), "E_NOT_FOUND");
      expectToolError(() => readFileSlice(cfg, "src/app.ts", 0), "E_BAD_INPUT");
      expectToolError(() => readFileSlice(cfg, "src/app.ts", 5, 2), "E_BAD_INPUT");
      expectToolError(() => readFileSlice(cfg, "src/app.ts", 100), "E_BAD_INPUT");
    } finally {
      cleanupRoot(probeRoot);
    }
  });
});
