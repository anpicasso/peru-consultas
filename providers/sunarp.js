// SUNARP vehicle registry by plate — consultavehicular.sunarp.gob.pe.
// Recipe (verified live 2026-12-30): ByparrPlus waits out the Turnstile token,
// then we fill #nroPlaca (real input events — Angular ignores bare .value
// writes), click "Realizar Busqueda" until the POST that carries OUR plate
// fires (the page fires an empty-plate POST on its own; we ignore it), and
// await the JSON answer of getDatosVehiculo. SUNARP returns the full ficha as
// a base64 PNG inside that JSON (model.imagen).
// NO OCR in this repo: make/model/year/color/VIN/owner exist ONLY inside the
// image; the caller reads it with vision.

import { envConfig, ProviderError, fail, query } from "../byparr.js";

const SUNARP_URL = "https://consultavehicular.sunarp.gob.pe/consulta-vehicular/inicio";

export const sunarpEvaluate = `async ({ args }) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let resolveApi;
  const apiPromise = new Promise((resolve) => { resolveApi = resolve; });
  const plate = args[0];
  const looksApi = (u) => String(u || "").indexOf("getDatosVehiculo") >= 0;
  const ours = (init, xhr) => {
    try {
      const raw = xhr ? xhr.responseText : (init && init.body ? String(init.body) : "");
      return raw.indexOf(plate) >= 0;
    } catch { return false; }
  };
  let api = null;
  let postStarted = false;
  const mark = () => { postStarted = true; };
  // The page fires an empty-plate POST on its own; only OUR plate's answer
  // resolves. Both transports hooked: SUNARP posts through XHR (Angular).
  const of_ = window.fetch;
  window.fetch = async function (a0, init) {
    if (looksApi(a0)) {
      mark();
      const response = await of_.apply(this, [a0, init]);
      try { if (response.ok && ours(init)) resolveApi(await response.clone().json()); } catch { /* not JSON */ }
      return response;
    }
    return of_.apply(this, [a0, init]);
  };
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__url = String(url || "");
    return origOpen.apply(this, [method, url, ...rest]);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const xhr = this;
    if (looksApi(xhr.__url)) {
      mark();
      if (ours({ body })) xhr.addEventListener("load", () => {
        try { if (xhr.status === 200) resolveApi(JSON.parse(xhr.responseText)); } catch { /* not JSON */ }
      });
    }
    return origSend.apply(this, [body]);
  };
  const input = document.querySelector("#nroPlaca");
  if (!input) return { error: "NO_FORM" };
  // Angular's ngModel listens for real input events; a bare .value write never
  // reaches the component model and the click would submit an empty form.
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  setter.call(input, plate);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  const btn = [...document.querySelectorAll("button")].find((b) => /busqu|buscar/i.test(b.textContent || ""));
  if (!btn) return { error: "NO_BUTTON" };
  // First click usually binds fine; if no POST started within a beat it was a
  // binding race — click again. Never re-click once the POST is in flight
  // (the Turnstile token is single-use).
  btn.click();
  for (let i = 0; i < 10 && !api; i++) {
    api = await Promise.race([apiPromise, sleep(1500).then(() => null)]);
    if (!api && !postStarted && i >= 2) btn.click();
  }
  return { api };
}`;

export function sanitizePlate(plate) {
  const normalized = String(plate || "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{5,12}$/.test(normalized)) {
    fail("INVALID_INPUT", "plate must be 5-12 characters: letters, digits and at most one internal hyphen.");
  }
  return normalized;
}

// fgBaja arrives as a string ("0"/"1"-style) in practice; anything truthy in
// {1,true,'1','true'} means the record is deregistered.
function isActive(flag) {
  return !(flag === true || flag === 1 || flag === "1" || String(flag).toLowerCase() === "true");
}

export function mapVehicle(model, plate) {
  const sedes = Array.isArray(model?.sedes) ? model.sedes : [];
  return {
    plate,
    theftAlert: model?.msgAlertaRobo || null,
    registries: sedes.map((s) => ({
      prefix: s.prefijo ?? null,
      registryId: s.regPubId ?? null,
      officeId: s.oficRegId ?? null,
      officeName: s.nombre ?? null,
      active: isActive(s.fgBaja),
      plate: s.placa ?? plate,
      recordNumber: s.numPartida ?? null,
    })),
    image: model?.imagen ? `data:image/png;base64,${model.imagen}` : null,
  };
}

export function createSunarpProvider(env = process.env) {
  const config = envConfig(env);
  const attempts = Math.max(1, Number(env.SUNARP_ATTEMPTS || 2));
  const cooldownMs = Number(env.SUNARP_COOLDOWN_MS || 30_000);
  return {
    name: "sunarp",
    async query(plateInput, { signal, proxy } = {}) {
      const plate = sanitizePlate(plateInput);
      let lastError = null;
      // ponytail: Turnstile passes are intermittent (~1/3 after rapid retries
      // under a bad IP reputation); one spaced retry usually clears it.
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, cooldownMs));
        const evaluated = await query(config, {
          targetUrl: SUNARP_URL,
          evaluate: sunarpEvaluate,
          // ponytail: explicit token wait — byparr's default passes too early if
          // the Turnstile widget has not mounted yet, and a tokenless click fails.
          waitFor: "() => !!document.querySelector('[name=cf-turnstile-response]')?.value",
          args: [plate],
          maxTimeoutMs: 75_000,
          signal,
          proxy,
        });
        if (evaluated?.error === "NO_FORM") fail("SITE_CHANGED", "SUNARP form not found; the page contract may have changed.");
        if (evaluated?.error === "NO_BUTTON") fail("SITE_CHANGED", "SUNARP submit button not found; the page contract may have changed.");
        const envelope = evaluated?.api || null;
        if (!envelope) { lastError = new ProviderError("BYPARR_TIMEOUT", 504, "SUNARP did not answer within the attempt window."); continue; }
        if (envelope.cod !== 1) fail("NOT_FOUND", `SUNARP answered cod=${JSON.stringify(envelope.cod)} for plate ${plate}.`);
        return mapVehicle(envelope.model || {}, plate);
      }
      throw lastError;
    },
  };
}
