# peru-consultas

**English version:** [README.en.md](./README.en.md)

Consultas de solo lectura a servicios públicos peruanos, por un solo paquete:

| Servicio | Consulta | Fuente |
|---|---|---|
| **SUNARP** | vehículo por placa | consultavehicular.sunarp.gob.pe |
| **OSIPTEL** | líneas móviles por DNI | checatuslineas.osiptel.gob.pe |
| **Divisas** | USD→PEN compra/venta | dichikash, kambio, megamoney, cambio mundial |

Dos caras del mismo motor: **REST** (para scripts/servicios) y **MCP** (para agentes). La lógica de cada sitio vive aislada en `providers/` — REST y MCP nunca la duplican.

> **Requisito obligatorio: [ByparrPlus](https://github.com/anpicasso/ByparrPlus).** Todas las consultas corren en su navegador sigiloso (Firefox + invisible-playwright) que resuelve los captcha de ambos sitios. Sin ByparrPlus corriendo, este paquete no funciona: apunta `BYPARR_URL` a su `POST /v1` (y opcionalmente `BYPARR_PROXY` para salir por un IP residencial — OSIPTEL bloquea IPs de datacenter).

---

## Uso

### REST

```bash
BYPARR_URL=http://127.0.0.1:8191 peru-consultas serve --port 8333
# o docker (ver compose.yaml)
```

```bash
# SUNARP — la placa se pasa a mayúsculas automáticamente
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
La **ficha completa** (marca, modelo, año, color, VIN, motor, estado, propietario) **solo existe dentro de `image`** — SUNARP no la devuelve como texto. Este paquete **no hace OCR**: para leerla, separa el header del data URI y decodifica el base64 (`resp.image.split(",",1)[1]` → base64 → bytes) y pásasela a tu modelo de visión.

```bash
# OSIPTEL — el DNI se reduce a dígitos automáticamente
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
(OSIPTEL enmascara los últimos dígitos de los números; se devuelven tal cual.)

```bash
# Divisas — consolidado de las 4 casas; con provider trae solo esa
curl http://127.0.0.1:8333/divisas
curl http://127.0.0.1:8333/divisas/megamoney
```
```jsonc
{ "dichikash": { "pair": "USD/PEN", "buy": 3.72, "sell": 3.79, "sourceAt": "…", "queriedAt": "…" },
  "kambio": {…}, "megamoney": {…},
  "cambiomundial": { "provider": "cambiomundial", "error": "…" },
  "best": { "buy": 3.75, "sell": 3.79 } }
```
dichikash/kambio/megamoney son GET directos (segundos); cambio mundial pasa por ByparrPlus (Cloudflare, ~1 min) y es el único que honra `proxy`.

Errores, siempre la misma forma:
```jsonc
{ "error": { "code": "CAPTCHA_INTERACTIVE", "message": "…" } }
// códigos y status: INVALID_INPUT 400 · NOT_FOUND 404 · SITE_CHANGED 502
//                   BYPARR_UNREACHABLE 502 · CAPTCHA_INTERACTIVE 503 · BYPARR_TIMEOUT 504
```

### MCP

```bash
# Hermes
hermes mcp add peru-consultas -- npx -y github:anpicasso/peru-consultas -e BYPARR_URL=http://127.0.0.1:8191
# Codex / Claude: el mismo comando en su configuración (command: npx, args: ["-y","github:anpicasso/peru-consultas"], env: {BYPARR_URL: ...})
```

| Tool | Entrada | Salida |
|---|---|---|
| `lookup_phone_lines` | `{ "dni": "8 dígitos" }` | JSON mapeado (igual al REST) |
| `lookup_vehicle` | `{ "plate": "cbf268" }` | JSON mapeado + **imagen nativa MCP** con la ficha |
| `lookup_exchange_rates` | `{ "provider": "megamoney" }` (opcional) | JSON por fuente o consolidado con `best` |

Las descripciones de los tools indican al agente leer la imagen con visión y no inventar campos ilegibles. Prompt opcional: `interpret_vehicle`.

---

## Variables de entorno

| Variable | Default | Descripción |
|---|---|---|
| `BYPARR_URL` | — (requerida) | Base de ByparrPlus, ej. `http://127.0.0.1:8191` |
| `BYPARR_PROXY` / `--proxy` | — | Proxy de salida de las consultas, se fija **al levantar el proceso** (CLI: `peru-consultas --proxy http://…`, `peru-consultas serve --proxy socks5://…` o env). Se envía como `X-Proxy-Server` a ByparrPlus en cada consulta — **ByparrPlus no necesita proxy propio**. Ej.: `http://tailscale-proxy:1055` (residencial mini-pc) o `socks5://nord-proxy:8888` (NordVPN). Sin proxy, la salida la decide ByparrPlus (directa si tampoco tiene `PROXY_SERVER`) |
| `proxy` (por request) | — | Override por consulta: query param en REST (`…/sunarp/vehicle/CBF268?proxy=socks5://…`) y campo opcional `proxy` en ambos tools MCP |
| `REST_PORT` | `8333` | Puerto del modo `serve` (escucha en loopback) |
| `OSIPTEL_ATTEMPTS` / `OSIPTEL_COOLDOWN_MS` | `2` / `45000` | Reintentos de OSIPTEL (su hCaptcha a veces exige interacción; reintenta espaciado) |

## Mantenimiento

**Si un sitio cambia su formulario, se edita SOLO su receta:** `providers/osiptel.js`, `providers/sunarp.js` o `providers/divisas.js` (el `evaluate` JS + el mapeador). REST, MCP y errores nunca se tocan. Cada receta lleva la fecha y el flujo verificado en su comentario.

Pruebas: `npm test` (mapeo offline) · `BYPARR_URL=… npm run smoke CBF268 00000000` (en vivo, contra ByparrPlus real).

Licencia MIT. Los datos provienen de servicios públicos oficiales; este proyecto no está afiliado a SUNARP ni a OSIPTEL.
