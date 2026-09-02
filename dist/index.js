"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  OMLTransport: () => OMLTransport,
  createLogger: () => createLogger,
  getLogs: () => getLogs,
  getStream: () => getStream,
  withOneMinuteLogs: () => withOneMinuteLogs
});
module.exports = __toCommonJS(index_exports);

// src/configs/index.ts
var SDK_NAME = "@oneminutelogs/express";
var SDK_VERSION = "1.2.0";
var DEFAULT_BASE_URL = "https://api.oneminutelogs.com/api/v1";
var getEnvConfig = () => {
  const fromEnv = typeof process !== "undefined" ? process.env.OML_BASE_URL?.trim() : void 0;
  const baseUrl = fromEnv && fromEnv.length > 0 ? fromEnv : DEFAULT_BASE_URL;
  return {
    baseUrl: baseUrl.replace(/\/+$/, "")
  };
};

// src/utils/transport.ts
var MAX_BUFFER_SIZE = 1e4;
var FLUSH_INTERVAL_MS = 2e3;
var liveTransports = /* @__PURE__ */ new Set();
var sharedTransports = /* @__PURE__ */ new Map();
var shutdownHooksInstalled = false;
function installShutdownHooks() {
  if (shutdownHooksInstalled) return;
  shutdownHooksInstalled = true;
  const flushAll = () => Promise.allSettled([...liveTransports].map((t) => t.flushNow()));
  process.on("beforeExit", () => {
    void flushAll();
  });
  const onSignal = (signal) => {
    void flushAll().finally(() => {
      process.removeListener(signal, onSignal);
      process.kill(process.pid, signal);
    });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
}
var OMLTransport = class _OMLTransport {
  /**
   * Creates a new transport instance.
   *
   * @param config Logger configuration containing `apiKey`, `projectName`, and optionally `environment`.
   */
  constructor(config) {
    this.config = config;
    /** In-memory buffer of logs to batch-send. */
    this.buffer = [];
    /** Scheduled timer for periodic flushes. */
    this.timer = null;
    /** Indicates shutdown is in progress and new logs should be ignored. */
    this.shuttingDown = false;
    /** Indicates whether a flush is currently in progress. */
    this.isFlushing = false;
    /** Count of records dropped because the buffer was full or a retry failed. */
    this.droppedLogs = 0;
    const envConfig = getEnvConfig();
    this.baseUrl = envConfig.baseUrl;
    this.apiKey = config.apiKey;
    this.appName = config.projectName;
    this.environment = config.environment;
    this.headers = {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
      "x-app-name": config.projectName,
      ...config.environment ? { "x-env": config.environment } : {}
    };
    liveTransports.add(this);
    installShutdownHooks();
  }
  /**
   * Returns a process-wide shared transport for the given config, keyed by
   * base URL + API key. Prefer this over `new OMLTransport()` so repeated
   * `createLogger` / `getLogs` / `getStream` calls don't leak buffers or
   * process listeners.
   */
  static getShared(config) {
    const key = `${getEnvConfig().baseUrl}::${config.apiKey}`;
    let transport = sharedTransports.get(key);
    if (!transport) {
      transport = new _OMLTransport(config);
      sharedTransports.set(key, transport);
    }
    return transport;
  }
  /** Queues a single log record for sending. */
  async send(payload) {
    if (this.shuttingDown) return;
    if (this.buffer.length >= MAX_BUFFER_SIZE) {
      this.buffer.shift();
      this.droppedLogs++;
      if (this.droppedLogs === 1 || this.droppedLogs % 1e3 === 0) {
        console.warn(
          `OMLTransport: log buffer full (${MAX_BUFFER_SIZE}); dropped ${this.droppedLogs} record(s) so far`
        );
      }
    }
    this.buffer.push(payload);
    this.scheduleFlush(FLUSH_INTERVAL_MS);
  }
  /** Flushes immediately and stops accepting new logs. Used by shutdown hooks. */
  async flushNow() {
    this.shuttingDown = true;
    await this.flush();
  }
  scheduleFlush(delay) {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      void this.flush();
    }, delay);
  }
  buildReadHeaders(options) {
    const headers = {
      ...options?.authToken ? { Authorization: `Bearer ${options.authToken}` } : { "x-api-key": this.apiKey },
      ...this.appName ? { "x-app-name": this.appName } : {},
      ...this.environment ? { "x-env": this.environment } : {}
    };
    return headers;
  }
  /** Flushes the in-memory buffer to the server as a single batch. */
  async flush() {
    if (this.isFlushing) return;
    this.isFlushing = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const batch = this.buffer.splice(0, this.buffer.length);
    if (batch.length === 0) {
      this.isFlushing = false;
      return;
    }
    try {
      const response = await fetch(`${this.baseUrl}/logs/send`, {
        method: "POST",
        headers: this.headers,
        body: JSON.stringify({ logs: batch }),
        keepalive: true
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`HTTP ${response.status}: ${body.slice(0, 500)}`);
      }
    } catch (err) {
      console.error("OMLTransport flush failed:", err);
      if (!this.shuttingDown && this.buffer.length + batch.length <= MAX_BUFFER_SIZE) {
        this.buffer.unshift(...batch);
        this.scheduleFlush(FLUSH_INTERVAL_MS * 2);
      } else {
        this.droppedLogs += batch.length;
      }
    } finally {
      this.isFlushing = false;
    }
  }
  /** Retrieves historical logs from the server. */
  async get(filters, options) {
    const headers = this.buildReadHeaders(options);
    const qs = toQueryString(filters);
    const res = await fetch(`${this.baseUrl}/logs${qs}`, { headers });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`OML get failed (${res.status}): ${text.slice(0, 200)}`);
    }
    return res.json();
  }
  async verifyWebhook({ signature, timestamp, body }) {
    const response = await fetch(`${this.baseUrl}/alerts/verify-webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey
      },
      body: JSON.stringify({
        signature,
        timestamp,
        body
      })
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.message ?? "Failed to verify webhook.");
    }
    return result;
  }
  /** Opens a Server-Sent Events (SSE) stream of live logs (raw byte stream). */
  stream(filters, options) {
    const url = `${this.baseUrl}/logs/stream${toQueryString(filters)}`;
    const headers = this.buildReadHeaders(options);
    const abortController = new AbortController();
    const readable = new ReadableStream({
      start: async (controller) => {
        try {
          const res = await fetch(url, {
            headers,
            signal: abortController.signal
          });
          if (!res.body) {
            controller.error(new Error("Upstream stream unavailable"));
            return;
          }
          const reader = res.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) controller.enqueue(value);
          }
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
      cancel() {
        abortController.abort();
      }
    });
    return { body: readable };
  }
};
function toQueryString(filters) {
  if (!filters) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === void 0 || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

// src/utils/sse.ts
async function* parseLogEvents(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const message = parseFrame(frame);
        if (!message) continue;
        for (const event of message.logs) yield event;
      }
    }
  } finally {
    await reader.cancel().catch(() => {
    });
  }
}
function parseFrame(frame) {
  const data = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
  if (!data) return null;
  try {
    const parsed = JSON.parse(data);
    if (parsed && Array.isArray(parsed.logs)) {
      return {
        type: parsed.type === "initial" ? "initial" : "live",
        logs: parsed.logs
      };
    }
  } catch {
  }
  return null;
}

// src/utils/getStream.ts
function getStream(config, filters) {
  const transport = OMLTransport.getShared(config);
  const { body } = transport.stream(filters);
  const events = parseLogEvents(body);
  return {
    events,
    close: () => {
      void events.return(void 0);
    }
  };
}

// src/core/createLogger.ts
function normalizeTimestamp(value) {
  const date = value instanceof Date ? value : value === void 0 ? /* @__PURE__ */ new Date() : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError("timestamp must be a valid Date, ISO date string, or Unix timestamp");
  }
  return date.toISOString();
}
function createLogger(config) {
  if (!config.apiKey) throw new TypeError("apiKey is required");
  if (!config.projectName) throw new TypeError("projectName is required");
  const transport = OMLTransport.getShared(config);
  const send = async (payload) => {
    if (!payload.message) throw new TypeError("message is required");
    const record = {
      projectName: config.projectName,
      serviceName: config.serviceName ?? config.projectName,
      environment: config.environment ?? process.env.NODE_ENV ?? "development",
      level: payload.level ?? "info",
      message: payload.message,
      ...payload.eventName ? { eventName: payload.eventName } : {},
      timestamp: normalizeTimestamp(payload.timestamp),
      attributes: { ...config.defaultAttributes, ...payload.attributes },
      resource: {
        ...config.serviceVersion ? { "service.version": config.serviceVersion } : {},
        "process.runtime.name": "node",
        "process.runtime.version": process.versions.node
      },
      scope: { name: SDK_NAME, version: SDK_VERSION },
      ...payload.traceId ? { traceId: payload.traceId } : {},
      ...payload.spanId ? { spanId: payload.spanId } : {}
    };
    await transport.send(record);
  };
  const atLevel = (level) => (payload) => send({ ...payload, level });
  return {
    send,
    trace: atLevel("trace"),
    debug: atLevel("debug"),
    info: atLevel("info"),
    warn: atLevel("warn"),
    warning: atLevel("warn"),
    error: atLevel("error"),
    fatal: atLevel("fatal"),
    verifyWebhook: (options) => transport.verifyWebhook(options),
    /** Query historical logs. Returns `{ logs, count, totalCount, ... }`. */
    get: (filters) => transport.get(filters),
    /** Subscribe to the live-log stream. Returns `{ events, close }`. */
    stream: (filters) => getStream(config, filters)
  };
}

// src/middleware/index.ts
function withOneMinuteLogs(config, options = {}) {
  const logger = createLogger(config);
  const autoLog = options.autoLogRequests ?? false;
  return (req, res, next) => {
    req.logger = logger;
    if (!autoLog) {
      next();
      return;
    }
    const start = Date.now();
    let logged = false;
    const logRequest = (aborted = false) => {
      if (logged) return;
      logged = true;
      const duration = Date.now() - start;
      const route = getRoute(req);
      const statusCode = res.statusCode;
      const log = aborted || statusCode >= 500 ? logger.error : statusCode >= 400 ? logger.warn : logger.info;
      log({
        message: `${req.method} ${route} ${statusCode} - ${duration}ms`,
        eventName: aborted ? "http.server.request.aborted" : "http.server.request",
        attributes: {
          "http.request.method": req.method,
          "http.route": route,
          "http.response.status_code": statusCode,
          "oml.http.duration_ms": duration,
          "oml.http.aborted": aborted
        }
      });
    };
    res.once("finish", () => {
      logRequest(false);
    });
    res.once("close", () => {
      if (!res.writableFinished) {
        logRequest(true);
      }
    });
    next();
  };
}
function getRoute(req) {
  const routePath = req.route?.path;
  if (typeof routePath === "string") {
    return `${req.baseUrl || ""}${routePath}` || "/";
  }
  return req.path || "/";
}

// src/utils/getLogs.ts
async function getLogs(config, filters) {
  const transport = OMLTransport.getShared(config);
  return transport.get(filters);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  OMLTransport,
  createLogger,
  getLogs,
  getStream,
  withOneMinuteLogs
});
