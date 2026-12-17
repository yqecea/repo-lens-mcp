#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConfigError, HELP_TEXT, helpRequested, loadConfig, VERSION } from "./config.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (helpRequested(argv)) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return;
  }

  let cfg;
  try {
    cfg = loadConfig(argv);
  } catch (err) {
    const message = err instanceof ConfigError ? err.message : String(err);
    process.stderr.write(`[repo-lens-mcp] ${message}\n`);
    process.exitCode = 2;
    return;
  }

  const server = createServer(cfg);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`[repo-lens-mcp ${VERSION}] serving ${cfg.root} over stdio\n`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
  process.stderr.write(`[repo-lens-mcp] fatal: ${message}\n`);
  process.exit(1);
});
