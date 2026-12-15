import { Agent, fetch } from 'undici';
import { config } from './config.js';

export class SapError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/**
 * Small OData V4 client for the ZAPI_MATPRICE service.
 * Handles SAP's CSRF token, session cookies, ETags, timeouts and error parsing.
 */
class SapClient {
  constructor(cfg) {
    this.cfg = cfg;
    this.dispatcher = new Agent({
      connect: { ca: cfg.ca, cert: cfg.cert, key: cfg.key, rejectUnauthorized: true },
      keepAliveTimeout: 30_000,
    });
    this.csrfToken = null;
    this.cookies = new Map();
    this.authHeader =
      cfg.user && cfg.password && !(cfg.cert && cfg.key)
        ? 'Basic ' + Buffer.from(`${cfg.user}:${cfg.password}`).toString('base64')
        : null;
  }

  url(path, query) {
    const qs = new URLSearchParams(query || {});
    qs.set('sap-client', this.cfg.client);
    return `${this.cfg.baseUrl}${this.cfg.servicePath}${path}?${qs.toString().replace(/\+/g, '%20')}`;
  }

  baseHeaders() {
    const h = { Accept: 'application/json' };
    if (this.authHeader) h.Authorization = this.authHeader;
    if (this.cookies.size) h.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    return h;
  }

  keepCookies(res) {
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }

  async send(method, path, { query, body, headers = {} } = {}) {
    const res = await fetch(this.url(path, query), {
      method,
      headers: { ...this.baseHeaders(), ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      dispatcher: this.dispatcher,
      signal: AbortSignal.timeout(this.cfg.timeoutMs),
      redirect: 'manual',
    });
    this.keepCookies(res);
    return res;
  }

  async fetchCsrf() {
    const res = await this.send('GET', '/', { headers: { 'x-csrf-token': 'fetch' } });
    await res.arrayBuffer().catch(() => null);
    const token = res.headers.get('x-csrf-token');
    if (!token || token.toLowerCase() === 'required') {
      throw new SapError(502, `Could not get a CSRF token from SAP (HTTP ${res.status})`);
    }
    this.csrfToken = token;
  }

  async request(method, path, { query, body, etag } = {}, retried = false) {
    const headers = {};
    if (method !== 'GET') {
      if (!this.csrfToken) await this.fetchCsrf();
      headers['x-csrf-token'] = this.csrfToken;
    }
    if (etag) headers['If-Match'] = etag;

    let res;
    try {
      res = await this.send(method, path, { query, body, headers });
    } catch (err) {
      throw new SapError(504, 'SAP did not respond in time or could not be reached', err.message);
    }

    // Token expired: fetch a new one and retry once.
    if (res.status === 403 && (res.headers.get('x-csrf-token') || '').toLowerCase() === 'required' && !retried) {
      this.csrfToken = null;
      return this.request(method, path, { query, body, etag }, true);
    }

    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const msg = data?.error?.message || data?.error?.details?.[0]?.message || `SAP returned HTTP ${res.status}`;
      throw new SapError(res.status, typeof msg === 'string' ? msg : msg?.value || 'SAP error', data?.error);
    }
    return { status: res.status, data, etag: res.headers.get('etag') };
  }
}

export const sap = new SapClient(config.sap);

/** Escapes a value for use inside an OData string literal. */
export const odataString = (v) => `'${String(v).replace(/'/g, "''")}'`;
