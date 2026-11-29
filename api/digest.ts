import { setApiHeaders, type ApiRequest, type ApiResponse } from "../src/web/http.ts";

import { createApp } from "../src/context.ts";
import { handleDigestRequest } from "../src/web/digest.ts";

let app: ReturnType<typeof createApp> | undefined;

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setApiHeaders(res);
  // Vercel Cron sends `Authorization: Bearer $CRON_SECRET` when one is set.
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    res.status(503).end();
    return;
  }
  if (req.headers.authorization !== `Bearer ${cronSecret}`) {
    res.status(401).end();
    return;
  }

  app ??= createApp();
  if (req.query.sync === "1") {
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); res.status(405).end(); return; }
    if (!app.syncTimer) { res.status(409).end(); return; }
    await app.syncTimer(true);
    res.status(200).json({ synchronized: true });
    return;
  }
  const force = req.query.force === "1";
  const { status, body } = await handleDigestRequest(app.digestDeps, { force });
  await app.syncTimer?.();
  res.status(status).json(body);
}
