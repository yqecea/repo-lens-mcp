import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanupRoot, DIST_ENTRY, initGitRepo, makeFixtureRoot, PROJECT_ROOT } from "./helpers.js";

interface JsonContent {
  content: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

function textOf(read: { contents: Array<{ text?: string; blob?: string }> }): string {
  const first = read.contents[0];
  if (!first || typeof first.text !== "string") {
    throw new Error("resource has no text content");
  }
  return first.text;
}

describe("stdio MCP server end-to-end", () => {
  let root: string;
  let client: Client;
  let transport: StdioClientTransport;

  beforeAll(async () => {
    root = makeFixtureRoot();
    initGitRepo(root);

    transport = new StdioClientTransport({
      command: process.execPath,
      args: [DIST_ENTRY, "--root", root],
      stderr: "pipe",
    });
    client = new Client({ name: "repo-lens-integration-test", version: "0.1.0" });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
    cleanupRoot(root);
  });

  it("advertises four read-only tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "eval_metrics",
      "git_info",
      "read_file",
      "search_files",
    ]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.description?.length ?? 0).toBeGreaterThan(20);
    }
  });

  it("lists three static resources and the file template", async () => {
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri).sort()).toEqual([
      "repo://eval-metrics",
      "repo://readme",
      "repo://summary",
    ]);

    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((t) => t.uriTemplate)).toContain("repo://file/{+path}");
  });

  it("lists three prompts", async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual([
      "explain-repo",
      "review-change",
      "summarize-eval",
    ]);
  });

  it("calls search_files in content and path modes", async () => {
    const content = (await client.callTool({
      name: "search_files",
      arguments: { query: "alpha-beta-gamma", glob: "src/**/*.ts", maxResults: 5 },
    })) as JsonContent;
    expect(content.isError).toBeFalsy();
    expect(content.structuredContent).toEqual({
      mode: "content",
      query: "alpha-beta-gamma",
      glob: "src/**/*.ts",
      filesScanned: 2,
      matches: [
        { path: "src/app.ts", line: 5, text: "// search marker: alpha-beta-gamma" },
      ],
      truncated: false,
    });

    const pathMode = (await client.callTool({
      name: "search_files",
      arguments: { query: "guide", mode: "path" },
    })) as JsonContent;
    expect(pathMode.structuredContent?.matches).toEqual([{ path: "docs/guide.md" }]);
  });

  it("calls read_file and rejects path escapes", async () => {
    const ok = (await client.callTool({
      name: "read_file",
      arguments: { path: "src/app.ts", startLine: 5, endLine: 6 },
    })) as JsonContent;
    expect(ok.isError).toBeFalsy();
    expect(ok.structuredContent).toMatchObject({
      path: "src/app.ts",
      startLine: 5,
      endLine: 6,
      truncated: false,
      content: "// search marker: alpha-beta-gamma\nexport const CONFIG = {",
    });

    const escape = (await client.callTool({
      name: "read_file",
      arguments: { path: "../../etc/passwd" },
    })) as JsonContent;
    expect(escape.isError).toBe(true);
    expect(escape.content[0]?.text).toContain("E_OUTSIDE_ROOT");
  });

  it("calls git_info for summary, log and status", async () => {
    const summary = (await client.callTool({
      name: "git_info",
      arguments: { section: "summary" },
    })) as JsonContent;
    expect(summary.isError).toBeFalsy();
    expect(summary.structuredContent).toMatchObject({
      section: "summary",
      branch: "main",
      commitCount: 1,
      dirty: false,
      changedFiles: [],
      head: { subject: "Initial commit", author: "Repo Lens Test" },
    });

    const log = (await client.callTool({
      name: "git_info",
      arguments: { section: "log", limit: 5 },
    })) as JsonContent;
    expect((log.structuredContent?.commits as Array<{ subject: string }>)[0]?.subject).toBe(
      "Initial commit",
    );
  });

  it("calls eval_metrics with and without a filter", async () => {
    const filtered = (await client.callTool({
      name: "eval_metrics",
      arguments: { file: "eval-metrics.json", metric: "accuracy" },
    })) as JsonContent;
    expect(filtered.isError).toBeFalsy();
    expect(filtered.structuredContent).toEqual({
      file: "eval-metrics.json",
      totalMetrics: 1,
      metrics: [{ name: "accuracy", value: 0.91 }],
      truncated: false,
    });

    const missing = (await client.callTool({
      name: "eval_metrics",
      arguments: { file: "does-not-exist.json" },
    })) as JsonContent;
    expect(missing.isError).toBe(true);
    expect(missing.content[0]?.text).toContain("E_NOT_FOUND");
  });

  it("reads static resources and the repo://file template", async () => {
    const summary = await client.readResource({ uri: "repo://summary" });
    const summaryJson = JSON.parse(textOf(summary));
    expect(summaryJson.files).toBe(7);
    expect(summaryJson.git).toMatchObject({ branch: "main" });

    const readme = await client.readResource({ uri: "repo://readme" });
    expect(textOf(readme)).toContain("# Sample Repo");

    const evals = await client.readResource({ uri: "repo://eval-metrics" });
    expect(JSON.parse(textOf(evals)).metrics).toHaveLength(5);

    const file = await client.readResource({ uri: "repo://file/src/app.ts" });
    const fileJson = JSON.parse(textOf(file));
    expect(fileJson.path).toBe("src/app.ts");
    expect(fileJson.content).toContain("export function greet");
  });

  it("returns deterministic prompt messages referencing the tools", async () => {
    const explain = await client.getPrompt({
      name: "explain-repo",
      arguments: { focus: "the search tool" },
    });
    const explainText = String(explain.messages[0]?.content.type === "text" ? explain.messages[0].content.text : "");
    expect(explainText).toContain("repo://summary");
    expect(explainText).toContain("search_files");
    expect(explainText).toContain("the search tool");

    const review = await client.getPrompt({
      name: "review-change",
      arguments: { base: "HEAD~1" },
    });
    const reviewText = String(review.messages[0]?.content.type === "text" ? review.messages[0].content.text : "");
    expect(reviewText).toContain("git_info");
    expect(reviewText).toContain("HEAD~1");

    const evals = await client.getPrompt({
      name: "summarize-eval",
      arguments: { file: "eval-metrics.json" },
    });
    const evalText = String(evals.messages[0]?.content.type === "text" ? evals.messages[0].content.text : "");
    expect(evalText).toContain("eval_metrics");
  });

  it("reports package version and bin consistent with the built entry point", () => {
    const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as {
      version: string;
      bin: Record<string, string>;
    };
    expect(pkg.version).toBe("0.1.0");
    expect(pkg.bin["repo-lens-mcp"]).toBe("dist/index.js");
  });
});
