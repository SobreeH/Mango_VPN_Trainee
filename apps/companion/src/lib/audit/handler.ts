import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveRequestUser } from "@/lib/auth/request-user";
import { createLogger } from "@/lib/logger";
import { createNetBirdClient } from "@/lib/netbird/client";
import type { NetBirdAuditEvent, NetBirdClient } from "@/lib/netbird/types";

const logger = createLogger("audit-events-api");

const auditQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  activity: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export interface AuditEventsRouteDeps {
  netbirdClient?: NetBirdClient;
}

function matchesSearch(event: NetBirdAuditEvent, needle: string): boolean {
  const haystackParts: string[] = [
    event.id,
    event.activity,
    event.activity_code,
    event.initiator_name,
    event.initiator_email,
    event.initiator_id,
    event.target_id,
  ];
  for (const val of Object.values(event.meta)) {
    if (val !== null && val !== undefined) {
      haystackParts.push(
        typeof val === "object" ? JSON.stringify(val) : String(val)
      );
    }
  }
  return haystackParts.some((part) => part.toLowerCase().includes(needle));
}

function matchesActivity(event: NetBirdAuditEvent, activityFilter: string): boolean {
  const normalized = activityFilter.toLowerCase();
  return (
    event.activity_code.toLowerCase() === normalized ||
    event.activity.toLowerCase() === normalized
  );
}

export async function handleGetAuditEvents(
  request: Request,
  deps: AuditEventsRouteDeps = {}
): Promise<NextResponse> {
  const client = deps.netbirdClient ?? createNetBirdClient();
  const currentUser = await resolveRequestUser(request, client);

  if (!currentUser) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  // Strict Admin RBAC: Audit Event records contain tenant-wide user, Device,
  // and VPN Policy activity and must never be returned to non-Admin users.
  if (currentUser.role !== "admin") {
    return NextResponse.json(
      { error: "Admin role required to access Audit Events." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const url = new URL(request.url);
  const parsed = auditQuerySchema.safeParse({
    search: url.searchParams.get("search") ?? undefined,
    activity: url.searchParams.get("activity") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid query parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const { search, activity, limit } = parsed.data;

  let events: NetBirdAuditEvent[];
  try {
    events = await client.listAuditEvents();
  } catch (error: unknown) {
    logger.error("Failed to fetch Audit Events from NetBird API.", {
      error,
      mode: client.mode,
    });
    return NextResponse.json(
      { error: "Failed to load Audit Events from MANGO VPN API." },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }

  // Sort newest first
  const sorted = [...events].sort((a, b) => {
    const tA = Date.parse(a.timestamp);
    const tB = Date.parse(b.timestamp);
    if (!Number.isNaN(tA) && !Number.isNaN(tB) && tA !== tB) {
      return tB - tA;
    }
    return b.id.localeCompare(a.id);
  });

  // Distinct activity options (prefer activity_code when present, else activity)
  const activitySet = new Set<string>();
  for (const ev of sorted) {
    const key = ev.activity_code.trim() || ev.activity.trim();
    if (key) {
      activitySet.add(key);
    }
  }
  const activities = Array.from(activitySet).sort((a, b) => a.localeCompare(b));

  const searchLower = search?.toLowerCase() ?? "";
  const activityFilter = activity ?? "";

  const filtered = sorted.filter((ev) => {
    if (activityFilter && !matchesActivity(ev, activityFilter)) {
      return false;
    }
    if (searchLower && !matchesSearch(ev, searchLower)) {
      return false;
    }
    return true;
  });

  return NextResponse.json(
    {
      items: filtered.slice(0, limit),
      total: filtered.length,
      activities,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
