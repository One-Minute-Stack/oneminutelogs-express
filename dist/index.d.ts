import { Request, Response, NextFunction } from 'express';

type LogCustomValue = string | number | boolean | null;
interface LogTrack {
    user_id?: string;
    role?: UserRole;
    ip?: string;
    user_agent?: string;
    geo?: string;
    custom?: Record<string, LogCustomValue>;
}

interface LogMetrics {
    latency_ms?: number;
    db_query_count?: number;
    custom?: Record<string, LogCustomValue>;
}

interface LogSecurity {
    auth_status?: AuthStatus;
    ip_address?: string;
    suspicious?: boolean;
    tags?: string[];
    custom?: Record<string, LogCustomValue>;
}

interface LogTimestamps {
    event_time: string;
    ingest_time?: string;
}

type LogLevel = "info" | "warn" | "error";
interface LoggerConfig {
    apiKey: string;
    appName?: string;
    environment?: string;
}
interface VerifyWebhookOptions {
    signature: string;
    timestamp: string;
    body: unknown;
}
interface LogPayload {
    type: LogType;
    message: string;
    importance?: Importance;
    subsystem?: string;
    operation?: string;
    track?: LogTrack;
    security?: LogSecurity;
    metrics?: LogMetrics;
    service?: string;
    timestamps?: LogTimestamps;
    ingested_at?: number;
    appName?: string;
    environment?: string;
}
type LogType = "error" | "warning" | "info" | "audit" | "metric" | "debug" | "success";
type Importance = "critical" | "high" | "medium" | "low";
type UserRole = "super-admin" | "admin" | "user";
type AuthStatus = "success" | "failed" | "expired";

/**
 * oneminutelogs – createLogger
 *
 * Summary:
 * Factory that creates a typed logger backed by OMLTransport. Provides:
 * - `send` for generic logging
 * - type helpers: `info`, `error`, `metric`, `audit`, `warning`
 * - passthrough `get` and `stream` to query historical logs and subscribe to live logs
 *
 * Package: @oneminutelogs/express
 * Module: core/createLogger
 */

/**
 * Creates a logger bound to an OML transport.
 *
 * Behavior:
 * - Enriches payloads with `appName` and `environment` from config when not provided.
 * - Defaults `type` to "info" when `send` is called without an explicit type.
 *
 * @param config Configuration with `apiKey` and optional `appName`, `environment`.
 * @returns Logger API with `send`, type helpers, `get`, and `stream`.
 */
declare function createLogger(config: LoggerConfig): {
    send: (payload: LogPayload) => Promise<void>;
    info: (payload: Omit<LogPayload, "type">) => Promise<void>;
    error: (payload: Omit<LogPayload, "type">) => Promise<void>;
    metric: (payload: Omit<LogPayload, "type">) => Promise<void>;
    audit: (payload: Omit<LogPayload, "type">) => Promise<void>;
    warning: (payload: Omit<LogPayload, "type">) => Promise<void>;
    debug: (payload: Omit<LogPayload, "type">) => Promise<void>;
    success: (payload: Omit<LogPayload, "type">) => Promise<void>;
    verifyWebhook: (options: VerifyWebhookOptions) => Promise<any>;
    get: (filters?: Record<string, any>) => Promise<any>;
    stream: (filters: Record<string, any>) => {
        body: ReadableStream<Uint8Array>;
    };
};

declare global {
    namespace Express {
        interface Request {
            logger: ReturnType<typeof createLogger>;
        }
    }
}
/**
 * Express middleware to integrate OneMinuteLogs.
 *
 * - Attaches `req.logger` to every request.
 * - Logs incoming requests automatically (optional).
 *
 * @param config Logger configuration
 * @param options Options for the middleware
 * @param options.autoLogRequests If true, logs every request on finish. Default: true.
 * @returns Express middleware function
 */
declare function withOneMinuteLogs(config: LoggerConfig, options?: {
    autoLogRequests?: boolean;
}): (req: Request, res: Response, next: NextFunction) => void;

