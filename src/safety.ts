import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

export class ToolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ToolError";
    this.code = code;
  }
}

export interface ToolOkResult {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
}

export interface ToolErrorResult {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  isError: true;
}

export function toolOkResult(payload: object, text?: string): ToolOkResult {
  return {
    content: [{ type: "text", text: text ?? JSON.stringify(payload, null, 2) }],
    structuredContent: payload as Record<string, unknown>,
  };
}

export function fsErrorToToolError(err: unknown, rel: string): ToolError {
  if (err instanceof ToolError) return err;
  const code = (err as NodeJS.ErrnoException | null)?.code;
  switch (code) {
    case "EACCES":
    case "EPERM":
      return new ToolError("E_PERMISSION", `permission denied: ${rel}`);
    case "ENOENT":
    case "ENOTDIR":
      return new ToolError("E_NOT_FOUND", `path not found: ${rel}`);
    case "EISDIR":
      return new ToolError("E_BAD_INPUT", `path is a directory: ${rel}`);
    case "ELOOP":
      return new ToolError("E_OUTSIDE_ROOT", `symlink loop rejected: ${rel}`);
    default:
      return new ToolError(
        "E_INTERNAL",
        `filesystem error while accessing ${rel}${code ? ` (${code})` : ""}`,
      );
  }
}

export function toolErrorResult(err: unknown): ToolErrorResult {
  if (err instanceof ToolError) {
    return {
      isError: true,
      content: [{ type: "text", text: `${err.code}: ${err.message}` }],
    };
  }
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: code ? `E_INTERNAL: filesystem error (${code})` : "E_INTERNAL: unexpected server error",
      },
    ],
  };
}

export function toPosix(path: string): string {
  return sep === "/" ? path : path.split(sep).join("/");
}

function ensureInside(root: string, abs: string, requested: string): void {
  const rel = relative(root, abs);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new ToolError("E_OUTSIDE_ROOT", `path escapes repository root: ${requested}`);
  }
}

/**
 * Resolve a repository-relative path against the real root and reject anything
 * that escapes it, including symlinks whose target lies outside the root.
 */
export function resolveInRoot(root: string, relPath: string): { abs: string; rel: string } {
  if (typeof relPath !== "string" || relPath.trim() === "") {
    throw new ToolError("E_BAD_INPUT", "path must be a non-empty string");
  }
  if (relPath.includes("\0")) {
    throw new ToolError("E_BAD_INPUT", "path must not contain NUL bytes");
  }
  if (isAbsolute(relPath) || /^[A-Za-z]:[\\/]/.test(relPath)) {
    throw new ToolError("E_OUTSIDE_ROOT", `absolute paths are not allowed: ${relPath}`);
  }

  const abs = resolve(root, relPath);
  ensureInside(root, abs, relPath);

  let real: string;
  try {
    real = realpathSync(abs);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new ToolError("E_NOT_FOUND", `path not found: ${relPath}`);
    }
    if (code === "ELOOP") {
      throw new ToolError("E_OUTSIDE_ROOT", `symlink loop rejected: ${relPath}`);
    }
    throw fsErrorToToolError(err, relPath);
  }

  ensureInside(root, real, relPath);
  return { abs: real, rel: toPosix(relative(root, real)) };
}

/** Heuristic: a NUL byte in the first 8 KiB marks a file as binary. */
export function isBinary(buf: Buffer): boolean {
  const head = buf.subarray(0, 8192);
  return head.includes(0);
}

/** Trim a string so its UTF-8 encoding fits within maxBytes without splitting a code point. */
export function truncateUtf8(input: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (Buffer.byteLength(input, "utf8") <= maxBytes) return input;
  const buf = Buffer.from(input, "utf8");
  const decoded = new TextDecoder("utf-8", { fatal: false }).decode(buf.subarray(0, maxBytes));
  return decoded.replace(/\uFFFD+$/u, "");
}

/**
 * Trim a string so its JSON-encoded form (quotes and escapes included) fits
 * within budgetBytes. Used to keep serialized tool payloads under --max-bytes.
 */
export function fitJsonString(content: string, budgetBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(JSON.stringify(content), "utf8") <= budgetBytes) {
    return { text: content, truncated: false };
  }
  let lo = 0;
  let hi = content.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const bytes = Buffer.byteLength(JSON.stringify(content.slice(0, mid)), "utf8");
    if (bytes <= budgetBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return { text: content.slice(0, lo), truncated: true };
}
