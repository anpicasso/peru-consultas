#!/usr/bin/env node
// peru-consultas REST API. Same engine as the MCP server (peru-consultas serve).
// GET /osiptel/lines/:dni · GET /sunarp/vehicle/:plate · GET /divisas/:provider · GET /health
import { createServer as createHttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { createOsiptelProvider } from "./providers/osiptel.js";
import { createSunarpProvider } from "./providers/sunarp.js";
import { createDivisasProvider, DIVISAS_PROVIDERS } from "./providers/divisas.js";
import { normalizeProxy } from "./byparr.js";
import { buildMcpServer } from "./mcp_server.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

function send(response, status, body) {
  const text = JSON.stringify(body);
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(text);
}

function readJson(request) {
  let data = "";
  return new Promise((resolve) => {
    request.on("data", (chunk) => { data += chunk; });
    request.on("end", () => {
      try { resolve(JSON.parse(data || "{}")); } catch { resolve({}); }
    });
  });
}

function sendProviderError(response, cause) {
  if (response.writableEnded || response.headersSent) return; // /mcp already answered
  const code = cause?.name === "ProviderError" ? cause.code : "BYPARR_UNREACHABLE";
  const status = cause?.name === "ProviderError" ? cause.status : 502;
  send(response, status, { error: { code, message: cause?.message || String(cause) } });
}

const OSIPTEL_ROUTE = /^\/osiptel\/lines\/([^/]+)$/;
const SUNARP_ROUTE = /^\/sunarp\/vehicle\/([^/]+)$/;
const DIVISAS_ROUTE = /^\/divisas\/([a-z]+)$/;
const mcpSessions = new Map(); // mcp-session-id → { server, transport, last }
setInterval(() => {
  const cutoff = Date.now() - 10 * 60_000;
  for (const [id, s] of mcpSessions) {
    if (s.last < cutoff) {
      mcpSessions.delete(id);
      try { s.transport.close(); s.server.close(); } catch { /* closing */ }
    }
  }
}, 5 * 60_000).unref();

export function createRestServer(env = process.env) {
  const osiptel = createOsiptelProvider(env);
  const sunarp = createSunarpProvider(env);
  const divisas = createDivisasProvider(env);
  return createHttpServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const path = decodeURIComponent(url.pathname);
    try {
      if (path !== "/mcp" && request.method !== "GET") {
        return send(response, 405, { error: { code: "METHOD_NOT_ALLOWED", message: "GET only (POST is for /mcp)." } });
      }
      if (path === "/health") return send(response, 200, { status: "ok" });

      let match = path.match(OSIPTEL_ROUTE);
      if (match) {
        if (/\.[a-z]+$/i.test(match[1])) return send(response, 404, { error: { code: "INVALID_INPUT", message: "Unknown route." } });
        const dni = match[1].replace(/\D/g, "");
        if (!/^\d{8}$/.test(dni)) {
          return send(response, 400, { error: { code: "INVALID_INPUT", message: "dni must be an 8-digit Peruvian DNI." } });
        }
        return send(response, 200, await osiptel.query(dni, { proxy: normalizeProxy(url.searchParams.get("proxy")) }));
      }

      match = path.match(SUNARP_ROUTE);
      if (match) {
        const plate = match[1].trim().toUpperCase();
        if (!/^[A-Z0-9-]{5,12}$/.test(plate)) {
          return send(response, 400, { error: { code: "INVALID_INPUT", message: "plate must be 5-12 characters: letters, digits, hyphen." } });
        }
        return send(response, 200, await sunarp.query(plate, { proxy: normalizeProxy(url.searchParams.get("proxy")) }));
      }

      if (path === "/divisas") {
        return send(response, 200, await divisas.query(undefined, { proxy: normalizeProxy(url.searchParams.get("proxy")) }));
      }

      match = path.match(DIVISAS_ROUTE);
      if (match) {
        if (!DIVISAS_PROVIDERS.includes(match[1])) {
          return send(response, 404, { error: { code: "INVALID_INPUT", message: `provider must be one of: ${DIVISAS_PROVIDERS.join(", ")}.` } });
        }
        return send(response, 200, await divisas.query(match[1], { proxy: normalizeProxy(url.searchParams.get("proxy")) }));
      }

      // MCP over streamable HTTP, stateful like sunat-cpe's /mcp: clients keep
      // a GET SSE stream open, so sessions persist between requests.
      if (path === "/mcp") {
        if (!["POST", "GET", "DELETE"].includes(request.method ?? "")) {
          response.writeHead(405, { "Content-Type": "application/json", Allow: "GET, POST, DELETE" });
          return response.end(JSON.stringify({ error: { code: "METHOD_NOT_ALLOWED", message: "GET, POST, DELETE only." } }));
        }
        const header = request.headers["mcp-session-id"];
        let holder = typeof header === "string" ? mcpSessions.get(header) : undefined;
        if (header && !holder) {
          return send(response, 404, { error: { code: "NOT_FOUND", message: "MCP session not found." } });
        }
        if (!holder) {
          if (mcpSessions.size >= 64) {
            return send(response, 503, { error: { code: "BYPARR_UNREACHABLE", message: "Too many MCP sessions; retry shortly." } });
          }
          const server = buildMcpServer();
          const holderBox = {};
          const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (id) => {
              holderBox.id = id;
              mcpSessions.set(id, { server, transport, last: Date.now() });
            },
            onsessionclosed: (id) => mcpSessions.delete(id),
          });
          holder = { server, transport, last: Date.now() };
          await server.connect(transport);
          if (holderBox.id && mcpSessions.get(holderBox.id)) holder = mcpSessions.get(holderBox.id);
        }
        holder.last = Date.now();
        return holder.transport.handleRequest(request, response, await readJson(request));
      }

      send(response, 404, { error: { code: "NOT_FOUND", message: "Unknown route." } });
    } catch (cause) {
      sendProviderError(response, cause);
    }
  });
}

// Always listen when this module is loaded — it is only ever imported for serving.
// ponytail: REST_HOST so containers can bind 0.0.0.0 (loopback stays the default).
const port = Number(process.env.REST_PORT || 8333);
const host = process.env.REST_HOST || "127.0.0.1";
createRestServer().listen(port, host, () => {
  console.log(`peru-consultas REST listening on http://${host}:${port}`);
});
