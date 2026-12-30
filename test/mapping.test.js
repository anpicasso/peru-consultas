import test from "node:test";
import assert from "node:assert/strict";
import { mapLines, sanitizeDni } from "../providers/osiptel.js";
import { mapVehicle, sanitizePlate } from "../providers/sunarp.js";
import { mapRates, consolidate, sanitizeProvider, DIVISAS_PROVIDERS } from "../providers/divisas.js";
import { ProviderError, CODES } from "../byparr.js";

// --- divisas: one schema for every source ---
test("divisas: provider whitelist and the shared response schema", () => {
  assert.deepEqual(DIVISAS_PROVIDERS, ["dichikash", "kambio", "megamoney", "cambiomundial"]);
  assert.equal(sanitizeProvider("kambio"), "kambio");
  assert.throws(() => sanitizeProvider("sunat"), (e) => e instanceof ProviderError && e.code === "INVALID_INPUT");
  const shape = (rates) => {
    const m = mapRates("x", rates);
    return Object.keys(m).sort();
  };
  assert.deepEqual(shape({ buy: 3.4, sell: 3.5 }), shape({ buy: 3.4, sell: 3.5, sourceAt: "2026-12-30" }).sort());
  const m = mapRates("kambio", { buy: 3.489, sell: 3.495, sourceAt: "2026-12-30T21:46:19.959Z" });
  assert.deepEqual(m, {
    provider: "kambio", pair: "USD/PEN", buy: 3.489, sell: 3.495,
    sourceAt: "2026-12-30T21:46:19.959Z", queriedAt: m.queriedAt,
  });
  assert.equal(mapRates("megamoney", { buy: 3.47, sell: 3.51 }).sourceAt, null);
  assert.throws(() => mapRates("x", { buy: "abc", sell: 3.5 }), (e) => e.code === "SITE_CHANGED");
  assert.throws(() => mapRates("x", { buy: 0, sell: 3.5 }), (e) => e.code === "SITE_CHANGED");
});

// --- divisas: consolidated answer tolerates a failed source ---
test("divisas: consolidate picks best buy/sell and keeps per-source errors", () => {
  const rates = [
    { provider: "dichikash", buy: 3.48, sell: 3.5 },
    { provider: "kambio", buy: 3.489, sell: 3.495 },
    { provider: "cambiomundial", error: { code: "SITE_CHANGED", message: "blocked" } },
  ];
  const c = consolidate(rates);
  assert.equal(c.pair, "USD/PEN");
  assert.deepEqual(c.best.buy, { provider: "kambio", buy: 3.489 });
  assert.deepEqual(c.best.sell, { provider: "kambio", sell: 3.495 });
  assert.equal(c.rates.length, 3);
  assert.deepEqual(c.rates[2], rates[2]);
  assert.throws(() => consolidate([{ provider: "x", error: { code: "SITE_CHANGED", message: "all down" } }]),
    (e) => e.code === "SITE_CHANGED" && /all down/.test(e.message));
});

// --- input sanitization ---
test("dni: keeps digits only and rejects anything else", () => {
  assert.equal(sanitizeDni(" 12345678 "), "12345678");
  assert.equal(sanitizeDni("12.345.678-a"), "12345678");
  assert.throws(() => sanitizeDni("12345"), (e) => e instanceof ProviderError && e.code === "INVALID_INPUT");
});

test("plate: uppercases silently and validates", () => {
  assert.equal(sanitizePlate(" cbf268 "), "CBF268");
  assert.equal(sanitizePlate("abc-123"), "ABC-123");
  assert.throws(() => sanitizePlate("AB"), (e) => e instanceof ProviderError && e.code === "INVALID_INPUT");
  assert.throws(() => sanitizePlate("AB@123"), (e) => e instanceof ProviderError && e.code === "INVALID_INPUT");
});

// --- OSIPTEL mapping ---
test("osiptel: maps data rows, drops indice and internals", () => {
  const raw = {
    estado: false, draw: 1, sEcho: "", iTotalRecords: 2,
    aaData: undefined,
    data: [
      { indice: 1, modalidad: "POSTPAGO", numeroServicio: "94747****", operador: "ENTEL PERU S.A." },
      { indice: 2, modalidad: "PREPAGO", numeroServicio: "93731****", operador: "ENTEL PERU S.A." },
    ],
  };
  const mapped = mapLines(raw, "00000000");
  assert.equal(mapped.dni, "00000000");
  assert.equal(mapped.lineCount, 2);
  assert.deepEqual(mapped.lines[0], { modality: "POSTPAGO", number: "94747****", carrier: "ENTEL PERU S.A." });
  assert.ok(!("estado" in mapped) && !("indice" in mapped.lines[0]) && !("draw" in mapped));
  assert.throws(() => mapLines({ data: "nope" }, "00000000"), (e) => e.code === "SITE_CHANGED");
});

// --- SUNARP mapping ---
test("sunarp: maps sedes to English keys and derives the data URI from model.imagen", () => {
  const model = {
    cod: 1,
    msgAlertaRobo: "",
    imagen: "AAA",
    sedes: [{ prefijo: "A1", regPubId: "02", oficRegId: "01", nombre: "Z.R. Lima", fgBaja: "0", placa: "CBF268", numPartida: "54802436" }],
  };
  const mapped = mapVehicle(model, "CBF268");
  assert.deepEqual(mapped, {
    plate: "CBF268",
    theftAlert: null,
    registries: [{
      prefix: "A1", registryId: "02", officeId: "01", officeName: "Z.R. Lima",
      active: true, plate: "CBF268", recordNumber: "54802436",
    }],
    image: "data:image/png;base64,AAA",
  });
  const flagged = mapVehicle({ cod: 1, msgAlertaRobo: "ROBO", imagen: "", sedes: [{ prefijo: "", regPubId: "", oficRegId: "", nombre: "", fgBaja: "1", placa: "", numPartida: "" }] }, "XX0000");
  assert.equal(flagged.theftAlert, "ROBO");
  assert.equal(flagged.registries[0].active, false);
  assert.equal(flagged.image, null);
});

test("proxy: normalizes and validates http(s)/socks5", async () => {
  const { normalizeProxy } = await import("../byparr.js");
  assert.equal(normalizeProxy(undefined), undefined);
  assert.equal(normalizeProxy(" http://tailscale-proxy:1055 "), "http://tailscale-proxy:1055");
  assert.equal(normalizeProxy("socks5://nord-proxy:8888"), "socks5://nord-proxy:8888");
  assert.throws(() => normalizeProxy("ftp://x"), (e) => e.code === "INVALID_INPUT");
  assert.throws(() => normalizeProxy("notaurl"), (e) => e.code === "INVALID_INPUT");
});

test("error codes carry an HTTP status", () => {
  for (const [code, [status]] of Object.entries(CODES)) {
    const e = new ProviderError(code, status, "x");
    assert.equal(e.status, status);
  }
});
