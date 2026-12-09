import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GrammyError, HttpError } from "grammy";
import { createTelegramBot } from "../src/bot.ts";
import { PollingManager } from "../src/polling.ts";
import { logError } from "../src/safe-log.ts";

const apiError = (code, parameters = {}) => new GrammyError(
  "getUpdates failed",
  { ok: false, error_code: code, description: `Telegram ${code}`, parameters },
  "getUpdates",
  {},
);

async function flush() {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

function harness(t, outcomes) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.mock.method(Math, "random", () => 0);
  t.mock.method(console, "error", () => {});
  const bot = {
    calls: 0,
    running: false,
    async init() {},
    start({ onStart }) {
      this.calls++;
      const outcome = outcomes.shift();
      if (outcome === "resolve") return Promise.resolve();
      if (outcome instanceof Error) return Promise.reject(outcome);
      this.running = true;
      onStart();
      return new Promise((_resolve, reject) => {
        this.fail = (error) => { this.running = false; reject(error); };
      });
    },
    async stop() { this.running = false; },
    isRunning() { return this.running; },
  };
  const manager = new PollingManager(bot, () => {});
  t.after(() => manager.shutdown());
  return { bot, manager };
}

for (const [name, error] of [
  ["Telegram 503", apiError(503)],
  ["connection reset", new HttpError("Network request for 'getUpdates' failed!", { code: "ECONNRESET" })],
  ["unexpected resolution", "resolve"],
]) {
  test(`${name} escaping grammY is restarted once after backoff`, async (t) => {
    const { bot, manager } = harness(t, [error]);
    manager.start();
    manager.start();
    await flush();
    assert.equal(bot.calls, 1);
    t.mock.timers.tick(4_999);
    await flush();
    assert.equal(bot.calls, 1);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(bot.calls, 2);
    manager.start();
    t.mock.timers.tick(120_000);
    await flush();
    assert.equal(bot.calls, 2);
  });
}

test("429 retry_after overrides the backoff cap", async (t) => {
  const { bot, manager } = harness(t, [apiError(429, { retry_after: 90 })]);
  manager.start();
  await flush();
  t.mock.timers.tick(89_999);
  await flush();
  assert.equal(bot.calls, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(bot.calls, 2);
});

for (const code of [401, 403, 409]) {
  test(`${code} is non-recoverable`, async (t) => {
    const { bot, manager } = harness(t, [apiError(code)]);
    manager.start();
    await flush();
    t.mock.timers.tick(600_000);
    await flush();
    assert.equal(bot.calls, 1);
    assert.ok(console.error.mock.calls.some((call) => call.arguments[0].includes("Non-recoverable")));
  });
}

test("shutdown cancels a pending retry", async (t) => {
  const { bot, manager } = harness(t, [apiError(503)]);
  manager.start();
  await flush();
  manager.shutdown();
  manager.start();
  t.mock.timers.tick(600_000);
  await flush();
  assert.equal(bot.calls, 1);
  assert.ok(console.error.mock.calls.some((call) => call.arguments[0].includes("retry cancelled")));
});

test("backoff increases, is capped, and resets after successful polling", async (t) => {
  const { bot, manager } = harness(t, Array(6).fill(apiError(503)));
  manager.start();
  await flush();
  for (const delay of [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]) {
    t.mock.timers.tick(delay - 1);
    await flush();
    const calls = bot.calls;
    t.mock.timers.tick(1);
    await flush();
    assert.equal(bot.calls, calls + 1);
  }
  manager.observeGetUpdates(true);
  t.mock.timers.tick(300_000);
  manager.observeGetUpdates(true);
  assert.equal(bot.calls, 7);
  bot.fail(apiError(503));
  await flush();
  t.mock.timers.tick(4_999);
  await flush();
  assert.equal(bot.calls, 7);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(bot.calls, 8);
});

test("backoff jitter is applied without exceeding the cap", async (t) => {
  const { bot, manager } = harness(t, [apiError(503)]);
  Math.random.mock.mockImplementation(() => 0.75);
  manager.start();
  await flush();
  t.mock.timers.tick(5_749);
  await flush();
  assert.equal(bot.calls, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(bot.calls, 2);
});

test("grammY internally retries a mocked 503 getUpdates response", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(console, "error", () => {});
  const bot = createTelegramBot("123:test", async () => {});
  bot.botInfo = { id: 1, is_bot: true, first_name: "Bot", username: "test_bot" };
  let calls = 0;
  const diagnostics = bot.api.config.installedTransformers()[0];
  const mockApi = async (method) => {
    if (method === "deleteWebhook") return { ok: true, result: true };
    if (method === "getUpdates") {
      calls++;
      if (calls === 1) return { ok: false, error_code: 503, description: "Unavailable" };
      return new Promise(() => {});
    }
    throw new Error("Unexpected API method");
  };
  bot.api.config.use((_prev, method, payload, signal) => diagnostics(mockApi, method, payload, signal));
  const manager = new PollingManager(bot, () => {});
  manager.start();
  await flush();
  assert.equal(calls, 1);
  t.mock.timers.tick(3_000);
  await flush();
  assert.equal(calls, 2);
  manager.shutdown();
});

test("fatal 403 from real grammY polling stops its internal retry loop", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(console, "error", () => {});
  let manager;
  const bot = createTelegramBot("123:test", async () => {}, undefined, (error) => manager.observeFatalFailure(error));
  bot.botInfo = { id: 1, is_bot: true, first_name: "Bot", username: "test_bot" };
  let calls = 0;
  const diagnostics = bot.api.config.installedTransformers()[0];
  const mockApi = async (method) => {
    if (method === "deleteWebhook") return { ok: true, result: true };
    if (method === "getUpdates") {
      calls++;
      return calls === 1
        ? { ok: false, error_code: 403, description: "Forbidden" }
        : { ok: true, result: [] };
    }
    throw new Error("Unexpected API method");
  };
  bot.api.config.use((_prev, method, payload, signal) => diagnostics(mockApi, method, payload, signal));
  manager = new PollingManager(bot, () => {});
  manager.start();
  await flush();
  t.mock.timers.tick(600_000);
  await flush();
  assert.equal(calls, 2); // Initial request and grammY's stop confirmation.
  assert.equal(bot.isRunning(), false);
  assert.ok(console.error.mock.calls.some((call) => call.arguments[0].includes("Non-recoverable")));
  manager.shutdown();
});

