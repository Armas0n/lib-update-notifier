export interface Config {
  botToken: string;
  allowedTelegramId: number;
  databaseUrl: string;
  digestTz: string;
  githubToken?: string;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var ${name}. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

export function loadConfig(): Config {
  const botToken = requireEnv("BOT_TOKEN");
  const allowedTelegramId = Number(requireEnv("ALLOWED_TELEGRAM_ID"));
  if (!Number.isInteger(allowedTelegramId)) {
    throw new Error("ALLOWED_TELEGRAM_ID must be a numeric Telegram user ID.");
  }
  return {
    botToken,
    allowedTelegramId,
    databaseUrl: requireEnv("DATABASE_URL"),
    digestTz: process.env.DIGEST_TZ || "UTC",
    githubToken: process.env.GITHUB_TOKEN || undefined,
  };
}
