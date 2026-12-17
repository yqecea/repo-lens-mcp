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

function matchSegment(pattern: string, segment: string): boolean {
  let pi = 0;
  let si = 0;
  let starIndex = -1;
  let starMatch = 0;
  while (si < segment.length) {
    if (pi < pattern.length && (pattern[pi] === "?" || pattern[pi] === segment[si])) {
      pi++;
      si++;
    } else if (pi < pattern.length && pattern[pi] === "*") {
      starIndex = pi;
      starMatch = si;
      pi++;
    } else if (starIndex !== -1) {
      pi = starIndex + 1;
      starMatch++;
      si = starMatch;
    } else {
      return false;
    }
  }
  while (pi < pattern.length && pattern[pi] === "*") pi++;
  return pi === pattern.length;
}

function matchSegments(patternSegments: string[], pathSegments: string[]): boolean {
  const memo = new Map<number, boolean>();
  const width = pathSegments.length + 1;
  const go = (pi: number, si: number): boolean => {
    const key = pi * width + si;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    let result: boolean;
    if (pi === patternSegments.length) {
      result = si === pathSegments.length;
    } else if (patternSegments[pi] === "**") {
      result = go(pi + 1, si) || (si < pathSegments.length && go(pi, si + 1));
    } else if (si === pathSegments.length) {
      result = false;
    } else {
      result =
        matchSegment(patternSegments[pi] as string, pathSegments[si] as string) &&
        go(pi + 1, si + 1);
    }

    memo.set(key, result);
    return result;
  };
  return go(0, 0);
}

/**
 * Match a repository-relative POSIX path against a glob ("*", "**", "?").
 * Uses a memoized segment matcher, so repeated "**" patterns stay linear-ish
 * and cannot trigger regular-expression backtracking.
 * Patterns containing "/" match the full relative path; slash-less patterns
 * also match the file basename (so "*.ts" finds src/app.ts).
 */
export function matchesGlob(relPath: string, glob?: string): boolean {
  if (!glob) return true;
  const normalized = glob.replace(/\\/g, "/").replace(/^\/+/, "");
  const patternSegments = normalized.split("/");
  const pathSegments = relPath.split("/");
  if (normalized.includes("/")) {
    return matchSegments(patternSegments, pathSegments);
  }
  const basename = pathSegments[pathSegments.length - 1] as string;
  return matchSegments(patternSegments, [basename]) || matchSegments(patternSegments, pathSegments);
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
