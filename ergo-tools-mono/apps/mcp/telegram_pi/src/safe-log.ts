import { appendFileSync, closeSync, constants, fstatSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";

// Only inspect diagnostic fields; never serialize errors, updates, or payloads.
const MAX_DEPTH = 8;

function field(value: unknown, key: string): unknown {
  try {
    return value !== null && (typeof value === "object" || typeof value === "function")
      ? Reflect.get(value, key)
      : undefined;
  } catch {
    return undefined;
  }
}

function redact(value: string): string {
  let text = value;
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (token) text = text.split(token).join("[redacted]");
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g, "[redacted token]")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"']+/gi, "[redacted URL]")
    .replace(/\b(?:authorization|proxy-authorization|cookie|set-cookie)["']?\s*[:=][^\r\n]*/gi, "[redacted header]")
    .replace(/\b(?:bearer|basic)\s+[A-Za-z0-9._~+\/=-]+/gi, "[redacted credential]")
    .replace(/\b[\w-]*(?:password|passwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credential|username)[\w-]*\s*["']?\s*[:=]\s*(?:"[^"\r\n]*(?:"|$)|'[^'\r\n]*(?:'|$)|[^\s,;]+)/gim, "[redacted credential]")
    // Structured content or explicitly labelled request data may contain text
    // that cannot be distinguished from an unlabelled secret.
    .replace(/\b(?:request|response|payload|update|body|tool output)\s*[:=]\s*[\s\S]*/gi, "[redacted data]")
    .replace(/[\[{]\s*["']?[A-Za-z_][\w-]*["']?\s*:[\s\S]*/g, "[redacted data]");
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? redact(value) : undefined;
}

function networkCode(value: unknown): string | undefined {
  return typeof value === "string" && /^(?:E[A-Z0-9_]{2,40}|UND_ERR_[A-Z0-9_]{1,40})$/.test(value)
    ? value : undefined;
}

function details(error: unknown, seen: Set<unknown>): unknown {
  if (error === null || (typeof error !== "object" && typeof error !== "function")) {
    return { type: error === null ? "null" : typeof error, message: text(error) ?? "[non-error value]" };
  }
  if (seen.has(error)) return { message: "[circular]" };
  seen.add(error);

  const rawName = field(error, "name");
  const rawMessage = field(error, "message");
  const rawStack = field(error, "stack");
  const rawMethod = field(error, "method");
  const name = text(rawName) ?? "UnknownError";
  const methodFromMessage = typeof rawMessage === "string"
    ? /^(?:Network request for|Call to) '([A-Za-z][A-Za-z0-9_]{0,63})' failed!/.exec(rawMessage)?.[1]
    : undefined;
  const method = typeof rawMethod === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(rawMethod)
    ? rawMethod : methodFromMessage;
  const errorCode = field(error, "error_code");
  const statusFromMessage = rawName === "HttpError" && typeof rawMessage === "string"
    ? /failed! \(([1-5]\d\d): [^)]*\)$/.exec(rawMessage)?.[1]
    : undefined;
  const status = field(error, "status") ?? field(error, "statusCode")
    ?? field(field(error, "response"), "status")
    ?? (statusFromMessage ? Number(statusFromMessage) : undefined);
  const code = networkCode(field(error, "code"));
  const cause = field(error, "cause");
  // grammY includes user-supplied response text in GrammyError and repeats it
  // in BotError. Do not log it for calls that can contain message payloads.
  const inner = field(error, "error");
  const contentCall = rawName === "GrammyError" && method !== "getUpdates" && field(error, "payload") !== undefined;
  const message = rawName === "BotError" && inner !== undefined
    ? "Middleware error"
    : contentCall ? "Telegram API call failed" : text(rawMessage);
  const stack = typeof rawStack === "string"
    ? text(rawStack.split("\n").filter((line) => /^\s*at\s/.test(line)).join("\n"))
    : undefined;
  const description = contentCall ? "[redacted]" : text(field(error, "description"));
  const retryAfter = field(field(error, "parameters"), "retry_after");
  return {
    name,
    ...(message !== undefined ? { message } : {}),
    ...(stack ? { stack } : {}),
    ...(typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599
      ? { httpStatus: status } : {}),
    ...(typeof errorCode === "number" && Number.isInteger(errorCode)
      ? { telegramErrorCode: errorCode } : {}),
    ...(description !== undefined ? { telegramDescription: description } : {}),
    ...(code ? { networkCode: text(code) } : {}),
    ...(method ? { telegramMethod: text(method) } : {}),
    ...(typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter >= 0
      ? { retryAfterSeconds: retryAfter } : {}),
    ...(cause !== undefined ? { cause: details(cause, seen) } : {}),
    ...(inner !== undefined ? { error: details(inner, seen) } : {}),
  };
}

export function classifyError(error: unknown): string {
  try {
    const seen = new Set<unknown>();
    let current = error;
    for (let depth = 0; depth < MAX_DEPTH && current != null && !seen.has(current); depth++) {
      seen.add(current);
      const name = field(current, "name");
      if (name === "BotError") return "middleware";
      if (name === "McpError") return "MCP";
      if (name === "GrammyError" || typeof field(current, "error_code") === "number") return "Telegram API";
      if (name === "HttpError" || networkCode(field(current, "code"))) return "network";
      current = field(current, "cause") ?? field(current, "error");
    }
  } catch {
    // Classification must never prevent an error from being handled.
  }
  return "unknown";
}

export function describeError(error: unknown): string {
  try {
    return JSON.stringify(details(error, new Set()));
  } catch {
    return '{"message":"[unable to describe error]"}';
  }
}

export function logError(label: string, error: unknown): void {
  let entry: string;
  try {
    entry = `[telegram] ${new Date().toISOString()} ${redact(label)}${error === undefined
      ? ""
      : ` ${classifyError(error)} ${describeError(error)}`}`;
  } catch {
    return;
  }
  try {
    console.error(entry);
  } catch {
    // The file sink remains independent of the console sink.
  }
  const location = process.env.TELEGRAM_LOG_LOCATION;
  if (!location) return;
  let fd: number | undefined;
  try {
    mkdirSync(dirname(location), { recursive: true, mode: 0o700 });
    fd = openSync(location, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0) {
      throw new Error("Log file must be a regular file accessible only to its owner");
    }
    appendFileSync(fd, `${entry}\n`, "utf8");
  } catch {
    try {
      console.error("[telegram] Could not write diagnostic log; check location and file permissions");
    } catch {
      // Logging must never interrupt the bot.
    }
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* Logging must never interrupt the bot. */ }
    }
  }
}
