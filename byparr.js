// peru-consultas — thin client for ByparrPlus POST /v1.
// ByparrPlus is a hard dependency: every provider query runs in its browser.

export class ProviderError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.status = status;
  }
}

export const CODES = Object.freeze({
  INVALID_INPUT: [400, "Invalid input."],
  NOT_FOUND: [404, "No records found."],
  SITE_CHANGED: [502, "The site did not behave as expected; its form contract may have changed."],
  CAPTCHA_INTERACTIVE: [503, "The site demanded an interactive captcha; retry in a few minutes."],
  BYPARR_TIMEOUT: [504, "ByparrPlus timed out while resolving the page."],
  BYPARR_UNREACHABLE: [502, "ByparrPlus is unreachable or failed; check it and its proxy configuration."],
});

export function fail(code, message) {
  const [status, fallback] = CODES[code];
  throw new ProviderError(code, status, message || fallback);
}

export function normalizeProxy(value) {
  if (!value) return undefined;
  try {
    const url = new URL(String(value).trim());
    if (!["http:", "https:", "socks5:"].includes(url.protocol) || !url.hostname) throw new Error();
  } catch {
    fail("INVALID_INPUT", "proxy must be an http(s) or socks5:// URL, e.g. http://tailscale-proxy:1055.");
  }
  return String(value).trim();
}

export function envConfig(env = process.env) {
  const base = (env.BYPARR_URL || "").replace(/\/+$/, "");
  if (!base || !/^https?:\/\//.test(base)) {
    fail("INVALID_INPUT", "BYPARR_URL is required: the http(s) base URL of ByparrPlus, e.g. http://127.0.0.1:8191");
  }
  return { base, proxy: normalizeProxy(env.BYPARR_PROXY) };
}

// One POST /v1 per query: ByparrPlus loads the page, waits out its challenge
// contract, then runs `evaluate` in it. No Playwright client here.
// proxy: per-request override (X-Proxy-Server); ByparrPlus defaults to direct
// egress when neither the header nor its PROXY_SERVER env is set.
export async function query({ base, proxy }, { targetUrl, evaluate, waitFor, args, maxTimeoutMs = 90_000, signal, proxy: proxyOverride }) {
  const effectiveProxy = normalizeProxy(proxyOverride) ?? proxy;
  let response;
  try {
    response = await fetch(`${base}/v1`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(effectiveProxy ? { "X-Proxy-Server": effectiveProxy } : {}),
      },
      body: JSON.stringify({
        cmd: "request.get",
        url: targetUrl,
        maxTimeout: maxTimeoutMs,
        ...(waitFor ? { wait_for: waitFor } : {}),
        evaluate,
        args,
      }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(maxTimeoutMs + 20_000)]) : AbortSignal.timeout(maxTimeoutMs + 20_000),
    });
  } catch (cause) {
    if (cause?.name === "TimeoutError") fail("BYPARR_TIMEOUT");
    fail("BYPARR_UNREACHABLE", `ByparrPlus unreachable: ${cause?.message || cause}`);
  }
  if (response.status === 408) fail("BYPARR_TIMEOUT");
  if (!response.ok) {
    let detail = "";
    try { detail = (await response.text()).slice(0, 200); } catch { /* empty body */ }
    fail("BYPARR_UNREACHABLE", `ByparrPlus answered HTTP ${response.status}: ${detail}`);
  }
  let body;
  try { body = await response.json(); } catch { fail("SITE_CHANGED", "ByparrPlus returned a non-JSON response."); }
  const evaluated = body?.solution?.evaluated;
  if (evaluated !== undefined && evaluated !== null) return evaluated;
  // request.get without evaluate returns the page text in solution.response.
  const text = body?.solution?.response;
  if (text === undefined || text === null) {
    fail("SITE_CHANGED", "ByparrPlus returned no evaluated result; the page may have blocked the script.");
  }
  return text;
}
