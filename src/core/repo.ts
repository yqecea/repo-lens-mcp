import { statSync } from "node:fs";
import { basename, join } from "node:path";
import type { ServerConfig } from "../config.js";
import { gitInfo } from "../core/git.js";
import { walkFiles } from "../core/walk.js";

export interface RepoSummary {
  name: string;
  files: number;
  bytes: number;
  byExtension: Record<string, { files: number; bytes: number }>;
  git: { branch: string | null; head: string | null; dirty: boolean } | null;
  truncated?: boolean;
}

export function repoSummary(cfg: ServerConfig): RepoSummary {
  const files = walkFiles(cfg);
  let bytes = 0;
  const byExtension: Record<string, { files: number; bytes: number }> = {};

  for (const rel of files) {
    let size = 0;
    try {
      size = statSync(join(cfg.root, rel)).size;
    } catch {
      continue;
    }
    bytes += size;
    const base = rel.slice(rel.lastIndexOf("/") + 1);
    const dot = base.lastIndexOf(".");
    const ext = dot > 0 ? base.slice(dot).toLowerCase() : "(none)";
    const bucket = byExtension[ext] ?? { files: 0, bytes: 0 };
    bucket.files += 1;
    bucket.bytes += size;
    byExtension[ext] = bucket;
  }

  let git: RepoSummary["git"] = null;
  try {
    const info = gitInfo(cfg, { section: "summary" });
    git = {
      branch: info.branch ?? null,
      head: info.head?.sha ?? null,
      dirty: info.dirty ?? false,
    };
  } catch {
    git = null;
  }

  const rootName = basename(cfg.root) || cfg.root;
  return { name: rootName, files: files.length, bytes, byExtension, git };
}
