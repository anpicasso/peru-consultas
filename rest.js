#!/usr/bin/env node
// peru-consultas REST API. Same engine as the MCP server (peru-consultas serve).
// GET /osiptel/lines/:dni · GET /sunarp/vehicle/:plate · GET /health
import { createServer as createHttpServer } from "node:http";
import { createOsiptelProvider } from "./providers/osiptel.js";
import { createSunarpProvider } from "./providers/sunarp.js";
import { normalizeProxy } from "./byparr.js";

function send(response, status, body) {
  const text = JSON.stringify(body);
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(text);
}

function sendProviderError(response, cause) {
  const code = cause?.name === "ProviderError" ? cause.code : "BYPARR_UNREACHABLE";
  const status = cause?.name === "ProviderError" ? cause.status : 502;
  send(response, status, { error: { code, message: cause?.message || String(cause) } });
}

const OSIPTEL_ROUTE = /^\/osiptel\/lines\/([^/]+)$/;
const SUNARP_ROUTE = /^\/sunarp\/vehicle\/([^/]+)$/;

export function createRestServer(env = process.env) {
  const osiptel = createOsiptelProvider(env);
  const sunarp = createSunarpProvider(env);
  return createHttpServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const path = decodeURIComponent(url.pathname);
    try {
      if (request.method !== "GET") return send(response, 405, { error: { code: "METHOD_NOT_ALLOWED", message: "GET only." } });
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
