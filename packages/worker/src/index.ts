import { handle } from "./app";
import type { Env } from "./d1";
import { Store } from "./store";

const DAY_MS = 24 * 60 * 60 * 1000;

export default {
  fetch: (request: Request, env: Env) => handle(request, env),

  /** Daily cron: deletes sessions, and their audit logs, created more than 24 hours ago. */
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const deleted = await new Store(env.soc_copilot).deleteCreatedBefore(new Date(Date.now() - DAY_MS).toISOString());
    console.log(`Deleted ${deleted} expired sessions`);
  },
};
