import { loadConfig } from "../config.ts";
import { createPostgresStore } from "../adapters/postgres-subscriptions.ts";

const config = loadConfig();
const store = createPostgresStore(config.databaseUrl);
await store.migrate();
await store.close();
console.log("Migrations applied");
