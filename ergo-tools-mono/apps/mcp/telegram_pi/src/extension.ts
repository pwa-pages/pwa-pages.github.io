import { readFileSync } from "node:fs";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { createTelegramBot, type TelegramRequest } from "./bot.js";
import { approvedTools, validateToolCall } from "./security.js";
import { createRosenTransport } from "./mcp-transport.js";
import { logError } from "./safe-log.js";
import { PollingManager } from "./polling.js";

const instructions = readFileSync(
  new URL("./telegram.md", import.meta.url),
  "utf8",
);

function assistantReply(messages: readonly unknown[]): string {
  const last = messages.filter(
    (message) =>
      typeof message === "object" &&
      message !== null &&
      (message as { role?: unknown }).role === "assistant",
  ).at(-1) as
    | { stopReason?: unknown; content?: unknown }
    | undefined;

  if (
    !last ||
    last.stopReason !== "stop" ||
    !Array.isArray(last.content)
  ) {
    throw new Error("Pi did not complete the Telegram request");
  }

  const text = last.content
    .filter(
      (part): part is { type: "text"; text: string } =>
        typeof part === "object" &&
        part !== null &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string",
    )
    .map((part) => part.text)
    .join("\n")
    .trim();

  return text || "Pi returned no text.";
}

export default function telegramExtension(pi: ExtensionAPI) {
  const token = process.env.TELEGRAM_BOT_TOKEN;

  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  }

  const client = new Client({
    name: "rosen-radar-telegram",
    version: "1.0.0",
  });

  let context: ExtensionContext | undefined;
  let connected = false;
  let finishRequest: ((text: string) => void) | undefined;
  let failRequest: ((error: Error) => void) | undefined;
  let generation = 0;
  let shuttingDown = false;
  let startup: Promise<void> | undefined;
  let shutdown: Promise<void> | undefined;
  let polling: PollingManager;

  for (const tool of approvedTools) {
    pi.registerTool({
      ...tool,
      label: tool.name,

      async execute(_id, params, signal) {
        if (!validateToolCall(tool.name, params)) {
          throw new Error("Invalid tool parameters");
        }

        let result: unknown;
        try {
          result = await client.callTool(
            {
              name: tool.name,
              arguments: params,
            },
            undefined,
            { signal },
          );
        } catch (error) {
          logError("MCP tool call failed", error);
          throw error;
        }

        if (typeof result !== "object" || result === null) {
          throw new Error("Invalid statistics tool response");
        }

        const response = result as {
          isError?: unknown;
          content?: unknown;
        };

        if (response.isError) {
          logError("MCP tool returned an error", new Error("Statistics tool failed"));
          throw new Error("Statistics tool failed");
        }

        if (!Array.isArray(response.content)) {
          throw new Error("Invalid statistics tool response");
        }

        const text = response.content
          .filter(
            (item): item is { type: "text"; text: string } =>
              typeof item === "object" &&
              item !== null &&
              (item as { type?: unknown }).type === "text" &&
              typeof (item as { text?: unknown }).text === "string",
          )
          .map((item) => item.text)
          .join("\n");

        if (!text || text.length > 100_000) {
          throw new Error("Invalid statistics tool response");
        }

        return {
          content: [{ type: "text", text }],
          details: {},
        };
      },
    });
  }

  const bot = createTelegramBot(token, async (request) => {
    if (!context || !connected) {
      throw new Error("Telegram session is not ready");
    }

    if (!context.isIdle() || finishRequest) {
      await reply(request, "Pi is busy. Please try again later.");
      return;
    }

    const response = new Promise<string>((resolve, reject) => {
      finishRequest = resolve;
      failRequest = reject;
    });

    try {
      pi.sendUserMessage(
        `${instructions}\n\nTelegram request:\n${request.text}`,
      );

      await reply(request, await response);
    } catch (error) {
      finishRequest = undefined;
      failRequest = undefined;
      throw error;
    }
  }, (success) => polling.observeGetUpdates(success), (error) => polling.observeFatalFailure(error));

  polling = new PollingManager(bot, (message, level) => context?.ui.notify(message, level));

  async function reply(request: TelegramRequest, text: string) {
    const characters = Array.from(text);

    const message =
      characters.length > 4000
        ? `${characters.slice(0, 3997).join("")}...`
        : text;

    await bot.api.sendMessage(request.chatId, message, {
      reply_parameters: {
        message_id: request.messageId,
        allow_sending_without_reply: true,
      },
    });
  }

  pi.on("agent_end", (event) => {
    if (!finishRequest) return;

    const finish = finishRequest;
    const fail = failRequest;

    finishRequest = undefined;
    failRequest = undefined;

    try {
      finish(assistantReply(event.messages));
    } catch (error) {
      fail?.(
        error instanceof Error
          ? error
          : new Error("Pi request failed"),
      );
    }
  });

  pi.on("session_start", (_event, ctx) => {
    if (shuttingDown) return Promise.resolve();
    if (startup) return startup;
    const sessionGeneration = ++generation;
    const active = () => !shuttingDown && generation === sessionGeneration;
    context = ctx;

    startup = (async () => {
      ctx.ui.notify("Telegram extension loaded", "info");
      ctx.ui.notify("Telegram bot token configured", "info");

      let phase = "MCP connection";
      try {
        if (!connected) {
          ctx.ui.notify("Connecting to Watcherstats MCP...", "info");

          await client.connect(createRosenTransport(ctx.cwd));

          if (!active()) {
            await client.close();
            return;
          }
          connected = true;
        }

        ctx.ui.notify("Watcherstats MCP connected", "info");

        ctx.ui.notify("Initializing Telegram bot...", "info");
        phase = "Telegram polling startup";
        polling.start();
      } catch (error) {
        logError(`${phase} ${active() ? "failed" : "ended during shutdown"}`, error);
        if (active()) ctx.ui.notify("Telegram startup failed", "error");
      }
    })();
    return startup;
  });

  pi.on("session_shutdown", () => {
    if (shutdown) return shutdown;
    // Block new requests immediately, before any await.
    shuttingDown = true;
    generation++;
    connected = false;
    context = undefined;

    const fail = failRequest;

    finishRequest = undefined;
    failRequest = undefined;

    fail?.(new Error("Pi session shut down"));

    logError("Shutdown started", undefined);
    polling.shutdown();

    shutdown = (async () => {
      await Promise.all([
        (async () => {
          try {
            await polling.stopBot();
            logError("Telegram polling stopped", undefined);
          } catch (error) {
            logError("Telegram bot stop failed", error);
          }
        })(),
        (async () => {
          try {
            await client.close();
            logError("MCP client closed", undefined);
          } catch (error) {
            logError("MCP client close failed", error);
          }
        })(),
      ]);
      logError("Shutdown completed", undefined);
    })();
    return shutdown;
  });
}
