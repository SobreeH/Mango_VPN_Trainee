export type LogLevel = "debug" | "info" | "warn" | "error";

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  service: string;
  component: string;
  message: string;
  [key: string]: unknown;
}

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

const SENSITIVE_KEY_PATTERN =
  /token|authorization|cookie|secret|password|passwd|(^|[_-])pat($|[_-])|api[_-]?key|private[_-]?key|preshared|totp|jwt|bearer|credential|database_url|connection_?string/i;

const REDACTED = "[REDACTED]";

/**
 * Redacts credentials, tokens, cookies, JWTs, and PostgreSQL URLs embedded
 * inside free-form strings so secrets never leak into container logs.
 */
export function redactString(input: string): string {
  return (
    input
      // Authorization header values
      .replace(
        /(authorization\s*[:=]\s*)(?:bearer|token|basic)\s+[^\s,;'"`]+/gi,
        `$1${REDACTED}`
      )
      // Standalone Bearer / Token auth schemes
      .replace(
        /\b(Bearer|Token)\s+[A-Za-z0-9._~+/=-]{8,}/g,
        `$1 ${REDACTED}`
      )
      // PostgreSQL connection strings with credentials
      .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, `postgresql://${REDACTED}`)
      // JWTs (header.payload.signature)
      .replace(
        /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
        REDACTED
      )
      // Session cookies
      .replace(/(mango_session=)[^;\s]+/gi, `$1${REDACTED}`)
      .replace(/(cookie\s*[:=]\s*)[^\r\n]+/gi, `$1${REDACTED}`)
  );
}

/**
 * Recursively clones and redacts sensitive keys and values.
 */
export function redactSecrets(
  value: unknown,
  keyHint?: string,
  seen: WeakSet<object> = new WeakSet()
): unknown {
  if (keyHint && SENSITIVE_KEY_PATTERN.test(keyHint)) {
    return REDACTED;
  }

  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return redactString(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    return value.map((item) => redactSecrets(item, undefined, seen));
  }

  if (typeof value === "object") {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactSecrets(v, k, seen);
    }
    return out;
  }

  return String(value);
}

export function formatLogEntry(
  level: LogLevel,
  component: string,
  message: string,
  meta?: Record<string, unknown>
): string {
  const sanitizedMeta =
    meta && typeof meta === "object"
      ? (redactSecrets(meta) as Record<string, unknown>)
      : {};

  const entry: StructuredLogEntry = {
    ...sanitizedMeta,
    timestamp: new Date().toISOString(),
    level,
    service: "mango-companion",
    component,
    message: redactString(message),
  };

  return JSON.stringify(entry);
}

export function createLogger(component: string): Logger {
  const emit = (
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>
  ) => {
    const line = formatLogEntry(level, component, message, meta);
    if (level === "error") {
      console.error(line);
    } else if (level === "warn") {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return {
    debug: (message, meta) => emit("debug", message, meta),
    info: (message, meta) => emit("info", message, meta),
    warn: (message, meta) => emit("warn", message, meta),
    error: (message, meta) => emit("error", message, meta),
  };
}
