import { createApp } from "../context.ts";
import { runDigest } from "./engine.ts";

// Manual digest run, ignoring the schedule — for local testing.
const app = createApp();
await app.store.migrate();

const report = await runDigest(app.digestDeps);
await app.store.close();

console.log(
  `Digest done: ${report.usersChecked} users, ${report.messagesSent} messages, ${report.matched} matched, ${report.problems} problems`,
);
