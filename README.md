# @oneminutelogs/express

The official Express.js/Node.js SDK for [OneMinuteLogs](https://oneminutelogs.com).

This package provides a lightweight, type-safe way to send structured, OpenTelemetry-aligned logs to your OneMinuteLogs dashboard. It includes Express.js middleware for automatic request logging and a standalone logger for manual instrumentation.

**Official Documentation:** [oneminutelogs.com/docs/express](https://oneminutelogs.com/docs/express)

## Features

- **Express Middleware**: Automatically log request method, route, status code, and duration.
- **OpenTelemetry-aligned**: Emits log records with `severity`, `body`, `attributes`, `resource`, and `scope`, plus optional `traceId` / `spanId`.
- **Type-Safe**: Full TypeScript support with comprehensive type definitions.
- **Batched & Resilient**: Buffers logs in memory, flushes every 2s, retries a failed batch once, and flushes on process exit.
- **Node.js Optimized**: Uses native `fetch` and `ReadableStream` (Node 18+ required).
- **Log Retrieval**: Query historical logs and subscribe to a live stream programmatically.
- **Webhook Verification**: Verify OneMinuteLogs alert webhooks before processing them.

## Installation

```bash
npm install @oneminutelogs/express
# or
yarn add @oneminutelogs/express
# or
pnpm add @oneminutelogs/express
```

## Quick Start

### 1. Register Middleware

Add the `withOneMinuteLogs` middleware to your Express app. It attaches a logger to `req.logger`. Opt in to automatic per-request logging with `{ autoLogRequests: true }` (off by default to avoid storing a log for every request).

```typescript
import express from "express";
import { withOneMinuteLogs } from "@oneminutelogs/express";

const app = express();

app.use(
  withOneMinuteLogs(
    {
      apiKey: process.env.ONE_MINUTE_LOGS_API_KEY!,
      projectName: "my-express-api",
      environment: process.env.NODE_ENV || "development",
    },
    { autoLogRequests: true }, // optional: one log per completed request
  ),
);

app.get("/", (req, res) => {
  res.send("Hello World!");
});

app.listen(3000);
```

### 2. Manual Logging

Use the attached `req.logger` to send structured logs from your route handlers.

```typescript
app.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    // ... auth logic ...

    await req.logger.info({
      message: "User logged in",
      eventName: "auth.login",
      attributes: {
        "auth.status": "success",
        "user.id": username,
        "client.address": req.ip,
      },
    });

    res.json({ token: "..." });
  } catch (error) {
    await req.logger.error({
      message: "Login failed",
      eventName: "auth.login",
      attributes: {
        "auth.status": "failed",
        "error.type": (error as Error).name,
      },
    });
    res.status(401).send("Unauthorized");
  }
});
```

### 3. Standalone Usage

Create a logger independently of Express (e.g. for background jobs or scripts).

```typescript
import { createLogger } from "@oneminutelogs/express";

const logger = createLogger({
  apiKey: process.env.OML_API_KEY!,
  projectName: "worker-process",
});

await logger.info({ message: "Job started" });
```

## Configuration

Both `withOneMinuteLogs` and `createLogger` accept the same configuration object:

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `apiKey` | `string` | **Yes** | Your OneMinuteLogs API Key. |
| `projectName` | `string` | **Yes** | Project the logs belong to. Normalized server-side (lowercased, trimmed). |
| `serviceName` | `string` | No | Emitting service. Defaults to `projectName`. |
| `environment` | `string` | No | Environment name. Defaults to `process.env.NODE_ENV` or `"development"`. |
| `serviceVersion` | `string` | No | Added to the log `resource` as `service.version`. |
| `defaultAttributes` | `Record<string, string \| number \| boolean \| null \| (…)[]>` | No | Attributes merged into every log (payload attributes win on conflict). |

### Middleware Options

`withOneMinuteLogs(config, options)` accepts a second argument:

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `autoLogRequests` | `boolean` | `false` | If true, logs every request on response `finish` (and on abnormal `close`). |

## Usage Guide

### Log Levels

```typescript
await logger.trace({ message: "Entering handler" });
await logger.debug({ message: "Payload parsed", attributes: { "payload.bytes": 812 } });
await logger.info({ message: "User profile updated" });
await logger.warn({ message: "Rate limit approaching" });   // `warning` is an alias
await logger.error({ message: "Payment processing failed" });
await logger.fatal({ message: "Event loop stalled" });
```

### Log Payload

| Property | Type | Description |
|----------|------|-------------|
| `message` | `string` | **Required.** Human-readable log body. |
| `level` | `"trace" \| "debug" \| "info" \| "warn" \| "error" \| "fatal"` | Severity. Defaults to `"info"` (or set by the level helper). |
| `eventName` | `string` | Stable event identifier, e.g. `"http.server.request"`, `"auth.login"`. |
| `attributes` | `Record<string, string \| number \| boolean \| null \| (…)[]>` | Structured data for this occurrence. Prefer [OTel semantic conventions](https://opentelemetry.io/docs/specs/semconv/). |
| `timestamp` | `Date \| string \| number` | Event time. Defaults to now. |
| `traceId` / `spanId` | `string` | Only set these when they come from a real distributed-tracing context. |

### Automatic Request Logs

With `autoLogRequests: true`, each completed request emits one log:

- `message`: `"GET /users/:id 200 - 12ms"`
- `eventName`: `"http.server.request"` (or `"http.server.request.aborted"`)
- `level`: `info` for `<400`, `warn` for `4xx`, `error` for `5xx` or aborted
- `attributes`: `http.request.method`, `http.route`, `http.response.status_code`, `oml.http.duration_ms`, `oml.http.aborted`

### Delivery & Batching

Logging calls are **fire-and-forget**. `await logger.info(...)` resolves once the
record is queued locally — not when it reaches the server.

- Records are buffered and flushed as one batch every **2s**.
- A failed flush is retried **once**; if it still fails the batch is dropped and logged to `console.error`.
- The buffer is capped at **10,000 records** (oldest dropped first) so a backend outage can't grow memory without bound.
- On `SIGINT` / `SIGTERM` / `beforeExit` the buffer is flushed before the process exits.

Loggers with the same `apiKey` share one transport (and one buffer), so calling
`createLogger` repeatedly is cheap.

#### What gets sent

Each record is normalized to an OpenTelemetry-aligned `LogRecord` on the wire:

```jsonc
{
  "projectName": "my-express-api",
  "serviceName": "my-express-api",
  "environment": "production",
  "level": "error",
  "message": "Payment failed",
  "eventName": "payment.charge",
  "timestamp": "2026-09-02T11:34:18.326Z",
  "attributes": { "order.id": "o_912" },
  "resource": {
    "service.version": "1.4.0",
    "process.runtime.name": "node",
    "process.runtime.version": "20.19.3"
  },
  "scope": { "name": "@oneminutelogs/express", "version": "1.2.0" },
  "traceId": "…", "spanId": "…"   // omitted unless you pass them
}
```

### Query Filters

`getLogs` and `getStream` take the same optional filter object:

| Filter | Type | Applies to | Description |
|--------|------|-----------|-------------|
| `type` | `LogLevel` | both | Severity, e.g. `"error"`. `"warning"` / `"critical"` are accepted aliases. |
| `env` | `string` | both | Matches `environment` exactly. |
| `appName` | `string` | both | Matches `serviceName` exactly. |
| `search` | `string` | both | Case-insensitive substring match against `message`. |
| `range` | `string` | `getLogs` only | Relative window: `"15m"`, `"24h"`, `"7d"` (`s`/`m`/`h`/`d`). Default 30d. |
| `limit` | `number` | both | Max rows (server caps at 500). |

Reads are scoped to the projects owned by the API key's account.

### Retrieving Logs

`getLogs` resolves to `{ logs, count, totalCount, from, to }`, where `logs` is an
array of `LogEvent` (newest first) and `totalCount` is the account's event count
over the last 24h.

```typescript
import { getLogs } from "@oneminutelogs/express";

const { logs, count, totalCount } = await getLogs(
  { apiKey: "...", projectName: "my-express-api" },
  { type: "error", range: "24h", limit: 50 },
);

for (const event of logs) {
  console.log(event.timestamp, event.level, event.message, event.attributes);
}
```

Or from a request logger: `await req.logger.get({ type: "error", limit: 5 })`.

**`LogEvent`** — the normalized read model returned by both `getLogs` and `getStream`:

```typescript
interface LogEvent {
  id: string;
  timestamp: string;          // RFC-3339, when the event occurred
  observedTimestamp: string;  // when OML received it
  ingestedAt: string;         // when OML stored it
  level: LogLevel;
  severityNumber: number;     // OTel severity number (INFO = 9)
  message: string;
  eventName: string | null;
  serviceName: string;
  environment: string | null;
  attributes: LogAttributes;  // event-scoped; string values are re-parsed to number/boolean/JSON where possible
  resource: LogAttributes;    // telemetry source (service.*, process.*, deployment.*)
  scope: { name: string | null; version: string | null };
  traceId: string | null;
  spanId: string | null;
  traceFlags: number;
  fingerprint: string | null;
  retentionDays: number;
}
```

```jsonc
// one entry from `logs`
{
  "id": "926e36fb1a95369f977a39c3",
  "timestamp": "2026-09-02T11:34:18.326Z",
  "observedTimestamp": "2026-09-02T11:34:20.364Z",
  "ingestedAt": "2026-09-02T11:34:20.379Z",
  "level": "info",
  "severityNumber": 9,
  "message": "User loaded",
  "eventName": "user.loaded",
  "serviceName": "my-express-api",
  "environment": "production",
  "attributes": { "user.id": "abc" },
  "resource": {
    "service.name": "my-express-api",
    "deployment.environment.name": "production",
    "process.runtime.name": "node",
    "process.runtime.version": "20.19.3"
  },
  "scope": { "name": "@oneminutelogs/express", "version": "1.2.0" },
  "traceId": null, "spanId": null, "traceFlags": 0,
  "fingerprint": null, "retentionDays": 30
}
```

### Real-time Stream

`getStream` returns `{ events, close }`. `events` is an async iterable of
`LogEvent` — a short backfill first, then the live tail as logs arrive. Each item
is the same `LogEvent` shape shown above.

```typescript
import { getStream } from "@oneminutelogs/express";

const stream = getStream(
  { apiKey: "...", projectName: "my-express-api" },
  { type: "error" },
);

for await (const event of stream.events) {
  console.log(event.level, event.message);
}

// elsewhere, to stop and close the connection:
stream.close();
```

`req.logger.stream(filters)` returns the same `{ events, close }` handle — call
`close()` on request/connection teardown so the upstream connection is released.

### Verifying Alert Webhooks

Use `logger.verifyWebhook()` to confirm an incoming alert webhook was sent by OneMinuteLogs before acting on it.

```typescript
import express from "express";
import { createLogger } from "@oneminutelogs/express";

const app = express();
const logger = createLogger({
  apiKey: process.env.ONE_MINUTE_LOGS_API_KEY!,
  projectName: "my-express-api",
});

app.use(express.json());

app.post("/webhooks/oneminutelogs", async (req, res) => {
  try {
    await logger.verifyWebhook({
      signature: req.header("x-oml-signature") ?? "",
      timestamp: req.header("x-oml-timestamp") ?? "",
      body: req.body,
    });

    if (req.body.type === "alert.triggered") {
      console.log("Alert received:", req.body);
    }

    return res.json({ success: true });
  } catch (error) {
    return res.status(401).json({ success: false, message: "Webhook verification failed" });
  }
});
```

`verifyWebhook()` rejects when verification fails. Always call it before processing the webhook or triggering notifications and automation.

## Type Definitions

```typescript
import type {
  LoggerConfig,
  LogPayload,
  LogRecord,
  LogLevel,
  LogAttributes,
  AttributeValue,
  AttributePrimitive,
  LogResource,
  InstrumentationScope,
  // read APIs
  LogQuery,
  LogEvent,
  GetLogsResult,
  LogStream,
  LogStreamMessage,
} from "@oneminutelogs/express";
```

---

## Support

If you have any questions or need assistance, please contact us at [contact@oneminutestack.com](mailto:contact@oneminutestack.com).
