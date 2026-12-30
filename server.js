#!/usr/bin/env node
// peru-consultas MCP server (default entry). Two tools over the same providers
// the REST API uses — one engine, two faces. Requires ByparrPlus (BYPARR_URL).
// `peru-consultas serve` starts the REST API instead (which also serves the
// same MCP over streamable HTTP at /mcp).
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

function cliFlag(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const isMain = (() => {
  try { return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; }
  catch { return false; }
})();

if (process.argv[2] === "serve") {
  // `peru-consultas serve` → REST + MCP-over-HTTP; plain `peru-consultas` → MCP stdio.
  if (cliFlag("proxy")) process.env.BYPARR_PROXY = cliFlag("proxy");
  await import("./rest.js");
} else if (isMain) {
  try {
    const { buildMcpServer } = await import("./mcp_server.js");
    const server = buildMcpServer();
    await server.connect(new StdioServerTransport());
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
