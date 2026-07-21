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
var getEnvConfig = () => {
  return {
    baseUrl: "https://api.oneminutelogs.com/api/v1"
  };
};

// src/utils/transport.ts
var OMLTransport = class {
  /**
   * Creates a new transport instance.
   *
   * @param config Logger configuration containing `apiKey`, and optionally `appName` and `environment`.
   */
  constructor(config) {
    this.config = config;
    /** In-memory buffer of logs to batch-send. */
    this.buffer = [];
    /** Scheduled timer for periodic flushes. */
    this.timer = null;
    /** Flush interval in milliseconds for buffered logs. */
    this.flushInterval = 2e3;
    /** Indicates shutdown is in progress and new logs should be ignored. */
    this.shuttingDown = false;
    /** Indicates whether a flush is currently in progress. */
    this.isFlushing = false;
    const envConfig = getEnvConfig();
    this.baseUrl = envConfig.baseUrl;
    this.apiKey = config.apiKey;
    this.appName = config.appName;
    this.environment = config.environment;
    this.headers = {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
      ...config.appName ? { "x-app-name": config.appName } : {},
      ...config.environment ? { "x-env": config.environment } : {}
    };
    this.setupGracefulShutdown();
  }
  /** Queues a single log payload for sending. */
  async send(payload) {
    if (this.shuttingDown) return;
    this.buffer.push({
      ...payload,
      ingested_at: Date.now()
    });
    if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), this.flushInterval);
    }
  }
  buildReadHeaders(options) {
    const headers = {
      ...options?.authToken ? { Authorization: `Bearer ${options.authToken}` } : { "x-api-key": this.apiKey },
      ...this.appName ? { "x-oml-app-name": this.appName } : {},
      ...this.environment ? { "x-oml-env": this.environment } : {}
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
      await fetch(`${this.baseUrl}/logs/send`, {
        method: "POST",
        headers: this.headers,
        body: JSON.stringify({ logs: batch }),
        keepalive: true
      });
    } catch (err) {
      console.error("OMLTransport flush failed:", err);
    }
    this.isFlushing = false;
  }
  /** Registers process-level handlers (SIGINT, SIGTERM, beforeExit) */
  setupGracefulShutdown() {
    const shutdownHandler = async (signal) => {
      if (this.shuttingDown) return;
      this.shuttingDown = true;
      try {
        await this.flush();
      } catch (err) {
        console.error("[OMLTransport] Flush during shutdown failed:", err);
      } finally {
        process.exit(0);
      }
    };
    process.on("beforeExit", () => shutdownHandler("beforeExit"));
    process.on("SIGINT", () => shutdownHandler("SIGINT"));
    process.on("SIGTERM", () => shutdownHandler("SIGTERM"));
  }
  /** Retrieves historical logs from the server. */
  async get(filters, options) {
    const headers = this.buildReadHeaders(options);
    const qs = filters && Object.keys(filters).length > 0 ? `?${new URLSearchParams(filters).toString()}` : "";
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
  /** Opens a Server-Sent Events (SSE) stream of live logs. */
  stream(filters, options) {
    const qs = new URLSearchParams(filters).toString();
    const url = `${this.baseUrl}/logs/stream?${qs}`;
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

// src/core/createLogger.ts
function createLogger(config) {
  const transport = new OMLTransport(config);
  const send = async (payload) => {
    const {
      type = "info",
      message,
      importance,
      subsystem,
      operation,
      service,
      track,
      security,
      metrics,
      timestamps,
      appName,
      environment
    } = payload;
    const finalPayload = {
      type,
      message,
      importance,
      subsystem,
      operation,
      service,
      track,
      security,
      metrics,
      timestamps,
      appName: appName || config.appName || "default",
      environment: environment || config.environment || process.env.NODE_ENV || "development"
    };
    await transport.send(finalPayload);
  };
  const createTypeMethod = (type) => (payload) => send({ ...payload, type });
  return {
    send,
    info: createTypeMethod("info"),
    error: createTypeMethod("error"),
    metric: createTypeMethod("metric"),
    audit: createTypeMethod("audit"),
    warning: createTypeMethod("warning"),
    debug: createTypeMethod("debug"),
    success: createTypeMethod("success"),
    verifyWebhook: (options) => transport.verifyWebhook(options),
    get: (filters) => transport.get(filters),
    stream: (filters) => transport.stream(filters)
  };
}

// src/middleware/index.ts
function withOneMinuteLogs(config, options = {}) {
  const logger = createLogger(config);
  const autoLog = options.autoLogRequests ?? true;
  return (req, res, next) => {
    req.logger = logger;
    if (autoLog) {
      const start = Date.now();
      res.on("finish", () => {
        const duration = Date.now() - start;
        const { method, originalUrl, ip } = req;
        const { statusCode } = res;
        const isError = statusCode >= 400;
        const logMethod = isError ? logger.error : logger.info;
        logMethod({
          message: `${method} ${originalUrl} ${statusCode} - ${duration}ms`,
          subsystem: "network",
          metrics: {
            custom: {
              duration,
              statusCode,
              method
            }
          },
          track: {
            ip: ip || req.socket.remoteAddress,
            user_agent: req.get("user-agent")
          }
        });
      });
    }
    next();
  };
}

// src/utils/getLogs.ts
async function getLogs(config, filters) {
  const transport = new OMLTransport(config);
  return transport.get(filters);
}

// src/utils/getStream.ts
function getStream(config, filters) {
  const transport = new OMLTransport(config);
  return transport.stream(filters);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  OMLTransport,
  createLogger,
  getLogs,
  getStream,
  withOneMinuteLogs
});
