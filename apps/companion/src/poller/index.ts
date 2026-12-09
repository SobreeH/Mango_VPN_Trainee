import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { closeDb } from "@/db";
import { DrizzleVpnSessionRepository } from "@/db/sessions-repository";
import { createNetBirdClient } from "@/lib/netbird/client";
import { reconcilePeerSnapshot } from "./sync";

const DEFAULT_POLL_INTERVAL_SECONDS = 30;
export const DEFAULT_SHUTDOWN_DEADLINE_MS = 5_000;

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

/**
 * Awaits a promise up to `deadlineMs`. Returns true if settled before deadline,
 * or false if the shutdown deadline elapsed first.
 */
export async function awaitWithDeadline(
  promise: Promise<unknown>,
  deadlineMs: number = DEFAULT_SHUTDOWN_DEADLINE_MS
): Promise<boolean> {
  let timer: NodeJS.Timeout | null = null;
  try {
    const result = await Promise.race([
      promise.then(
        () => true,
        () => true
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), deadlineMs);
      }),
    ]);
    return result;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export function isDirectEntrypoint(
  argvEntry: string | undefined = process.argv[1],
  moduleUrl: string = import.meta.url
): boolean {
  if (!argvEntry) {
    return false;
  }
  try {
    const resolvedArgv = fs.realpathSync(argvEntry);
    const resolvedModule = fs.realpathSync(fileURLToPath(moduleUrl));
    return resolvedArgv === resolvedModule;
  } catch {
    return false;
  }
}

export async function runPoller(): Promise<void> {
  const intervalSeconds = parsePollIntervalSeconds();
  const client = createNetBirdClient();
  const repository = new DrizzleVpnSessionRepository();

  let running = true;
  let shuttingDown = false;
  let timer: NodeJS.Timeout | null = null;
  let inFlightTick: Promise<void> | null = null;

  const stop = async (signal: string) => {
    if (shuttingDown) {
      console.warn(
        `[poller] Received second ${signal} during shutdown, forcing immediate exit.`
      );
      process.exit(130);
    }
    shuttingDown = true;
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    console.log(
      `[poller] Received ${signal}, waiting up to ${DEFAULT_SHUTDOWN_DEADLINE_MS}ms for in-flight poll before closing PostgreSQL pool.`
    );
    if (inFlightTick) {
      const completed = await awaitWithDeadline(
        inFlightTick,
        DEFAULT_SHUTDOWN_DEADLINE_MS
      );
      if (!completed) {
        console.warn(
          "[poller] Shutdown deadline reached before in-flight poll finished; closing DB pool anyway."
        );
      }
    }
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

  const executeTick = async () => {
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
  };

  const scheduleNext = () => {
    if (!running) return;
    timer = setTimeout(() => {
      void runTickAndSchedule();
    }, intervalSeconds * 1000);
  };

  const runTickAndSchedule = async () => {
    if (!running) return;
    inFlightTick = executeTick().finally(() => {
      inFlightTick = null;
    });
    await inFlightTick;
    scheduleNext();
  };

  await runTickAndSchedule();
}

if (isDirectEntrypoint()) {
  void runPoller();
}
