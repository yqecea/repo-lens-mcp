import { readFileSync, statSync, type Stats } from "node:fs";
import type { ServerConfig } from "../config.js";
import { fitJsonString, fsErrorToToolError, isBinary, resolveInRoot, ToolError } from "../safety.js";

export interface ReadFileResult {
  path: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  truncated: boolean;
  content: string;
}

/** Read a line range from a repository file with path-jail, binary and size guards. */
export function readFileSlice(
  cfg: ServerConfig,
  relPath: string,
  startLine?: number,
  endLine?: number,
): ReadFileResult {
  const { abs, rel } = resolveInRoot(cfg.root, relPath);
  let st: Stats;
  let buf: Buffer;
  try {
    st = statSync(abs);
    if (st.isDirectory()) {
      throw new ToolError("E_BAD_INPUT", `path is a directory: ${rel}`);
    }
    if (st.size > cfg.limits.maxReadFileBytes) {
      throw new ToolError(
        "E_TOO_LARGE",
        `file is ${st.size} bytes (limit ${cfg.limits.maxReadFileBytes}): ${rel}`,
      );
    }
    buf = readFileSync(abs);
  } catch (err) {
    throw fsErrorToToolError(err, rel);
  }
  if (isBinary(buf)) {
    throw new ToolError("E_BINARY", `file looks binary: ${rel}`);
  }

  const text = buf.toString("utf8");
  const rawLines = text.length === 0 ? [] : text.replace(/\r?\n$/, "").split(/\r?\n/);
  const totalLines = rawLines.length;

  const start = startLine ?? 1;
  if (!Number.isInteger(start) || start < 1) {
    throw new ToolError("E_BAD_INPUT", "startLine must be an integer >= 1");
  }
  if (endLine !== undefined && (!Number.isInteger(endLine) || endLine < 1)) {
    throw new ToolError("E_BAD_INPUT", "endLine must be an integer >= 1");
  }

  if (totalLines === 0) {
    if (startLine !== undefined && start > 1) {
      throw new ToolError("E_BAD_INPUT", `startLine ${start} is beyond end of file (0 lines)`);
    }
    return { path: rel, totalLines: 0, startLine: 1, endLine: 0, truncated: false, content: "" };
  }

  if (start > totalLines) {
    throw new ToolError("E_BAD_INPUT", `startLine ${start} is beyond end of file (${totalLines} lines)`);
  }
  if (endLine !== undefined && endLine < start) {
    throw new ToolError("E_BAD_INPUT", "endLine must be >= startLine");
  }

  const requestedEnd = endLine ?? totalLines;
  const cappedEnd = Math.min(requestedEnd, start + cfg.limits.maxReadLines - 1, totalLines);
  let truncated = endLine !== undefined ? cappedEnd < endLine : cappedEnd < totalLines;

  let content = rawLines.slice(start - 1, cappedEnd).join("\n");
  const byteBudget = Math.max(cfg.maxOutputBytes - 400, 256);
  const fitted = fitJsonString(content, byteBudget);
  if (fitted.truncated) {
    content = fitted.text;
    truncated = true;
  }

  return {
    path: rel,
    totalLines,
    startLine: start,
    endLine: cappedEnd,
    truncated,
    content,
  };
}
