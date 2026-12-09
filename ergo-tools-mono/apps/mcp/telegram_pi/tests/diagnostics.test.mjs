import assert from "node:assert/strict";
import { test } from "node:test";
import { Bot, BotError, GrammyError, HttpError } from "grammy";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { createTelegramBot } from "../src/bot.ts";
import telegramExtension from "../src/extension.ts";
import { classifyError, describeError, logError } from "../src/safe-log.ts";

const secret = "PRIVATE_PAYLOAD_OR_CREDENTIAL_98f734";
const botInfo = { id: 1, is_bot: true, first_name: "Bot", username: "test_bot" };

async function captureLogs(run) {
  const original = console.error;
  const lines = [];
  console.error = (...args) => lines.push(args.join(" "));
  try {
    await run(lines);
  } finally {
    console.error = original;
  }
  return lines.join("\n");
}

test("nested causes, network codes, statuses and safe stack locations are recorded", () => {
  const network = Object.assign(new Error("fetch failed"), { code: "ECONNRESET", status: 503 });
  network.stack = "Error: fetch failed\n    at process (/private/path/bot.ts:42:7)\n    at x (/secret/path/file.js:10:2)";
  const error = new HttpError("Network request for 'getUpdates' failed!", new Error("outer", { cause: network }));
  const details = JSON.parse(describeError(error));
  assert.equal(classifyError(error), "network");
  assert.equal(details.telegramMethod, "getUpdates");
  assert.equal(details.error.cause.networkCode, "ECONNRESET");
  assert.equal(details.error.cause.httpStatus, 503);
  assert.equal(details.error.cause.message, "fetch failed");
  assert.match(details.error.cause.stack, /at process \(\/private\/path\/bot\.ts:42:7\)/);
  assert.match(details.error.cause.stack, /at x \(\/secret\/path\/file\.js:10:2\)/);
});

test("untrusted error text, payloads, URLs, credentials and cycles are never logged", async () => {
  const error = new GrammyError(
    `https://api.telegram.org/bot123:${secret}/sendMessage Authorization: Bearer ${secret}`,
    { ok: false, error_code: 503, description: `Service Unavailable ${secret}` },
    "sendMessage",
    { chat_id: 1, text: secret },
  );
  error.cause = { message: `password=${secret}`, authorization: secret, cause: error };
  error.stack = `Error: password=${secret}\n    at send (/private/file.js:5:8)`;
  const logs = await captureLogs(() => logError("Telegram polling failed unexpectedly", error));
  assert.match(logs, /Telegram API/);
  assert.match(logs, /"telegramErrorCode":503/);
  assert.match(logs, /"telegramDescription":"\[redacted\]"/);
  assert.match(logs, /\[circular\]/);
  assert.doesNotMatch(logs, new RegExp(secret));
  assert.doesNotMatch(logs, /api\.telegram\.org|Authorization|Bearer|chat_id/);
  assert.match(logs, /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/);
});

test("HTTP status embedded by grammY and response status are captured", () => {
  const error = new HttpError("Network request for 'getUpdates' failed! (503: Service Unavailable)", {
    response: { status: 503, body: secret },
  });
  const details = JSON.parse(describeError(error));
  assert.equal(details.httpStatus, 503);
  assert.equal(details.error.httpStatus, 503);
  assert.doesNotMatch(JSON.stringify(details), new RegExp(secret));
});

test("unexpected diagnostic text and function names survive redaction", async () => {
  const error = new Error("Unusual upstream quirk while reading statistics", {
    cause: Object.assign(new Error("Unexpected connection shutdown"), {
      code: "EHOSTUNREACH",
    }),
  });
  error.name = "UnexpectedWatcherError";
  error.stack = "UnexpectedWatcherError: Unusual upstream quirk\n    at fetchWatcher (/app/watcher.ts:55:12)\n    at connect (/app/client.ts:8:3)";
  const logs = await captureLogs(() => logError("Watcher refresh failed unexpectedly", error));
  assert.match(logs, /Watcher refresh failed unexpectedly/);
  assert.match(logs, /UnexpectedWatcherError/);
  assert.match(logs, /Unusual upstream quirk while reading statistics/);
  assert.match(logs, /at fetchWatcher/);
  assert.match(logs, /watcher\.ts:55:12/);
  assert.match(logs, /Unexpected connection shutdown/);
  assert.match(logs, /EHOSTUNREACH/);
});

