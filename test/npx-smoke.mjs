
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "npx",
  args: ["-y", "--allow-remote=root", "https://github.com/anpicasso/peru-consultas/archive/refs/tags/v1.1.1.tar.gz", "peru-consultas"],
  env: { ...process.env, BYPARR_URL: "http://127.0.0.1:8191", BYPARR_PROXY: "http://tailscale-proxy:1055" },
  cwd: "/home/xithus/workspace/peru-consultas",
});
const client = new Client({ name: "smoke", version: "0.0.1" });
await client.connect(transport);
const tools = await client.listTools();
console.log("TOOLS:", tools.tools.map(t => t.name).join(", "));
const res = await client.callTool({ name: "lookup_vehicle", arguments: { plate: "cbf268" } });
console.log("isError:", !!res.isError, "| hasImage:", res.content.some(c => c.type === "image"));
await client.close();
