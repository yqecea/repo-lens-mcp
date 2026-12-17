import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ServerConfig } from "../config.js";
import { isBinary } from "../safety.js";

/** Walk regular files under the root, skipping ignored directories and all symlinks. */
export function walkFiles(cfg: ServerConfig): string[] {
  const files: string[] = [];
  const stack: string[] = [""];

  while (stack.length > 0) {
    const relDir = stack.pop() as string;
    const absDir = relDir === "" ? cfg.root : join(cfg.root, relDir);
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (cfg.ignoredDirs.has(entry.name)) continue;
        stack.push(rel);
      } else if (entry.isFile()) {
        files.push(rel);
      }
    }
  }

  files.sort();
  return files;
}

export function globToRegExp(glob: string): RegExp {
  const g = glob.replace(/\\/g, "/");
  let out = "";
  for (let i = 0; i < g.length; i++) {
    const ch = g[i] as string;
    if (ch === "*") {
      if (g[i + 1] === "*") {
        if (g[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if ("\\^$.|+()[]{}".includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return new RegExp(`^${out}$`);
}

/**
 * Match a repository-relative POSIX path against a glob.
 * Patterns containing "/" match the full relative path; slash-less patterns
 * also match the file basename (so "*.ts" finds src/app.ts).
 */
export function matchesGlob(relPath: string, glob?: string): boolean {
  if (!glob) return true;
  const normalized = glob.replace(/\\/g, "/");
  const re = globToRegExp(normalized);
  if (normalized.includes("/")) return re.test(relPath);
  const base = relPath.slice(relPath.lastIndexOf("/") + 1);
  return re.test(relPath) || re.test(base);
}

export interface SearchMatch {
  path: string;
  line?: number;
  text?: string;
}

export interface SearchFilesResult {
  mode: "content" | "path";
  query: string;
  glob: string | null;
  filesScanned: number;
  matches: SearchMatch[];
  truncated: boolean;
}

export interface SearchOptions {
  mode?: "content" | "path";
  glob?: string;
  maxResults?: number;
  caseSensitive?: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Literal (non-regex) search over repository paths or file contents. */
export function searchFiles(cfg: ServerConfig, query: string, opts: SearchOptions = {}): SearchFilesResult {
  const mode = opts.mode ?? "content";
  const maxResults = clamp(opts.maxResults ?? 20, 1, cfg.limits.maxSearchResults);
  const caseSensitive = opts.caseSensitive ?? false;
  const needle = caseSensitive ? query : query.toLowerCase();

  const matches: SearchMatch[] = [];
  let filesScanned = 0;
  let truncated = false;

  for (const rel of walkFiles(cfg)) {
    if (!matchesGlob(rel, opts.glob)) continue;

    if (mode === "path") {
      filesScanned++;
      const hay = caseSensitive ? rel : rel.toLowerCase();
      if (hay.includes(needle)) {
        if (matches.length >= maxResults) {
          truncated = true;
          break;
        }
        matches.push({ path: rel });
      }
      continue;
    }

    const abs = join(cfg.root, rel);
    let size: number;
    try {
      size = statSync(abs).size;
    } catch {
      continue;
    }
    if (size > cfg.limits.maxSearchFileBytes) continue;

    let buf: Buffer;
    try {
      buf = readFileSync(abs);
    } catch {
      continue;
    }
    if (isBinary(buf)) continue;
    filesScanned++;

    const lines = buf.toString("utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const text = lines[i] as string;
      const hay = caseSensitive ? text : text.toLowerCase();
      if (hay.includes(needle)) {
        if (matches.length >= maxResults) {
          truncated = true;
          break;
        }
        matches.push({
          path: rel,
          line: i + 1,
          text: text.trim().slice(0, 240),
        });
      }
    }
    if (truncated) break;
  }

  return {
    mode,
    query,
    glob: opts.glob ?? null,
    filesScanned,
    matches,
    truncated,
  };
}
