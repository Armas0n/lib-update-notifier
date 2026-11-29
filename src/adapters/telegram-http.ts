import type { TelegramSender } from "../ports/telegram.ts";

/** Raw Bot API call over HTTP; shared by the digest sender and admin scripts. */
export async function callBotApi<T = unknown>(
  token: string,
  method: string,
  payload?: Record<string, unknown>,
): Promise<{ ok: boolean; result?: T; description?: string }> {
  let res: Response;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: { "content-type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
    });
  } catch {
    throw new Error(`Telegram ${method} request failed`);
  }
  if (!res.ok) throw new Error(`Telegram ${method} failed (${res.status})`);
  const json = await res.json().catch(() => {
    throw new Error(`Telegram ${method} returned an invalid response`);
  }) as { ok: boolean; result?: T; description?: string };
  if (!json?.ok) {
    throw new Error(`Telegram ${method} failed (${res.status})`);
  }
  return json;
}

/** Straight Bot-API sendMessage; works from any runtime. */
export function createTelegramSender(token: string): TelegramSender {
  return {
    async sendMessage(chatId, text, keyboard) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text,
        reply_markup: keyboard && { inline_keyboard: keyboard },
        parse_mode: "HTML",
        disable_web_page_preview: true,
      });
    },
  };
}
