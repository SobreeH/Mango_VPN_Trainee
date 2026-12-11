import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { closeDb } from "@/db";
import { DrizzleVpnSessionRepository } from "@/db/sessions-repository";
import { createLogger } from "@/lib/logger";
import { createNetBirdClient } from "@/lib/netbird/client";
import { reconcilePeerSnapshot } from "./sync";

const logger = createLogger("poller");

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
      logger.warn(
        "Received second shutdown signal during shutdown; forcing immediate exit.",
        { signal }
      );
      process.exit(130);
    }
    shuttingDown = true;
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    logger.info(
      "Received shutdown signal; waiting for in-flight poll before closing PostgreSQL pool.",
      { signal, deadlineMs: DEFAULT_SHUTDOWN_DEADLINE_MS }
    );
    if (inFlightTick) {
      const completed = await awaitWithDeadline(
        inFlightTick,
        DEFAULT_SHUTDOWN_DEADLINE_MS
      );
      if (!completed) {
        logger.warn(
          "Shutdown deadline reached before in-flight poll finished; closing DB pool anyway.",
          { signal, deadlineMs: DEFAULT_SHUTDOWN_DEADLINE_MS }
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

  logger.info("Starting standalone VPN Session poller.", {
    mode: client.mode,
    intervalSeconds,
  });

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

      logger.info("Poll cycle complete.", {
        startup: isStartup,
        opened: summary.opened,
        closed: summary.closed,
        expired: summary.expired,
        recovered: summary.recovered,
        unchanged: summary.unchanged,
      });
      isStartup = false;
    } catch (error: unknown) {
      logger.error("Poll cycle failed.", {
        error,
        startup: isStartup,
        mode: client.mode,
      });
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
