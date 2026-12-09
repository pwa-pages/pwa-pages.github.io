import { logError } from "./safe-log.js";
import type { Bot } from "grammy";

type PollingBot = {
  init: Bot["init"];
  start(options: { onStart: () => void }): Promise<void>;
  stop(): Promise<void>;
  isRunning(): boolean;
};

type Failure = { classification: string; recoverable: boolean; retryAfterMs: number };
const STABLE_POLLING_MS = 5 * 60_000;
const MAX_TIMER_MS = 2_147_483_647;

function field(value: unknown, key: string): unknown {
  try {
    return value !== null && (typeof value === "object" || typeof value === "function")
      ? Reflect.get(value, key) : undefined;
  } catch {
    return undefined;
  }
}

export function classifyPollingFailure(error: unknown): Failure {
  const queue = [error];
  const seen = new Set<unknown>();
  let temporary = false;
  let rateLimited = false;
  let retryAfterMs = 0;
  while (queue.length) {
    const current = queue.shift();
    if (current == null || seen.has(current)) continue;
    seen.add(current);
    const apiCode = field(current, "error_code");
    const response = field(current, "response");
    const status = field(current, "status") ?? field(current, "statusCode") ?? field(response, "status");
    const name = field(current, "name");
    const message = field(current, "message");
    const embeddedStatus = name === "HttpError" && typeof message === "string"
      ? Number(/failed! \(([1-5]\d\d):/.exec(message)?.[1]) : NaN;
    for (const code of [apiCode, status, embeddedStatus]) {
      if (typeof code !== "number") continue;
      if (code === 401 || code === 403 || code === 409) {
        return { classification: `non-recoverable HTTP/Telegram ${code}`, recoverable: false, retryAfterMs: 0 };
      }
      if (code === 429) rateLimited = true;
      else if (code === 408 || code >= 500 && code <= 599) temporary = true;
      else if (code >= 400 && code < 500) {
        return { classification: `non-recoverable HTTP/Telegram ${code}`, recoverable: false, retryAfterMs: 0 };
      }
    }
    const retryAfter = field(field(current, "parameters"), "retry_after");
    if (typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter >= 0) {
      retryAfterMs = Math.max(retryAfterMs, retryAfter * 1000);
    }
    const code = field(current, "code");
    if (name === "HttpError" || typeof code === "string" && /^(?:E[A-Z0-9_]+|UND_ERR_[A-Z0-9_]+)$/.test(code)) {
      temporary = true;
    }
    queue.push(field(current, "cause"), field(current, "error"));
  }
  return {
    classification: rateLimited ? "rate-limited" : temporary ? "temporary" : "unknown",
    recoverable: true,
    retryAfterMs: rateLimited ? retryAfterMs : 0,
  };
}

export class PollingManager {
  private active = false;
  private closed = false;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  private stableSince: number | undefined;
  private fatalFailure: unknown;
  private stopping: Promise<void> | undefined;
  private initialization: AbortController | undefined;

  constructor(
    private readonly bot: PollingBot,
    private readonly notify: (message: string, level: "info" | "error") => void,
  ) {}

  start(): void {
    if (this.active || this.closed) return;
    this.active = true;
    this.run();
  }

  observeGetUpdates(success: boolean): void {
    if (!this.active) return;
    if (!success) {
      this.stableSince = undefined;
    } else if (this.stableSince === undefined) {
      this.stableSince = Date.now();
    } else if (Date.now() - this.stableSince >= STABLE_POLLING_MS) {
      this.attempts = 0;
    }
  }

  observeFatalFailure(error: unknown): void {
    if (!this.active || this.fatalFailure !== undefined) return;
    this.fatalFailure = error;
    this.initialization?.abort();
    void this.stopBot().catch((stopError) => logError("Telegram polling cleanup failed", stopError));
  }

  stopBot(): Promise<void> {
    if (!this.stopping) {
      this.stopping = this.bot.isRunning() ? this.bot.stop() : Promise.resolve();
    }
    return this.stopping;
  }

  shutdown(): void {
    this.closed = true;
    this.active = false;
    this.initialization?.abort();
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
      logError("Pending polling retry cancelled", undefined);
    }
  }

  private run(): void {
    if (!this.active || this.running || this.timer !== undefined) return;
    this.running = true;
    this.stableSince = undefined;
    this.fatalFailure = undefined;
    this.stopping = undefined;
    this.initialization = new AbortController();
    const run = async () => {
      try {
        // grammY declares its legacy abort-controller signal; Node's native
        // signal provides the same runtime abort and event-listener interface.
        const signal = this.initialization?.signal as unknown as Parameters<Bot["init"]>[0];
        await this.bot.init(signal);
        this.initialization = undefined;
        if (!this.active) return;
        if (this.fatalFailure !== undefined) throw this.fatalFailure;
        await this.bot.start({
          onStart: () => {
            if (!this.active) return;
            logError(this.attempts ? "Telegram polling restarted successfully" : "Telegram polling started", undefined);
            this.notify("Telegram bot polling started", "info");
          },
        });
        if (!this.active) {
          logError("Telegram polling stopped during shutdown", undefined);
          return;
        }
        if (this.fatalFailure !== undefined) {
          logError("Telegram polling failed unexpectedly", this.fatalFailure);
          this.notify("Telegram polling failed", "error");
          await this.failed(this.fatalFailure);
        } else {
          const error = new Error("Polling terminated unexpectedly");
          logError("Telegram polling terminated unexpectedly", error);
          this.notify("Telegram polling stopped unexpectedly", "error");
          await this.failed(error);
        }
      } catch (error) {
        if (!this.active) {
          logError("Telegram polling ended during shutdown", error);
          return;
        }
        error = this.fatalFailure ?? error;
        logError("Telegram polling failed unexpectedly", error);
        this.notify("Telegram polling failed", "error");
        await this.failed(error);
      } finally {
        this.initialization = undefined;
        this.running = false;
      }
    };
    void run();
  }

  private async failed(error: unknown): Promise<void> {
    const failure = classifyPollingFailure(error);
    logError(`Polling failure classification: ${failure.classification}`, undefined);
    if (this.bot.isRunning()) {
      try {
        await this.stopBot();
      } catch (stopError) {
        logError("Telegram polling cleanup failed", stopError);
      }
    }
    if (!this.active) return;
    if (this.bot.isRunning()) {
      logError("Non-recoverable polling failure: unable to stop previous polling loop", undefined);
      return;
    }
    if (!failure.recoverable) {
      logError("Non-recoverable polling failure", error);
      return;
    }
    if (this.stableSince !== undefined && Date.now() - this.stableSince >= STABLE_POLLING_MS) {
      this.attempts = 0;
    }
    this.attempts++;
    const base = Math.min(60_000, 5_000 * 2 ** Math.min(this.attempts - 1, 4));
    const delay = Math.max(failure.retryAfterMs, Math.min(60_000, Math.round(base * (1 + Math.random() * 0.2))));
    logError(`Polling restart scheduled: attempt ${this.attempts}, delay ${delay} ms`, undefined);
    const deadline = Date.now() + delay;
    const wait = () => {
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        this.timer = setTimeout(wait, Math.min(remaining, MAX_TIMER_MS));
      } else {
        this.timer = undefined;
        this.run();
      }
    };
    this.timer = setTimeout(wait, Math.min(delay, MAX_TIMER_MS));
  }
}
