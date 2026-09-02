import { Request, Response, NextFunction } from 'express';

type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";
type AttributePrimitive = string | number | boolean | null;
type AttributeValue = AttributePrimitive | AttributePrimitive[];
type LogAttributes = Record<string, AttributeValue>;
interface LoggerConfig {
    apiKey: string;
    projectName: string;
    serviceName?: string;
    environment?: string;
    serviceVersion?: string;
    defaultAttributes?: LogAttributes;
}
interface VerifyWebhookOptions {
    signature: string;
    timestamp: string;
    body: unknown;
}
interface LogPayload {
    message: string;
    level?: LogLevel;
    eventName?: string;
    attributes?: LogAttributes;
    timestamp?: Date | string | number;
    /** Only set these when they come from a real distributed-tracing context. */
    traceId?: string;
    spanId?: string;
}
interface LogResource {
    "service.version"?: string;
    "process.runtime.name": string;
    "process.runtime.version": string;
}
interface InstrumentationScope {
    name: "@oneminutelogs/express";
    version: string;
}
/** Compact wire record emitted by this SDK. Backend-owned fields are intentionally absent. */
interface LogRecord {
    projectName: string;
    serviceName: string;
    environment: string;
    level: LogLevel;
    message: string;
    eventName?: string;
    timestamp: string;
    attributes: LogAttributes;
    resource: LogResource;
    scope: InstrumentationScope;
    traceId?: string;
    spanId?: string;
}
/** Filters accepted by the read APIs (`getLogs`, `getStream`). */
interface LogQuery {
    /** Severity filter, e.g. `"error"`. */
    type?: LogLevel | (string & {});
    /** Environment name, e.g. `"production"`. */
    env?: string;
    /** Service / app name. */
    appName?: string;
    /** Substring match against the log body. */
    search?: string;
    /** Relative window, e.g. `"15m"`, `"24h"`, `"7d"`. */
    range?: string;
    /** Max rows to return. */
    limit?: number;
}
/**
 * A stored log event returned by `getLogs` / `getStream`.
 *
 * Normalized, camelCase read model — symmetric with the record this SDK emits,
 * plus the fields OML assigns during ingestion.
 */
interface LogEvent {
    /** Stable event id assigned by OML. */
    id: string;
    /** RFC-3339 time the event occurred. */
    timestamp: string;
    /** RFC-3339 time OML observed the event. */
    observedTimestamp: string;
    /** RFC-3339 time OML durably stored the event. */
    ingestedAt: string;
    level: LogLevel;
    /** OTel normalized numeric severity (1–24). */
    severityNumber: number;
    message: string;
    eventName: string | null;
    serviceName: string;
    environment: string | null;
    /**
     * Event-scoped attributes. Values are best-effort restored to their original
     * primitive type; anything ambiguous stays a string.
     */
    attributes: LogAttributes;
    /** Resource attributes describing the telemetry source. */
    resource: LogAttributes;
    scope: {
        name: string | null;
        version: string | null;
    };
    traceId: string | null;
    spanId: string | null;
    traceFlags: number;
    /** Normalized event/pattern identity used for grouping. */
    fingerprint: string | null;
    retentionDays: number;
}
/** Response envelope from `GET /logs`. */
interface GetLogsResult {
    logs: LogEvent[];
    count: number;
    totalCount: number;
    from?: number;
    to?: number;
    cached?: boolean;
    fallback?: boolean;
}
/** A single decoded SSE frame from `GET /logs/stream`. */
interface LogStreamMessage {
    /** `"initial"` for the backfill frame, `"live"` for tailed events. */
    type: "initial" | "live";
    logs: LogEvent[];
}
/** Handle returned by `getStream` — an async iterable of events plus a stop function. */
interface LogStream {
    /** Yields each `LogEvent` as it arrives (backfill first, then live tail). */
    events: AsyncIterableIterator<LogEvent>;
    /** Closes the connection and ends iteration. */
    close: () => void;
}

declare function createLogger(config: LoggerConfig): {
    send: (payload: LogPayload) => Promise<void>;
    trace: (payload: Omit<LogPayload, "level">) => Promise<void>;
    debug: (payload: Omit<LogPayload, "level">) => Promise<void>;
    info: (payload: Omit<LogPayload, "level">) => Promise<void>;
    warn: (payload: Omit<LogPayload, "level">) => Promise<void>;
    warning: (payload: Omit<LogPayload, "level">) => Promise<void>;
    error: (payload: Omit<LogPayload, "level">) => Promise<void>;
    fatal: (payload: Omit<LogPayload, "level">) => Promise<void>;
    verifyWebhook: (options: VerifyWebhookOptions) => Promise<any>;
    /** Query historical logs. Returns `{ logs, count, totalCount, ... }`. */
    get: (filters?: LogQuery) => Promise<GetLogsResult>;
    /** Subscribe to the live-log stream. Returns `{ events, close }`. */
    stream: (filters?: LogQuery) => LogStream;
};

