
import { Bot } from "grammy";
import { getAddressedText } from "./mentions.js";
import { logError } from "./safe-log.js";
import { classifyPollingFailure } from "./polling.js";

export interface TelegramRequest {
  text: string;
  chatId: number;
  messageId: number;
  userId: number;
  username?: string;
}

export function createTelegramBot(
  token: string,
  onMessage: (request: TelegramRequest) => Promise<void>,
  onPollingResult?: (success: boolean) => void,
  onFatalPollingFailure?: (error: unknown) => void,
) {
  const bot = new Bot(token);

  bot.api.config.use(async (prev, method, payload, signal) => {
    try {
      const result = await prev(method, payload, signal);
      if ((method === "getMe" || method === "deleteWebhook") && result.ok === false) {
        const error = {
          name: "GrammyError", method, error_code: result.error_code,
          description: result.description, parameters: result.parameters,
        };
        if (!classifyPollingFailure(error).recoverable) onFatalPollingFailure?.(error);
      }
      if (method === "getUpdates" && bot.isRunning()) {
        onPollingResult?.(result.ok);
      }
      if (method === "getUpdates" && result.ok === false && bot.isRunning()) {
        const error = {
          name: "GrammyError",
          method,
          error_code: result.error_code,
          description: result.description,
          parameters: result.parameters,
        };
        logError("Telegram getUpdates failed (grammY may retry)", error);
        if (!classifyPollingFailure(error).recoverable) onFatalPollingFailure?.(error);
      }
      return result;
    } catch (error) {
      if ((method === "getMe" || method === "deleteWebhook") && !classifyPollingFailure(error).recoverable) {
        onFatalPollingFailure?.(error);
      }
      if (method === "getUpdates" && bot.isRunning()) {
        onPollingResult?.(false);
        logError("Telegram getUpdates failed (grammY may retry)", {
          name: "Error", method, cause: error,
        });
        if (!classifyPollingFailure(error).recoverable) onFatalPollingFailure?.(error);
      }
      throw error;
    }
  });

  // Read allowed Telegram chat IDs from environment
  const allowedChats = new Set(
    (process.env.TELEGRAM_ALLOWED_CHAT_IDS ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );

  // console.log("[telegram] Allowed chat IDs:", [...allowedChats]);

  // Log ALL incoming Telegram updates
  // This runs before any filtering
  bot.use(async (ctx, next) => {
    /*
    console.log("[telegram] RAW UPDATE:", {
      updateId: ctx.update.update_id,
      chatId: ctx.chat?.id,
      chatType: ctx.chat?.type,
      from: ctx.from?.username,
      text: ctx.message?.text,
      updateTypes: Object.keys(ctx.update),
    });
    */

    await next();
  });

  // Handle text messages
  bot.on("message:text", async (ctx) => {
    const chatId = String(ctx.chat.id);
    const text = ctx.message.text;

    /*
    console.log("[telegram] Message received:", {
      chatId,
      chatType: ctx.chat.type,
      userId: ctx.from.id,
      username: ctx.from.username,
      text,
    });
    */

    // Check if chat is allowed
    if (!allowedChats.has(chatId)) {
      /*
      console.log(
        `[telegram] Ignored: chat ${chatId} is not allowed`,
      );
      */
      return;
    }

    // Check if the bot was mentioned or replied to
    const addressedText = getAddressedText(ctx);

    if (addressedText === null) {
      /*
      console.log(
        "[telegram] Ignored: bot was not mentioned",
      );
      */
      return;
    }

    /*
    console.log(
      "[telegram] Bot addressed with:",
      addressedText,
    );
    */

    if (!addressedText) {
      await ctx.reply("Please include a question.");
      return;
    }

    // Forward the message to our handler
    try {
      await onMessage({
        text: addressedText,
        chatId: ctx.chat.id,
        messageId: ctx.message.message_id,
        userId: ctx.from.id,
        username: ctx.from.username,
      });
    } catch (error) {
      logError("Message handler failed", error);

      try {
        await ctx.reply("Sorry, something went wrong.");
      } catch (replyError) {
        logError("Message error reply failed", replyError);
      }
    }
  });

  // Catch grammY errors
  bot.catch((error) => {
    logError("Middleware failed", error);
  });

  return bot;
}
