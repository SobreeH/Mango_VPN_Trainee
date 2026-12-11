import { NextResponse } from "next/server";
import { z } from "zod";
import {
  VPN_SESSION_STATUSES,
  type VpnSessionStatus,
} from "@/db/schema";
import {
  createMockSeedSessions,
  DrizzleVpnSessionRepository,
  InMemoryVpnSessionRepository,
  type VpnSessionRepository,
} from "@/db/sessions-repository";
import { resolveRequestUser } from "@/lib/auth/request-user";
import { createNetBirdClient, getNetBirdApiMode } from "@/lib/netbird/client";
import type { NetBirdClient } from "@/lib/netbird/types";
import { buildSessionsCsv } from "./csv";

const MAX_EXPORT_ROWS = 5000;

const exportQuerySchema = z.object({
  status: z.enum(VPN_SESSION_STATUSES).optional(),
  deviceId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  search: z.string().trim().max(100).optional(),
});

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(VPN_SESSION_STATUSES).optional(),
  deviceId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  search: z.string().trim().max(100).optional(),
});

export interface SessionsRouteDeps {
  repository?: VpnSessionRepository;
  netbirdClient?: NetBirdClient;
}

let cachedMockRepo: InMemoryVpnSessionRepository | null = null;

function getDefaultRepository(): VpnSessionRepository {
  if (process.env.DATABASE_URL) {
    return new DrizzleVpnSessionRepository();
  }
  if (getNetBirdApiMode() === "mock") {
    if (!cachedMockRepo) {
      cachedMockRepo = new InMemoryVpnSessionRepository(
        createMockSeedSessions()
      );
    }
    return cachedMockRepo;
  }
  return new DrizzleVpnSessionRepository();
}

export async function handleGetSessions(
  request: Request,
  deps: SessionsRouteDeps = {}
): Promise<NextResponse> {
  const client = deps.netbirdClient ?? createNetBirdClient();
  const currentUser = await resolveRequestUser(request, client);

  if (!currentUser) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 }
    );
  }

  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    page: url.searchParams.get("page") ?? undefined,
    pageSize: url.searchParams.get("pageSize") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    deviceId: url.searchParams.get("deviceId") ?? undefined,
    userId: url.searchParams.get("userId") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid query parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { page, pageSize, status, deviceId, userId, search } = parsed.data;

  // Enforce strict RBAC: non-admin users can only view their own VPN Sessions
  const isDegradedEmailScope =
    currentUser.role !== "admin" &&
    currentUser.degraded === true &&
    currentUser.id.startsWith("degraded:");
  const scopedUserId =
    currentUser.role === "admin"
      ? userId
      : isDegradedEmailScope
        ? undefined
        : currentUser.id;
  const scopedUserEmail = isDegradedEmailScope ? currentUser.email : undefined;

  const repository = deps.repository ?? getDefaultRepository();
  const result = await repository.listSessions({
    page,
    pageSize,
    status: status as VpnSessionStatus | undefined,
    deviceId,
    userId: scopedUserId,
    userEmail: scopedUserEmail,
    search: search || undefined,
  });

  return NextResponse.json(
    {
      items: result.items.map((row) => ({
        id: row.id,
        userId: row.userId,
        userEmail: row.userEmail,
        deviceId: row.deviceId,
        deviceName: row.deviceName,
        vpnIp: row.vpnIp,
        connectedAt: row.connectedAt.toISOString(),
        disconnectedAt: row.disconnectedAt
          ? row.disconnectedAt.toISOString()
          : null,
        status: row.status,
      })),
      pagination: {
        page: result.page,
        pageSize: result.pageSize,
        total: result.total,
        totalPages: result.totalPages,
      },
    },
    { status: 200 }
  );
}

export async function handleExportSessionsCsv(
  request: Request,
  deps: SessionsRouteDeps = {}
): Promise<NextResponse> {
  const client = deps.netbirdClient ?? createNetBirdClient();
  const currentUser = await resolveRequestUser(request, client);

  if (!currentUser) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 }
    );
  }

  const url = new URL(request.url);
  const parsed = exportQuerySchema.safeParse({
    status: url.searchParams.get("status") ?? undefined,
    deviceId: url.searchParams.get("deviceId") ?? undefined,
    userId: url.searchParams.get("userId") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid query parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { status, deviceId, userId, search } = parsed.data;
  const isDegradedEmailScope =
    currentUser.role !== "admin" &&
    currentUser.degraded === true &&
    currentUser.id.startsWith("degraded:");
  const scopedUserId =
    currentUser.role === "admin"
      ? userId
      : isDegradedEmailScope
        ? undefined
        : currentUser.id;
  const scopedUserEmail = isDegradedEmailScope ? currentUser.email : undefined;

  const repository = deps.repository ?? getDefaultRepository();
  const result = await repository.listSessions({
    page: 1,
    pageSize: MAX_EXPORT_ROWS,
    status: status as VpnSessionStatus | undefined,
    deviceId,
    userId: scopedUserId,
    userEmail: scopedUserEmail,
    search: search || undefined,
  });

  const csv = buildSessionsCsv(
    result.items.map((row) => ({
      userEmail: row.userEmail,
      deviceName: row.deviceName,
      vpnIp: row.vpnIp,
      connectedAt: row.connectedAt.toISOString(),
      disconnectedAt: row.disconnectedAt
        ? row.disconnectedAt.toISOString()
        : null,
      status: row.status,
    })),
    currentUser.role === "admin"
  );

  return new NextResponse(`\uFEFF${csv}`, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="mango-vpn-sessions.csv"',
      "Cache-Control": "no-store",
    },
  });
}
