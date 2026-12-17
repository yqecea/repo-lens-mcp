import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SERVER_NAME, VERSION, type ServerConfig } from "./config.js";
import { registerPrompts } from "./prompts/index.js";
import { registerResources } from "./resources/index.js";
import { registerEvalMetrics } from "./tools/evalMetrics.js";
import { registerGitInfo } from "./tools/gitInfo.js";
import { registerReadFile } from "./tools/readFile.js";
import { registerSearchFiles } from "./tools/searchFiles.js";

export function createServer(cfg: ServerConfig): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: VERSION });

  registerSearchFiles(server, cfg);
  registerReadFile(server, cfg);
  registerGitInfo(server, cfg);
  registerEvalMetrics(server, cfg);
  registerResources(server, cfg);
  registerPrompts(server);

  return server;
}
