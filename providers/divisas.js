// USD→PEN exchange-rate quoters.
// dichikash / kambio / megamoney answer a plain GET — direct fetch, no browser.
// cambiomundial sits behind a Cloudflare challenge, so it goes through
// ByparrPlus (all four verified live 2026-12-30).
import { envConfig, fail, query } from "../byparr.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const DICHIKASH = "https://dichikash.com/ajax/";
const KAMBIO_URL = "https://kambio.com.pe/api/rates/current";
const MEGAMONEY_URL = "https://api.megamoney.pe/api/v1/divisas";
const CAMBIOMUNDIAL_URL = "https://www.cambiomundial.com/backend/tasaCambio/daily";

export const DIVISAS_PROVIDERS = ["dichikash", "kambio", "megamoney", "cambiomundial"];

export function sanitizeProvider(provider) {
  if (!DIVISAS_PROVIDERS.includes(provider)) {
    fail("INVALID_INPUT", `provider must be one of: ${DIVISAS_PROVIDERS.join(", ")}.`);
  }
  return provider;
}

function num(value, label) {
  const n = Number(String(value ?? "").trim());
  if (!Number.isFinite(n) || n <= 0) fail("SITE_CHANGED", `Unrecognized ${label} in the response.`);
  return n;
}

async function directGet(url, signal, accept) {
  let response;
  try {
    response = await fetch(url, {
      headers: { "User-Agent": UA, Accept: accept },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
    });
  } catch (cause) {
    fail("SITE_CHANGED", `Endpoint unreachable: ${cause?.message || cause}`);
  }
  if (!response.ok) fail("SITE_CHANGED", `Endpoint answered HTTP ${response.status}.`);
  return response.text();
}

async function directGetJson(url, signal) {
  const text = await directGet(url, signal, "application/json");
  let data;
  try { data = JSON.parse(text); } catch { fail("SITE_CHANGED", "Response is not JSON."); }
  return data;
}

// ByparrPlus wraps browser text in a plaintext HTML page; slice the payload out.
function byparrPayload(text, start, end) {
  const a = text.indexOf(start), b = text.lastIndexOf(end);
  if (a < 0 || b <= a) fail("SITE_CHANGED", "ByparrPlus response had no parseable payload.");
  return text.slice(a, b + 1);
}

const SOURCES = {
  dichikash: async (signal) => {
    const [venta, compra] = await Promise.all([
      directGet(`${DICHIKASH}dolar-venta.php`, signal, "text/html"),
      directGet(`${DICHIKASH}dolar-compra.php`, signal, "text/html"),
    ]);
    return { sell: venta, buy: compra };
  },
  kambio: async (signal) => {
    const d = await directGetJson(KAMBIO_URL, signal);
    return { buy: d?.buy, sell: d?.sell, sourceAt: d?.createdAt ?? null };
  },
  megamoney: async (signal) => {
    const d = await directGetJson(MEGAMONEY_URL, signal);
    const usd = (d?.data ?? []).find((row) => row?.code === "USD");
    if (!usd) fail("SITE_CHANGED", "No USD row in the response.");
    return { buy: usd.buyValue, sell: usd.sellValue };
  },
  cambiomundial: async (signal, proxy, config) => {
    const solved = await query(config, { targetUrl: CAMBIOMUNDIAL_URL, maxTimeoutMs: 60_000, signal, proxy });
    const rows = JSON.parse(byparrPayload(String(solved ?? ""), "[", "]"));
    const rate = rows.find((row) => row?.tipoTasa === "REGULAR") ?? rows[0];
    return { buy: rate?.buy, sell: rate?.sell, sourceAt: rate?.fecha ?? null };
  },
};

export function mapRates(provider, rates) {
  // Validation lives here: every source funnels through one shared schema.
  const queriedAt = new Date().toISOString();
  return { provider, pair: "USD/PEN", buy: num(rates.buy, "buy price"), sell: num(rates.sell, "sell price"),
    sourceAt: rates.sourceAt ?? null, queriedAt };
}

// Consolidated view: every source queried in parallel; a failed source
// reports {provider, error} instead of killing the whole answer.
export function consolidate(rates) {
  const ok = rates.filter((r) => !r.error);
  if (!ok.length) fail("SITE_CHANGED", (rates[0]?.error?.message) || "Every rate source failed.");
  const bestBuy = ok.reduce((a, b) => (b.buy > a.buy ? b : a));
  const bestSell = ok.reduce((a, b) => (b.sell < a.sell ? b : a));
  return {
    pair: "USD/PEN",
    best: {
      buy: { provider: bestBuy.provider, buy: bestBuy.buy },
      sell: { provider: bestSell.provider, sell: bestSell.sell },
    },
    rates,
    queriedAt: new Date().toISOString(),
  };
}

export function createDivisasProvider(env = process.env) {
  const config = envConfig(env);
  // ponytail: node fetch cannot honor a proxy, so only the browser-based
  // source accepts one; a single attempt, no retry loop, for direct GETs.
  const fetchOne = async (provider, { signal, proxy }) => {
    try {
      return mapRates(provider, await SOURCES[provider](signal, proxy, config));
    } catch (cause) {
      const code = cause?.name === "ProviderError" ? cause.code : "BYPARR_UNREACHABLE";
      return { provider, error: { code, message: cause?.message || String(cause) } };
    }
  };
  return {
    name: "divisas",
    async query(providerInput, { signal, proxy } = {}) {
      if (providerInput === undefined || providerInput === null || providerInput === "") {
        return consolidate(await Promise.all(DIVISAS_PROVIDERS.map((name) =>
          fetchOne(name, { signal, proxy: name === "cambiomundial" ? proxy : undefined }))));
      }
      const provider = sanitizeProvider(providerInput);
      if (proxy && provider !== "cambiomundial") {
        fail("INVALID_INPUT", "proxy is only honored by cambiomundial (the Cloudflare-protected source).");
      }
      const one = await fetchOne(provider, { signal, proxy });
      if (one.error) { const e = new Error(one.error.message); e.name = "ProviderError"; e.code = one.error.code; e.status = 502; throw e; }
      return one;
    },
  };
}