test("credentials, URLs, structured content and payload fields are not exposed", async () => {
  const original = process.env.TELEGRAM_BOT_TOKEN;
  const token = "123456789:ABCdef_123456789_secret_token";
  process.env.TELEGRAM_BOT_TOKEN = token;
  try {
    const error = Object.assign(new Error(
      `Unexpected failure token=${secret} url=https://user:${secret}@example.org/path?key=${secret}#fragment`,
      { cause: new Error(`Authorization: Bearer ${secret}\nclient_secret="${secret}"\ndatabase=postgres://user:${secret}@host/db`) },
    ), {
      name: "CustomError",
      payload: { text: secret },
      ctx: { update: { message: { text: secret } } },
      description: `Failed for ${token}`,
    });
    error.stack = `CustomError: ${secret}\n    at run (https://api.telegram.org/bot${token}/getUpdates?access_token=${secret})`;
    const logs = await captureLogs(() => logError(`Custom context password=${secret}`, error));
    assert.match(logs, /Unexpected failure/);
    assert.match(logs, /Custom context/);
    assert.match(logs, /CustomError/);
    assert.match(logs, /redacted/);
    assert.doesNotMatch(logs, new RegExp(secret));
    assert.equal(logs.includes(token), false);
    assert.doesNotMatch(logs, /example\.org|api\.telegram\.org|fragment/);

    const structured = JSON.parse(describeError(new Error(`Unexpected payload: {\n"text": "${secret}"\n}`)));
    assert.match(structured.message, /Unexpected/);
    assert.doesNotMatch(structured.message, new RegExp(secret));
    const truncated = JSON.parse(describeError(new Error(`password="part one ${secret} ${"x".repeat(20_000)}`)));
    assert.doesNotMatch(truncated.message, new RegExp(secret));
  } finally {
    if (original === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = original;
  }
});

test("diagnostic text, stack frames and nested causes are complete", () => {
  const error = new Error("x".repeat(10_000));
  error.stack = `Error\n${Array(100).fill(`    at run (/app/${"x".repeat(500)}.js:1:1)`).join("\n")}`;
  let cause = error;
  for (let i = 0; i < 12; i++) {
    cause.cause = new Error(`cause ${i}`);
    cause = cause.cause;
  }
  const details = JSON.parse(describeError(error));
  assert.equal(details.message.length, 10_000);
  assert.equal(details.stack.split("\n").length, 100);
  assert.match(JSON.stringify(details), /cause 11/);
});

test("unexpected values, throwing getters, proxies and failed log sinks cannot throw", () => {
  const hostile = new Proxy({}, { get() { throw new Error(secret); } });
  const circular = { name: "Error" };
  circular.cause = circular;
  for (const value of [null, undefined, secret, 123n, Symbol(secret), hostile, circular]) {
    assert.doesNotThrow(() => describeError(value));
    assert.doesNotThrow(() => classifyError(value));
  }
  const original = console.error;
  console.error = () => { throw new Error("sink failed"); };
  try {
    assert.doesNotThrow(() => logError("Middleware failed", hostile));
  } finally {
    console.error = original;
  }
});

test("retryable getUpdates network and Telegram API failures are diagnosed", async () => {
  const bot = createTelegramBot("123:test", async () => {});
  bot.pollingRunning = true;
  const transformer = bot.api.config.installedTransformers()[0];
  const logs = await captureLogs(async () => {
    const network = new HttpError("Network request for 'getUpdates' failed!", {
      code: "ECONNREFUSED", message: `password=${secret}`,
    });
    await assert.rejects(() => transformer(async () => { throw network; }, "getUpdates", {}, undefined), (error) => error === network);
    const result = await transformer(async () => ({
      ok: false, error_code: 503, description: "Service Unavailable",
    }), "getUpdates", {}, undefined);
    assert.equal(result.error_code, 503);
    bot.pollingRunning = false;
    await assert.rejects(() => transformer(async () => { throw network; }, "getUpdates", {}, undefined));
  });
  assert.equal((logs.match(/getUpdates failed/g) ?? []).length, 2);
  assert.match(logs, /"networkCode":"ECONNREFUSED"/);
  assert.match(logs, /"telegramErrorCode":503/);
  assert.match(logs, /"telegramDescription":"Service Unavailable"/);
  assert.match(logs, /"telegramMethod":"getUpdates"/);
  assert.doesNotMatch(logs, new RegExp(secret));
});

test("MCP failure and failed error reply do not stop real polling or change filtering", async () => {
  const previous = process.env.TELEGRAM_ALLOWED_CHAT_IDS;
  process.env.TELEGRAM_ALLOWED_CHAT_IDS = "42";
  const received = [];
  let bot;
  try {
    bot = createTelegramBot("123:test", async (request) => {
      received.push(request.text);
      if (request.text === "first") {
        throw Object.assign(new Error("MCP tool failure"), { name: "McpError", code: "ETIMEDOUT" });
      }
      await bot.stop();
    });
    bot.botInfo = botInfo;
    const update = (id, chat, text) => ({
      update_id: id,
      message: { message_id: id, date: 1, chat: { id: chat, type: "private" }, from: { id: 7, is_bot: false, first_name: "User" }, text },
    });
    let updateCalls = 0;
    bot.api.config.use(async (_prev, method) => {
      if (method === "deleteWebhook") return { ok: true, result: true };
      if (method === "sendMessage") throw new HttpError("Network request for 'sendMessage' failed!", { code: "ECONNRESET" });
      if (method === "getUpdates") {
        updateCalls++;
        return { ok: true, result: updateCalls === 1
          ? [update(1, 99, "not allowed"), update(2, 42, "first"), update(3, 42, "second")]
          : [] };
      }
      throw new Error("Unexpected API method");
    });
    const logs = await captureLogs(async () => {
      await bot.start();
    });
    assert.deepEqual(received, ["first", "second"]);
    assert.equal(bot.isRunning(), false);
    assert.match(logs, /Message handler failed MCP/);
    assert.match(logs, /Message error reply failed network/);
    assert.match(logs, /ETIMEDOUT/);
    assert.match(logs, /ECONNRESET/);
  } finally {
    if (previous === undefined) delete process.env.TELEGRAM_ALLOWED_CHAT_IDS;
    else process.env.TELEGRAM_ALLOWED_CHAT_IDS = previous;
  }
});

test("global middleware handler does not rethrow even if logging fails", async () => {
  const bot = createTelegramBot("123:test", async () => {});
  const original = console.error;
  console.error = () => { throw new Error("sink failed"); };
  try {
    await assert.doesNotReject(() => Promise.resolve(bot.errorHandler(new BotError(new Error(secret), {}))));
  } finally {
    console.error = original;
  }
});

test("MCP tool failures are logged and rethrown without exposing tool output", async () => {
  const previous = process.env.TELEGRAM_BOT_TOKEN;
  const callTool = Client.prototype.callTool;
  process.env.TELEGRAM_BOT_TOKEN = "123:test";
  Client.prototype.callTool = async () => { throw new Error(`token=${secret}`); };
  try {
    const tools = [];
    telegramExtension({ on() {}, registerTool: (tool) => tools.push(tool) });
    const logs = await captureLogs(async () => {
      await assert.rejects(() => tools[0].execute("id", {}, undefined), new RegExp(secret));
    });
    assert.match(logs, /MCP tool call failed/);
    assert.doesNotMatch(logs, new RegExp(secret));
  } finally {
    Client.prototype.callTool = callTool;
    if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  }
});

test("polling failure is reported, but shutdown rejection is not", async () => {
  const previous = process.env.TELEGRAM_BOT_TOKEN;
  const original = {
    connect: Client.prototype.connect, close: Client.prototype.close,
    init: Bot.prototype.init, start: Bot.prototype.start,
    stop: Bot.prototype.stop, isRunning: Bot.prototype.isRunning,
  };
  process.env.TELEGRAM_BOT_TOKEN = "123:test";
  Client.prototype.connect = async () => {};
  Client.prototype.close = async () => {};
  Bot.prototype.init = async () => {};
  Bot.prototype.isRunning = () => false;
  Bot.prototype.stop = async () => {};
  try {
    for (const shutdown of [false, true]) {
      let rejectPolling;
      Client.prototype.close = async () => {
        if (shutdown) throw new Error("close failed");
      };
      Bot.prototype.start = ({ onStart }) => {
        onStart();
        return new Promise((_resolve, reject) => { rejectPolling = reject; });
      };
      const events = {};
      const notifications = [];
      telegramExtension({ on: (name, handler) => { events[name] = handler; }, registerTool() {} });
      const logs = await captureLogs(async () => {
        await events.session_start({}, { cwd: process.cwd(), ui: { notify: (...args) => notifications.push(args) } });
        if (shutdown) await events.session_shutdown();
        rejectPolling(new GrammyError("failed", { ok: false, error_code: 503, description: "Service Unavailable" }, "getUpdates", {}));
        await new Promise((resolve) => setImmediate(resolve));
      });

      assert.match(logs, /Telegram polling started/);
      assert.match(logs, /"telegramErrorCode":503/);
      assert.equal(notifications.some(([message]) => message === "Telegram polling failed"), !shutdown);
      assert.match(logs, shutdown ? /polling ended during shutdown/ : /polling failed unexpectedly/);
      if (shutdown) {
        assert.match(logs, /MCP client close failed/);
        assert.match(logs, /Shutdown complete/);
      }
      if (!shutdown) await events.session_shutdown();
    }
  } finally {
    Client.prototype.connect = original.connect;
    Client.prototype.close = original.close;
    Bot.prototype.init = original.init;
    Bot.prototype.start = original.start;
    Bot.prototype.stop = original.stop;
    Bot.prototype.isRunning = original.isRunning;
    if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  }
});

test("normal polling resolution without shutdown is reported as unexpected", async () => {
  const previous = process.env.TELEGRAM_BOT_TOKEN;
  const original = {
    connect: Client.prototype.connect, init: Bot.prototype.init,
    start: Bot.prototype.start, isRunning: Bot.prototype.isRunning,
  };
  process.env.TELEGRAM_BOT_TOKEN = "123:test";
  Client.prototype.connect = async () => {};
  Bot.prototype.init = async () => {};
  Bot.prototype.isRunning = () => false;
  Bot.prototype.start = async ({ onStart }) => { onStart(); };
  try {
    const events = {};
    const notifications = [];
    telegramExtension({ on: (name, handler) => { events[name] = handler; }, registerTool() {} });
    const logs = await captureLogs(async () => {
      await events.session_start({}, { cwd: process.cwd(), ui: { notify: (...args) => notifications.push(args) } });
      await new Promise((resolve) => setImmediate(resolve));
      await events.session_shutdown();
    });

    assert.match(logs, /polling terminated unexpectedly/);
    assert.ok(notifications.some(([message]) => message === "Telegram polling stopped unexpectedly"));
  } finally {
    Client.prototype.connect = original.connect;
    Bot.prototype.init = original.init;
    Bot.prototype.start = original.start;
    Bot.prototype.isRunning = original.isRunning;
    if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  }
});

test("duplicate startup and repeated shutdown stop polling and close MCP independently", async () => {
      const previous = process.env.TELEGRAM_BOT_TOKEN;
      const original = {
        connect: Client.prototype.connect, close: Client.prototype.close,
        init: Bot.prototype.init, start: Bot.prototype.start, stop: Bot.prototype.stop, isRunning: Bot.prototype.isRunning,
      };
      process.env.TELEGRAM_BOT_TOKEN = "123:test";
      let connectCount = 0;
      let closeCount = 0;
      let startCount = 0;
      let stopCount = 0;
      let releaseConnect;
      Client.prototype.connect = () => {
        connectCount++;
        return new Promise((resolve) => { releaseConnect = resolve; });
      };
      Client.prototype.close = async () => { closeCount++; throw new Error("close failed"); };
      Bot.prototype.init = async () => {};
      Bot.prototype.start = ({ onStart }) => { startCount++; onStart(); return new Promise(() => {}); };
      Bot.prototype.isRunning = () => true;
      Bot.prototype.stop = async () => { stopCount++; throw new Error("stop failed"); };
      try {
        const events = {};
        telegramExtension({ on: (name, handler) => { events[name] = handler; }, registerTool() {} });
        const ctx = { cwd: process.cwd(), ui: { notify() {} } };
        const logs = await captureLogs(async () => {
          const first = events.session_start({}, ctx);
          const second = events.session_start({}, ctx);
          assert.equal(first, second);
          releaseConnect();
          await Promise.all([first, second]);
          assert.equal(connectCount, 1);
          assert.equal(startCount, 1);
          await Promise.all([events.session_shutdown(), events.session_shutdown()]);
          await events.session_start({}, ctx);
          assert.equal(startCount, 1);
          assert.equal(closeCount, 1);
          assert.equal(stopCount, 1);
        });
        assert.match(logs, /MCP client close failed/);
        assert.match(logs, /Telegram bot stop failed/);
        assert.match(logs, /Shutdown completed/);
      } finally {
        Client.prototype.connect = original.connect;
        Client.prototype.close = original.close;
        Bot.prototype.init = original.init;
        Bot.prototype.start = original.start;
        Bot.prototype.stop = original.stop;
        Bot.prototype.isRunning = original.isRunning;
        if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
        else process.env.TELEGRAM_BOT_TOKEN = previous;
      }
});