/**
 * oneminutelogs – getLogs utility
 *
 * Summary:
 * A utility function to fetch logs from the OML server.
 * Unlike the Next.js SDK, this is not a hook but a plain async function.
 *
 * Package: @oneminutelogs/express
 * Module: utils/getLogs
 */

/**
 * Result returned by `getLogs`.
 * Wraps the server response.
 */
type GetLogsResult<T = any> = T[] | {
    logs: T[];
};
/**
 * Fetches logs from the OML server.
 *
 * @param config - Logger configuration (apiKey is required).
 * @param filters - Optional filters (type, limit, search, etc.).
 * @returns Promise resolving to the logs.
 */
declare function getLogs<T = any>(config: LoggerConfig, filters?: Record<string, any>): Promise<GetLogsResult<T>>;

/**
 * oneminutelogs – getStream utility
 *
 * Summary:
 * A utility function to subscribe to the OML server SSE stream.
 * Returns a ReadableStream of bytes.
 *
 * Package: @oneminutelogs/express
 * Module: utils/getStream
 */

/**
 * Subscribes to the OML SSE stream.
 *
 * @param config - Logger configuration (apiKey is required).
 * @param filters - Optional filters (type, limit, search, etc.).
 * @returns Object containing the body stream.
 */
declare function getStream(config: LoggerConfig, filters: Record<string, any>): {
    body: ReadableStream<Uint8Array> | null;
};

/**
 * oneminutelogs – OMLTransport
 *
 * Summary:
 * A thin transport client used by oneminutelogs SDK to:
 * - batch and send logs to the OML server (`/send`)
 * - query historical logs (`/logs`)
 * - subscribe to live logs stream via SSE (`/logs/stream`)
 *
 * Package: @oneminutelogs/express
 * Module: utils/transport
 */

/**
 * Transport for communicating with the OML server.
 *
 * Responsibilities:
 * - Buffers logs client-side and flushes by interval or batch size.
 * - Sends logs to `/send`.
 * - Retrieves logs from `/logs` with optional filters.
 * - Opens SSE stream from `/logs/stream`.
 */
interface LogRequestOptions {
    authToken?: string;
}
declare class OMLTransport {
    private config;
    /** Base server URL (depends on env config). */
    private baseUrl;
    /** API key used for authentication (x-oml-api-key). */
    private apiKey;
    /** Optional app name used to tag requests (x-oml-app-name). */
    private appName;
    /** Optional environment used to tag requests (x-oml-env). */
    private environment;
    /** Default headers applied to outbound requests. */
    private headers;
    /** In-memory buffer of logs to batch-send. */
    private buffer;
    /** Scheduled timer for periodic flushes. */
    private timer;
    /** Flush interval in milliseconds for buffered logs. */
    private flushInterval;
    /** Indicates shutdown is in progress and new logs should be ignored. */
    private shuttingDown;
    /** Indicates whether a flush is currently in progress. */
    private isFlushing;
    /**
     * Creates a new transport instance.
     *
     * @param config Logger configuration containing `apiKey`, and optionally `appName` and `environment`.
     */
    constructor(config: LoggerConfig);
    /** Queues a single log payload for sending. */
    send(payload: LogPayload): Promise<void>;
    private buildReadHeaders;
    /** Flushes the in-memory buffer to the server as a single batch. */
    private flush;
    /** Registers process-level handlers (SIGINT, SIGTERM, beforeExit) */
    private setupGracefulShutdown;
    /** Retrieves historical logs from the server. */
    get(filters?: Record<string, any>, options?: LogRequestOptions): Promise<any>;
    verifyWebhook({ signature, timestamp, body }: VerifyWebhookOptions): Promise<any>;
    /** Opens a Server-Sent Events (SSE) stream of live logs. */
    stream(filters?: Record<string, any>, options?: LogRequestOptions): {
        body: ReadableStream<Uint8Array>;
    };
}

export { type LogLevel, type LogPayload, type LoggerConfig, OMLTransport, createLogger, getLogs, getStream, withOneMinuteLogs };
