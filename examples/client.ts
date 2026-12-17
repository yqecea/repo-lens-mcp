#!/usr/bin/env node
/**
 * Minimal, real MCP client for repo-lens-mcp.
 *
 * It spawns the built stdio server with the official SDK client transport,
 * lists tools/resources/prompts, calls every tool, reads resources and fetches
 * prompts, then prints a markdown transcript (and optionally writes it to a file).
 *
 * Usage:
 *   npm run build
 *   npx tsx examples/client.ts --root . --out demo/transcript.md
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..");

interface Options {
  root: string;
  out?: string;
  server: string;
}

function parseArgs(argv: string[]): Options | null {
  let root = projectRoot;
  let out: string | undefined;
  let server = join(projectRoot, "dist", "index.js");

  const nextValue = (flag: string, i: number): string => {
    const value = argv[i + 1];
    if (value === undefined) {
      console.error(`Missing value for ${flag}`);
      process.exit(2);
    }
    return value;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--root") {
      root = resolve(nextValue(arg, i));
      i++;
    } else if (arg.startsWith("--root=")) {
      root = resolve(arg.slice("--root=".length));
    } else if (arg === "--out") {
      out = resolve(nextValue(arg, i));
      i++;
    } else if (arg.startsWith("--out=")) {
      out = resolve(arg.slice("--out=".length));
    } else if (arg === "--server") {
      server = resolve(nextValue(arg, i));
      i++;
    } else if (arg.startsWith("--server=")) {
      server = resolve(arg.slice("--server=".length));
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: tsx examples/client.ts [--root <dir>] [--out <file>] [--server <dist/index.js>]",
      );
      return null;
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return { root, out, server };
}

function clip(text: string, max = 1200): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n... [clipped for transcript: ${text.length - max} more characters in the raw MCP response]`;
}

function block(text: string): string {
  return ["```json", text, "```"].join("\n");
}

interface CallResultLike {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

async function callToolRaw(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const result = (await client.callTool({ name, arguments: args })) as CallResultLike;
  const first = result.content?.[0];
  const text = first?.text ?? JSON.stringify(result, null, 2);
  return { text, isError: result.isError === true };
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const { text, isError } = await callToolRaw(client, name, args);
  if (isError) {
    throw new Error(`Tool ${name} returned an error: ${text}`);
  }
  return text;
}

function resourceText(read: { contents: Array<{ text?: string; blob?: string }> }): string {
  const first = read.contents[0];
  if (!first || typeof first.text !== "string") {
    throw new Error("Resource response has no text content");
  }
  return first.text;
}

function promptText(result: {
  messages: Array<{ content: { type: string; text?: string } }>;
}): string {
  const first = result.messages[0];
  if (!first || first.content.type !== "text" || typeof first.content.text !== "string") {
    throw new Error("Prompt response has no text content");
  }
  return first.content.text;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (!options) return;

  if (!existsSync(options.server)) {
    console.error(`Server entry not found: ${options.server}\nRun "npm run build" first.`);
    process.exit(1);
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [options.server, "--root", options.root],
    stderr: "pipe",
  });
  const client = new Client({ name: "repo-lens-example-client", version: "0.1.0" });

  const lines: string[] = [];
  const displayRoot = relative(process.cwd(), options.root) || ".";

  await client.connect(transport);
  try {
    lines.push("# repo-lens-mcp — live MCP client transcript");
    lines.push("");
    lines.push(`Generated: ${new Date().toISOString()}`);
    lines.push(`Client: @modelcontextprotocol/sdk \`Client\` + \`StdioClientTransport\``);
    lines.push(`Server command: \`node dist/index.js --root ${displayRoot}\``);
    lines.push(`Node: ${process.version}`);
    lines.push("");
    lines.push(
      "Every JSON block below is the raw text returned by the stdio server in this run. Long responses are clipped and marked.",
    );

    const version = client.getServerVersion();
    lines.push("");
    lines.push("## Server");
    lines.push("");
    lines.push(`- name: \`${version?.name ?? "unknown"}\`, version: \`${version?.version ?? "unknown"}\``);

    const { tools } = await client.listTools();
    lines.push("");
    lines.push("## Tools/list");
    lines.push("");
    for (const tool of tools) {
      const readOnly = tool.annotations?.readOnlyHint === true ? "read-only" : "read/write";
      lines.push(`- \`${tool.name}\` (${readOnly}) — ${tool.description ?? ""}`);
    }

    lines.push("");
    lines.push("## Tool calls");

    const searchArgs = { query: "E_OUTSIDE_ROOT", glob: "src/**/*.ts", maxResults: 3 };
    lines.push("");
    lines.push("### search_files");
    lines.push("");
    lines.push(`Arguments: \`${JSON.stringify(searchArgs)}\``);
    lines.push("");
    lines.push(block(clip(await callTool(client, "search_files", searchArgs))));

    const readArgs = { path: "src/tools/searchFiles.ts", startLine: 1, endLine: 22 };
    lines.push("");
    lines.push("### read_file");
    lines.push("");
    lines.push(`Arguments: \`${JSON.stringify(readArgs)}\``);
    lines.push("");
    lines.push(block(clip(await callTool(client, "read_file", readArgs))));

    const escapeArgs = { path: "../etc/passwd" };
    const escapeResult = await callToolRaw(client, "read_file", escapeArgs);
    lines.push("");
    lines.push("### read_file (path-jail check, expected error)");
    lines.push("");
    lines.push(`Arguments: \`${JSON.stringify(escapeArgs)}\``);
    lines.push("");
    lines.push(`isError: \`${escapeResult.isError}\``);
    lines.push("");
    lines.push(block(clip(escapeResult.text, 400)));

    const gitArgs = { section: "summary" };
    lines.push("");
    lines.push("### git_info");
    lines.push("");
    lines.push(`Arguments: \`${JSON.stringify(gitArgs)}\``);
    lines.push("");
    lines.push(block(clip(await callTool(client, "git_info", gitArgs))));

    const evalArgs = { file: "examples/sample-eval-report.json" };
    lines.push("");
    lines.push("### eval_metrics");
    lines.push("");
    lines.push(`Arguments: \`${JSON.stringify(evalArgs)}\``);
    lines.push("");
    lines.push(
      "`examples/sample-eval-report.json` is a small synthetic report kept in the repo to exercise the reader; the numbers are not benchmark results of this project.",
    );
    lines.push("");
    lines.push(block(clip(await callTool(client, "eval_metrics", evalArgs))));

    const { resources } = await client.listResources();
    const { resourceTemplates } = await client.listResourceTemplates();
    lines.push("");
    lines.push("## Resources/list");
    lines.push("");
    for (const resource of resources) {
      lines.push(`- \`${resource.uri}\` — ${resource.name}`);
    }
    for (const template of resourceTemplates) {
      lines.push(`- template \`${template.uriTemplate}\` — ${template.name}`);
    }

    lines.push("");
    lines.push("## Resource reads");
    lines.push("");
    const summaryRead = await client.readResource({ uri: "repo://summary" });
    lines.push("### repo://summary");
    lines.push("");
    lines.push(block(clip(resourceText(summaryRead), 900)));

    const readmeRead = await client.readResource({ uri: "repo://readme" });
    lines.push("");
    lines.push("### repo://readme (first lines)");
    lines.push("");
    lines.push(block(clip(resourceText(readmeRead), 600)));

    const fileRead = await client.readResource({ uri: "repo://file/src/index.ts" });
    lines.push("");
    lines.push("### repo://file/src/index.ts");
    lines.push("");
    lines.push(block(clip(resourceText(fileRead), 800)));

    const { prompts } = await client.listPrompts();
    lines.push("");
    lines.push("## Prompts/list");
    lines.push("");
    for (const prompt of prompts) {
      lines.push(`- \`${prompt.name}\` — ${prompt.description ?? ""}`);
    }

    lines.push("");
    lines.push("## Prompt fetches");
    lines.push("");
    const explain = await client.getPrompt({
      name: "explain-repo",
      arguments: { focus: "how the search tool guards paths" },
    });
    lines.push("### explain-repo");
    lines.push("");
    lines.push(`Arguments: \`${JSON.stringify({ focus: "how the search tool guards paths" })}\``);
    lines.push("");
    lines.push(block(clip(promptText(explain), 700)));

    const review = await client.getPrompt({
      name: "review-change",
      arguments: { base: "HEAD~1" },
    });
    lines.push("");
    lines.push("### review-change");
    lines.push("");
    lines.push(`Arguments: \`${JSON.stringify({ base: "HEAD~1" })}\``);
    lines.push("");
    lines.push(block(clip(promptText(review), 600)));

    const summarize = await client.getPrompt({
      name: "summarize-eval",
      arguments: { file: "examples/sample-eval-report.json" },
    });
    lines.push("");
    lines.push("### summarize-eval");
    lines.push("");
    lines.push(`Arguments: \`${JSON.stringify({ file: "examples/sample-eval-report.json" })}\``);
    lines.push("");
    lines.push(block(clip(promptText(summarize), 600)));

    const transcript = `${lines.join("\n").trimEnd()}\n`;

    if (options.out) {
      mkdirSync(dirname(options.out), { recursive: true });
      writeFileSync(options.out, transcript, "utf8");
      console.log(`Transcript written to ${options.out}`);
    }
    console.log(transcript);
  } finally {
    await client.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
