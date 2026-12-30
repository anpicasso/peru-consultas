
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const transport = new StreamableHTTPClientTransport("http://127.0.0.1:8344/mcp");
const client = new Client({ name: "smoke", version: "0.0.1" });
await client.connect(transport);
const tools = await client.listTools();
console.log("TOOLS:", tools.tools.map(t => t.name).join(", "));
const res = await client.callTool({ name: "lookup_vehicle", arguments: { plate: "cbf268" } }, undefined, { timeout: 240_000 });
console.log("isError:", !!res.isError, "| hasImage:", res.content.some(c => c.type === "image"),
  "| textHead:", res.content[0].text.slice(0, 80));
await client.close();
