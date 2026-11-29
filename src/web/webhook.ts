import type { Bot } from "grammy";

/**
 * Telegram-webhook core, kept free of Vercel types so it can be tested with
 * plain request/response doubles. Telegram is configured (via setWebhook)
 * to send an X-Telegram-Bot-Api-Secret-Token header; we reject anything that
 * doesn't match. The bot comes from a factory so a warm instance is created
 * and initialized exactly once.
 */
export interface WebhookDeps {
  secret: string;
  /** Resolves an initialized bot; may cache per warm instance. */
  getBot(): Promise<Bot>;
}

export interface MinimalRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

export interface MinimalResponse {
  status(code: number): unknown;
  end(body?: string): unknown;
}

export async function handleTelegramWebhook(
  req: MinimalRequest,
  res: MinimalResponse,
  deps: WebhookDeps,
): Promise<void> {
  if (req.method !== "POST") {
    res.status(405);
    res.end();
    return;
  }
  const header = req.headers["x-telegram-bot-api-secret-token"];
  const token = Array.isArray(header) ? header[0] : header;
  if (token !== deps.secret) {
    res.status(401);
    res.end();
    return;
  }

  if (
    !req.body || typeof req.body !== "object" ||
    !("update_id" in req.body) || !Number.isSafeInteger(req.body.update_id)
  ) {
    res.status(200);
    res.end();
    return;
  }

  try {
    const bot = await deps.getBot();
    await bot.handleUpdate(req.body as Parameters<Bot["handleUpdate"]>[0]);
    res.status(200);
  } catch {
    console.error("Telegram webhook update failed");
    res.status(500);
  }
  res.end();
}