test("fatal HTTP authorization failure aborts grammY initialization retries", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(console, "error", () => {});
  let manager;
  const bot = createTelegramBot("123:test", async () => {}, undefined, (error) => manager.observeFatalFailure(error));
  let calls = 0;
  const diagnostics = bot.api.config.installedTransformers()[0];
  const mockApi = async (method) => {
    assert.equal(method, "getMe");
    calls++;
    throw new HttpError("Network request for 'getMe' failed! (401: Unauthorized)", {});
  };
  bot.api.config.use((_prev, method, payload, signal) => diagnostics(mockApi, method, payload, signal));
  manager = new PollingManager(bot, () => {});
  manager.start();
  await flush();
  t.mock.timers.tick(600_000);
  await flush();
  assert.ok(calls <= 2);
  assert.ok(console.error.mock.calls.some((call) => call.arguments[0].includes("Non-recoverable")));
  manager.shutdown();
});

test("persistent logs append complete redacted entries with restrictive permissions", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "telegram-log-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const location = join(dir, "nested", "bot.log");
  t.mock.method(console, "error", () => {});
  const oldLocation = process.env.TELEGRAM_LOG_LOCATION;
  const oldToken = process.env.TELEGRAM_BOT_TOKEN;
  t.after(() => {
    if (oldLocation === undefined) delete process.env.TELEGRAM_LOG_LOCATION;
    else process.env.TELEGRAM_LOG_LOCATION = oldLocation;
    if (oldToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = oldToken;
  });
  process.env.TELEGRAM_LOG_LOCATION = location;
  process.env.TELEGRAM_BOT_TOKEN = "123456789:abcdefghijk_abcdefghijklmnop";
  const error = apiError(429, { retry_after: 90 });
  error.cause = Object.assign(new Error(`Authorization: Bearer abcsecret\n${"x".repeat(12_000)}END`), { code: "ETIMEDOUT" });
  error.description = `Token ${process.env.TELEGRAM_BOT_TOKEN}`;
  error.payload = { text: "PRIVATE_MESSAGE_CONTENT" };
  error.stack = `Error: hidden\n${Array(50).fill("    at run (/app/bot.js:1:2)").join("\n")}`;
  logError("poll failed", error);
  logError("next entry", undefined);
  const contents = readFileSync(location, "utf8");
  assert.equal(contents.trim().split("\n").length, 2);
  assert.match(contents, /"retryAfterSeconds":90/);
  assert.match(contents, /ETIMEDOUT/);
  assert.match(contents, /END/);
  assert.equal((contents.match(/at run/g) ?? []).length, 50);
  assert.doesNotMatch(contents, /abcsecret|123456789:abcdefghijk|PRIVATE_MESSAGE_CONTENT/);
  assert.equal(statSync(location).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, "nested")).mode & 0o777, 0o700);
});

test("file sink failures and permissive existing files do not throw", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "telegram-log-failure-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const previous = process.env.TELEGRAM_LOG_LOCATION;
  t.after(() => {
    if (previous === undefined) delete process.env.TELEGRAM_LOG_LOCATION;
    else process.env.TELEGRAM_LOG_LOCATION = previous;
  });
  t.mock.method(console, "error", () => {});
  const file = join(dir, "file");
  writeFileSync(file, "unchanged", { mode: 0o644 });
  process.env.TELEGRAM_LOG_LOCATION = file;
  assert.doesNotThrow(() => logError("test", new Error("test")));
  assert.equal(readFileSync(file, "utf8"), "unchanged");
  process.env.TELEGRAM_LOG_LOCATION = join(file, "invalid");
  assert.doesNotThrow(() => logError("test", undefined));
  assert.ok(console.error.mock.calls.some((call) => call.arguments[0].includes("Could not write")));
});
