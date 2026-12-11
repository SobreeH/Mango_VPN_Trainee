import { NextResponse } from "next/server";
import { getPool } from "@/db";
import { createLogger } from "@/lib/logger";
import { createNetBirdClient, getNetBirdApiMode } from "@/lib/netbird/client";
import type { NetBirdApiMode } from "@/lib/netbird/types";

const logger = createLogger("health-api");

export const HEALTH_PROBE_TIMEOUT_MS = 3_000;

export interface DatabaseCheckResult {
  status: "ok" | "error" | "not_configured";
  latencyMs?: number;
}

export interface NetBirdCheckResult {
  status: "ok" | "error" | "mock";
  mode: NetBirdApiMode;
  latencyMs?: number;
}

export interface HealthHandlerDeps {
  netbirdApiMode?: NetBirdApiMode;
  checkDatabase?: () => Promise<DatabaseCheckResult>;
  checkNetBird?: (mode: NetBirdApiMode) => Promise<NetBirdCheckResult>;
}

async function runWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Health check timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

async function defaultCheckDatabase(): Promise<DatabaseCheckResult> {
  if (!process.env.DATABASE_URL) {
    return { status: "not_configured" };
  }

  const startedAt = Date.now();
  try {
    const pool = getPool();
    await runWithTimeout(pool.query("SELECT 1"), HEALTH_PROBE_TIMEOUT_MS);
    return { status: "ok", latencyMs: Date.now() - startedAt };
  } catch (error: unknown) {
    logger.error("PostgreSQL readiness probe failed.", { error });
    return { status: "error", latencyMs: Date.now() - startedAt };
  }
}

async function defaultCheckNetBird(
  mode: NetBirdApiMode
): Promise<NetBirdCheckResult> {
  if (mode === "mock") {
    return { status: "mock", mode };
  }

  const startedAt = Date.now();
  try {
    const client = createNetBirdClient({
      mode: "live",
      timeoutMs: HEALTH_PROBE_TIMEOUT_MS,
    });
    await client.listUsers();
    return { status: "ok", mode, latencyMs: Date.now() - startedAt };
  } catch (error: unknown) {
    logger.error("NetBird API readiness probe failed.", { error, mode });
    return { status: "error", mode, latencyMs: Date.now() - startedAt };
  }
}

export async function handleGetHealth(
  deps: HealthHandlerDeps = {}
): Promise<NextResponse> {
  let netbirdApiMode: NetBirdApiMode;
  try {
    netbirdApiMode = deps.netbirdApiMode ?? getNetBirdApiMode();
  } catch (error: unknown) {
    logger.error("Invalid NETBIRD_API_MODE during health check.", { error });
    return NextResponse.json(
      {
        status: "degraded",
        service: "mango-companion",
        netbirdApiMode: "invalid",
        checks: {
          database: { status: "error" },
          netbird: { status: "error" },
        },
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const checkDb = deps.checkDatabase ?? defaultCheckDatabase;
  const checkNb = deps.checkNetBird ?? defaultCheckNetBird;

  const [database, netbird] = await Promise.all([
    checkDb(),
    checkNb(netbirdApiMode),
  ]);

  const dbHealthy =
    netbirdApiMode === "mock"
      ? database.status !== "error"
      : database.status === "ok";
  const netbirdHealthy =
    netbirdApiMode === "mock"
      ? netbird.status !== "error"
      : netbird.status === "ok";

  const isHealthy = dbHealthy && netbirdHealthy;

  return NextResponse.json(
    {
      status: isHealthy ? "ok" : "degraded",
      service: "mango-companion",
      netbirdApiMode,
      checks: {
        database,
        netbird,
      },
      timestamp: new Date().toISOString(),
    },
    {
      status: isHealthy ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
