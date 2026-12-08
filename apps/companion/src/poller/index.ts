import { closeDb } from "@/db";
import { DrizzleVpnSessionRepository } from "@/db/sessions-repository";
import { createNetBirdClient } from "@/lib/netbird/client";
import { reconcilePeerSnapshot } from "./sync";

const DEFAULT_POLL_INTERVAL_SECONDS = 30;

export function parsePollIntervalSeconds(
  rawValue: string | undefined = process.env.SESSION_POLL_INTERVAL_SECONDS
): number {
  if (!rawValue) {
    return DEFAULT_POLL_INTERVAL_SECONDS;
  }
  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new Error(
      `Invalid SESSION_POLL_INTERVAL_SECONDS "${rawValue}". Expected a positive integer.`
    );
  }
  return parsed;
}

async function main(): Promise<void> {
  const intervalSeconds = parsePollIntervalSeconds();
  const client = createNetBirdClient();
  const repository = new DrizzleVpnSessionRepository();

  let running = true;
  let timer: NodeJS.Timeout | null = null;

  const stop = async (signal: string) => {
    if (!running) return;
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    console.log(
      `[poller] Received ${signal}, closing PostgreSQL pool and exiting.`
    );
    await closeDb();
  };

  process.on("SIGINT", () => {
    void stop("SIGINT");
  });
  process.on("SIGTERM", () => {
    void stop("SIGTERM");
  });

  console.log(
    `[poller] Starting standalone VPN Session poller (mode=${client.mode}, interval=${intervalSeconds}s).`
  );

  let isStartup = true;

  const tick = async () => {
    if (!running) return;
    try {
      const [peers, users] = await Promise.all([
        client.listPeers(),
        client.listUsers(),
      ]);

      const summary = await reconcilePeerSnapshot({
        peers,
        users,
        repository,
        now: new Date(),
        isStartup,
      });

      console.log(
        `[poller] Tick complete (startup=${isStartup}): opened=${summary.opened} closed=${summary.closed} expired=${summary.expired} recovered=${summary.recovered} unchanged=${summary.unchanged}`
      );
      isStartup = false;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[poller] Poll cycle failed: ${message}`);
    }

    if (running) {
      timer = setTimeout(() => {
        void tick();
      }, intervalSeconds * 1000);
    }
  };

  await tick();
}

void main();
