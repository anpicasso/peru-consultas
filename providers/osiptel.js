// OSIPTEL "Checa tus líneas" — mobile lines registered to a Peruvian DNI.
// Recipe (verified live 2026-12-30): fill the form, click Consultar; the site's
// own handler runs the hCaptcha-invisible widget and POSTs the query itself.
// The token is single-use, so we NEVER resend it — we hook jQuery.ajax and
// capture the site's own response to /Consultas/GetAllCabeceraConsulta/.

import { envConfig, ProviderError, fail, query } from "../byparr.js";

const OSIPTEL_URL = "https://checatuslineas.osiptel.gob.pe/";

// ponytail: evaluate must finish within ~30s of wall time (Byparr's evaluate
// cap ~40s total); the waits below are sized to that ceiling.
export const osiptelEvaluate = `async ({ args }) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let captured = null;
  const origAjax = window.jQuery && window.jQuery.ajax;
  if (origAjax) {
    window.jQuery.ajax = function (...a) {
      const opts = typeof a[0] === "string" ? Object.assign({}, a[1] || {}, { url: a[0] }) : a[0];
      if (opts && opts.url && opts.url.indexOf("GetAllCabeceraConsulta") >= 0) {
        const origSuccess = opts.success;
        opts.success = function (resp) {
          captured = resp;
          if (origSuccess) return origSuccess.apply(this, arguments);
        };
      }
      return origAjax.apply(this, a);
    };
  }
  await sleep(6000);
  const doc = document.querySelector("#IdTipoDoc");
  const num = document.querySelector("#NumeroDocumento");
  const btn = document.querySelector("#btnBuscar");
  if (!doc || !num || !btn) return { hasToken: false, captured: null, broken: "NO_FORM" };
  doc.value = "1"; // DNI
  num.value = args[0];
  btn.click();
  let token = "";
  for (let i = 0; i < 40; i++) {
    token = (window.hcaptchaToken || document.querySelector('[name="h-captcha-response"]')?.value || "");
    if (token) break;
    await sleep(500);
  }
  for (let i = 0; i < 10; i++) {
    if (captured) break;
    await sleep(500);
  }
  return { hasToken: token.length > 0, captured };
}`;

export function sanitizeDni(dni) {
  const digits = String(dni || "").replace(/\D/g, "");
  if (!/^\d{8}$/.test(digits)) {
    fail("INVALID_INPUT", "dni must be an 8-digit Peruvian DNI.");
  }
  return digits;
}

export function mapLines(raw, dni) {
  const rows = raw?.data ?? raw?.aaData ?? [];
  if (!Array.isArray(rows)) fail("SITE_CHANGED", "OSIPTEL response shape is unrecognized.");
  return {
    dni,
    lineCount: rows.length,
    lines: rows.map((r) => ({
      modality: r.modalidad ?? null,
      number: r.numeroServicio ?? null,
      carrier: r.operador ?? null,
    })),
    queriedAt: new Date().toISOString(),
  };
}

export function createOsiptelProvider(env = process.env) {
  const config = envConfig(env);
  const attempts = Math.max(1, Number(env.OSIPTEL_ATTEMPTS || 2));
  const cooldownMs = Number(env.OSIPTEL_COOLDOWN_MS || 45_000);
  return {
    name: "osiptel",
    async query(dniInput, { signal, proxy } = {}) {
      const dni = sanitizeDni(dniInput);
      let lastError = null;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, cooldownMs));
        const evaluated = await query(config, {
          targetUrl: OSIPTEL_URL,
          evaluate: osiptelEvaluate,
          args: [dni],
          signal,
          proxy,
        });
        if (evaluated?.broken === "NO_FORM") fail("SITE_CHANGED", "OSIPTEL form not found; the page contract may have changed.");
        if (!evaluated?.hasToken) {
          lastError = new ProviderError("CAPTCHA_INTERACTIVE", 503,
            "OSIPTEL's hCaptcha demanded an interactive challenge; retry in a few minutes.");
          continue;
        }
        if (!evaluated?.captured) fail("SITE_CHANGED", "OSIPTEL ran the captcha but never posted the query.");
        const raw = evaluated.captured;
        if (raw?.estado === true) fail("SITE_CHANGED", "OSIPTEL rejected the query (estado:true).");
        return mapLines(raw, dni);
      }
      throw lastError;
    },
  };
}
