
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["/home/xithus/workspace/peru-consultas/server.js"],
  env: { ...process.env, BYPARR_URL: "http://127.0.0.1:8191" },
  cwd: "/home/xithus/workspace/peru-consultas",
});
const client = new Client({ name: "smoke", version: "0.0.1" });
await client.connect(transport);
const tools = await client.listTools();
console.log("TOOLS:", tools.tools.map(t => t.name).join(", "));
const res = await client.callTool({ name: "lookup_vehicle", arguments: { plate: "cbf268" } });
const text = res.content.find(c => c.type === "text").text;
const img = res.content.find(c => c.type === "image");
console.log("isError:", !!res.isError);
console.log("text head:", text.slice(0, 220));
console.log("image content:", img ? img.mimeType + " len=" + img.data.length : "NONE");
const res2 = await client.callTool({ name: "lookup_phone_lines", arguments: { dni: "00000000" } });
const text2 = res2.content.find(c => c.type === "text").text;
console.log("osiptel isError:", !!res2.isError, "| head:", text2.slice(0, 160));
await client.close();