declare global {
    namespace Express {
        interface Request {
            logger: ReturnType<typeof createLogger>;
        }
    }
}
declare function withOneMinuteLogs(config: LoggerConfig, options?: {
    autoLogRequests?: boolean;
}): (req: Request, res: Response, next: NextFunction) => void;

/**
 * oneminutelogs – getLogs utility
 *
 * Summary:
 * Fetches historical logs from the OML server. Unlike the Next.js SDK this is a
 * plain async function, not a hook.
 *
 * Package: @oneminutelogs/express
 * Module: utils/getLogs
 */

/**
 * Fetches logs from the OML server.
 *
 * @param config  Logger configuration (`apiKey` + `projectName` required).
 * @param filters Optional filters (`type`, `env`, `appName`, `search`, `range`, `limit`).
 * @returns The response envelope: `{ logs, count, totalCount, ... }`.
 */
declare function getLogs(config: LoggerConfig, filters?: LogQuery): Promise<GetLogsResult>;

/**
 * oneminutelogs – getStream utility
 *
 * Summary:
 * Subscribes to the OML live-log SSE stream and yields decoded `LogEvent`s.
 *
 * Package: @oneminutelogs/express
 * Module: utils/getStream
 */

/**
 * Subscribes to the OML live-log stream.
 *
 * @param config  Logger configuration (`apiKey` + `projectName` required).
 * @param filters Optional filters (`type`, `env`, `appName`, `search`, `limit`).
 * @returns `{ events, close }` — `events` is an async iterable of `LogEvent`
 *          (backfill first, then live tail); call `close()` to end it.
 *
 * @example
 * const stream = getStream(config, { type: "error" });
 * for await (const event of stream.events) {
 *   console.log(event.level, event.message);
 * }
 */
declare function getStream(config: LoggerConfig, filters?: LogQuery): LogStream;

/**
 * oneminutelogs – OMLTransport
 *
 * Summary:
 * A thin transport client used by the oneminutelogs SDK to:
 * - batch and send logs to the OML server (`/logs/send`)
 * - query historical logs (`/logs`)
 * - subscribe to live logs via SSE (`/logs/stream`)
 *
 * Package: @oneminutelogs/express
 * Module: utils/transport
 */

interface LogRequestOptions {
    authToken?: string;
}
/**
 * Transport for communicating with the OML server.
 *
 * Responsibilities:
 * - Buffers logs client-side (bounded) and flushes on an interval.
 * - Sends logs to `/logs/send`, retrying a failed batch once.
 * - Retrieves logs from `/logs` with optional filters.
 * - Opens an SSE stream from `/logs/stream`.
 */
declare class OMLTransport {
    private config;
    /** Base server URL (depends on env config). */
    private baseUrl;
    /** API key used for authentication (`x-api-key`). */
    private apiKey;
    /** Project name, sent as `x-app-name` for read requests. */
    private appName;
    /** Environment, sent as `x-env` for read requests. */
    private environment;
    /** Default headers applied to outbound write requests. */
    private headers;
    /** In-memory buffer of logs to batch-send. */
    private buffer;
    /** Scheduled timer for periodic flushes. */
    private timer;
    /** Indicates shutdown is in progress and new logs should be ignored. */
    private shuttingDown;
    /** Indicates whether a flush is currently in progress. */
    private isFlushing;
    /** Count of records dropped because the buffer was full or a retry failed. */
    private droppedLogs;
    /**
     * Returns a process-wide shared transport for the given config, keyed by
     * base URL + API key. Prefer this over `new OMLTransport()` so repeated
     * `createLogger` / `getLogs` / `getStream` calls don't leak buffers or
     * process listeners.
     */
    static getShared(config: LoggerConfig): OMLTransport;
    /**
     * Creates a new transport instance.
     *
     * @param config Logger configuration containing `apiKey`, `projectName`, and optionally `environment`.
     */
    constructor(config: LoggerConfig);
    /** Queues a single log record for sending. */
    send(payload: LogRecord): Promise<void>;
    /** Flushes immediately and stops accepting new logs. Used by shutdown hooks. */
    flushNow(): Promise<void>;
    private scheduleFlush;
    private buildReadHeaders;
    /** Flushes the in-memory buffer to the server as a single batch. */
    private flush;
    /** Retrieves historical logs from the server. */
    get(filters?: LogQuery, options?: LogRequestOptions): Promise<GetLogsResult>;
    verifyWebhook({ signature, timestamp, body }: VerifyWebhookOptions): Promise<any>;
    /** Opens a Server-Sent Events (SSE) stream of live logs (raw byte stream). */
    stream(filters?: LogQuery, options?: LogRequestOptions): {
        body: ReadableStream<Uint8Array>;
    };
}

export { type AttributePrimitive, type AttributeValue, type GetLogsResult, type InstrumentationScope, type LogAttributes, type LogEvent, type LogLevel, type LogPayload, type LogQuery, type LogRecord, type LogResource, type LogStream, type LogStreamMessage, type LoggerConfig, OMLTransport, createLogger, getLogs, getStream, withOneMinuteLogs };
