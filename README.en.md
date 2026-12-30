# peru-consultas

**Versión en español:** [README.md](./README.md)

Read-only lookups of Peruvian public services, in a single package:

| Service | Lookup | Source |
|---|---|---|
| **SUNARP** | vehicle by plate | consultavehicular.sunarp.gob.pe |
| **OSIPTEL** | mobile lines by DNI | checatuslineas.osiptel.gob.pe |
| **Exchange rates** | USD→PEN buy/sell | dichikash, kambio, megamoney, cambio mundial |

Two faces of the same engine: **REST** (for scripts/services) and **MCP** (for agents). Each site's logic lives isolated in `providers/` — REST and MCP never duplicate it.

> **Hard requirement: [ByparrPlus](https://github.com/anpicasso/ByparrPlus).** Every query runs in its stealth browser (Firefox + invisible-playwright), which solves both sites' captchas. Without ByparrPlus running, this package does not work: point `BYPARR_URL` at its `POST /v1` (and optionally `BYPARR_PROXY` to egress through a residential IP — OSIPTEL blocks datacenter IPs).

---

## Usage

### REST

```bash
BYPARR_URL=http://127.0.0.1:8191 peru-consultas serve --port 8333
# or docker (see compose.yaml)
```

```bash
# SUNARP — the plate is uppercased automatically
curl http://127.0.0.1:8333/sunarp/vehicle/cbf268
```
```jsonc
{
  "plate": "CBF268",
  "theftAlert": null,
  "registries": [{ "prefix": "OR0101", "registryId": "01", "officeId": "01",
    "officeName": "LIMA", "active": true, "plate": "CBF268", "recordNumber": "54802436" }],
  "image": "data:image/png;base64,iVBORw0K..."
}
```
The **full record** (make, model, year, color, VIN, engine, status, owner) **only exists inside `image`** — SUNARP does not return it as text. This package **does no OCR**: to read it, split the data-URI header and decode the base64 (`resp.image.split(",",1)[1]` → base64 → bytes), then hand it to your vision model.

```bash
# OSIPTEL — the DNI is reduced to digits automatically
curl http://127.0.0.1:8333/osiptel/lines/00000000
```
```jsonc
{
  "dni": "00000000",
  "lineCount": 10,
  "lines": [{ "modality": "POSTPAGO", "number": "99999****", "carrier": "TELEFONICA DEL PERU S.A.A." }],
  "queriedAt": "2026-12-30T17:54:52Z"
}
```
(OSIPTEL masks the last digits of the numbers; they are returned verbatim.)

```bash
# Exchange rates — consolidated across all 4 houses; a provider returns just that one
curl http://127.0.0.1:8333/divisas
curl http://127.0.0.1:8333/divisas/megamoney
```
```jsonc
{ "dichikash": { "pair": "USD/PEN", "buy": 3.72, "sell": 3.79, "sourceAt": "…", "queriedAt": "…" },
  "kambio": {…}, "megamoney": {…},
  "cambiomundial": { "provider": "cambiomundial", "error": "…" },
  "best": { "buy": 3.75, "sell": 3.79 } }
```
dichikash/kambio/megamoney are direct GETs (seconds); cambio mundial goes through ByparrPlus (Cloudflare, ~1 min) and is the only one honoring `proxy`.

Errors, always the same shape:
```jsonc
{ "error": { "code": "CAPTCHA_INTERACTIVE", "message": "…" } }
// codes and status: INVALID_INPUT 400 · NOT_FOUND 404 · SITE_CHANGED 502
//                   BYPARR_UNREACHABLE 502 · CAPTCHA_INTERACTIVE 503 · BYPARR_TIMEOUT 504
```

### MCP

```bash
# Hermes
hermes mcp add peru-consultas -- npx -y github:anpicasso/peru-consultas -e BYPARR_URL=http://127.0.0.1:8191
# Codex / Claude: the same command in their configuration (command: npx, args: ["-y","github:anpicasso/peru-consultas"], env: {BYPARR_URL: ...})
```

| Tool | Input | Output |
|---|---|---|
| `lookup_phone_lines` | `{ "dni": "8 digits" }` | Mapped JSON (same as REST) |
| `lookup_vehicle` | `{ "plate": "cbf268" }` | Mapped JSON + **native MCP image** with the record sheet |
| `lookup_exchange_rates` | `{ "provider": "megamoney" }` (optional) | Per-source JSON or consolidated with `best` |

Tool descriptions tell the agent to read the image with vision and never invent unreadable fields. Optional prompt: `interpret_vehicle`.

---

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `BYPARR_URL` | — (required) | ByparrPlus base, e.g. `http://127.0.0.1:8191` |
| `BYPARR_PROXY` / `--proxy` | — | Egress proxy for the lookups, set **at process start** (CLI: `peru-consultas --proxy http://…`, `peru-consultas serve --proxy socks5://…` or env). Sent as `X-Proxy-Server` to ByparrPlus on every query — **ByparrPlus needs no proxy of its own**. E.g. `http://tailscale-proxy:1055` (residential mini-pc) or `socks5://nord-proxy:8888` (NordVPN). Without it, egress is ByparrPlus's decision (direct if it has no `PROXY_SERVER` either) |
| `proxy` (per request) | — | Per-query override: REST query param (`…/sunarp/vehicle/CBF268?proxy=socks5://…`) and optional `proxy` field on both MCP tools |
| `REST_PORT` | `8333` | Port for `serve` mode (listens on loopback) |
| `OSIPTEL_ATTEMPTS` / `OSIPTEL_COOLDOWN_MS` | `2` / `45000` | OSIPTEL retries (its hCaptcha sometimes demands interaction; retries are spaced) |

## Maintenance

**If a site changes its form, edit ONLY its recipe:** `providers/osiptel.js`, `providers/sunarp.js` or `providers/divisas.js` (the `evaluate` JS + the mapper). REST, MCP and errors are never touched. Each recipe carries the date and the verified flow in its comment.

Tests: `npm test` (offline mapping) · `BYPARR_URL=… npm run smoke CBF268 00000000` (live, against a real ByparrPlus).

MIT licensed. Data comes from official public services; this project is not affiliated with SUNARP or OSIPTEL.
