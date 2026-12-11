import crypto from "node:crypto";
import { and, count, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { getDb, type CompanionDatabase } from "./index";
import {
  vpnSessions,
  type NewVpnSessionRow,
  type VpnSessionRow,
  type VpnSessionStatus,
} from "./schema";

export interface ListSessionsParams {
  page: number;
  pageSize: number;
  userId?: string;
  userEmail?: string;
  deviceId?: string;
  status?: VpnSessionStatus;
  search?: string;
}

export interface PaginatedSessionsResult {
  items: VpnSessionRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface VpnSessionRepository {
  findActiveSessions(): Promise<VpnSessionRow[]>;
  insertSession(row: NewVpnSessionRow): Promise<VpnSessionRow>;
  closeSession(
    id: string,
    disconnectedAt: Date,
    status: Exclude<VpnSessionStatus, "active">
  ): Promise<void>;
  listSessions(params: ListSessionsParams): Promise<PaginatedSessionsResult>;
}

export class DrizzleVpnSessionRepository implements VpnSessionRepository {
  constructor(private readonly db: CompanionDatabase = getDb()) {}

  async findActiveSessions(): Promise<VpnSessionRow[]> {
    return this.db
      .select()
      .from(vpnSessions)
      .where(eq(vpnSessions.status, "active"));
  }

  async insertSession(row: NewVpnSessionRow): Promise<VpnSessionRow> {
    const [inserted] = await this.db
      .insert(vpnSessions)
      .values(row)
      .returning();
    if (!inserted) {
      throw new Error("Failed to insert vpn_sessions row.");
    }
    return inserted;
  }

  async closeSession(
    id: string,
    disconnectedAt: Date,
    status: Exclude<VpnSessionStatus, "active">
  ): Promise<void> {
    await this.db
      .update(vpnSessions)
      .set({ disconnectedAt, status })
      .where(eq(vpnSessions.id, id));
  }

  async listSessions(
    params: ListSessionsParams
  ): Promise<PaginatedSessionsResult> {
    const conditions: SQL[] = [];
    if (params.userId) {
      conditions.push(eq(vpnSessions.userId, params.userId));
    }
    if (params.userEmail) {
      conditions.push(
        sql`LOWER(${vpnSessions.userEmail}) = LOWER(${params.userEmail})`
      );
    }
    if (params.deviceId) {
      conditions.push(eq(vpnSessions.deviceId, params.deviceId));
    }
    if (params.status) {
      conditions.push(eq(vpnSessions.status, params.status));
    }
    if (params.search) {
      const escaped = params.search.replace(/[\\%_]/g, "\\$&");
      const pattern = `%${escaped}%`;
      const searchCond = or(
        ilike(vpnSessions.deviceName, pattern),
        ilike(vpnSessions.userEmail, pattern),
        sql`CAST(${vpnSessions.vpnIp} AS TEXT) ILIKE ${pattern}`
      );
      if (searchCond) {
        conditions.push(searchCond);
      }
    }

    const whereClause =
      conditions.length > 0 ? and(...conditions) : undefined;
    const offset = (params.page - 1) * params.pageSize;

    const [items, totalResult] = await Promise.all([
      this.db
        .select()
        .from(vpnSessions)
        .where(whereClause)
        .orderBy(desc(vpnSessions.connectedAt))
        .limit(params.pageSize)
        .offset(offset),
      this.db
        .select({ value: count() })
        .from(vpnSessions)
        .where(whereClause),
    ]);

    const total = Number(totalResult[0]?.value ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / params.pageSize));

    return {
      items,
      total,
      page: params.page,
      pageSize: params.pageSize,
      totalPages,
    };
  }
}

export class InMemoryVpnSessionRepository implements VpnSessionRepository {
  private readonly rows: VpnSessionRow[];

  constructor(initialRows: VpnSessionRow[] = []) {
    this.rows = initialRows.map((row) => ({ ...row }));
  }

  getAll(): VpnSessionRow[] {
    return this.rows.map((row) => ({ ...row }));
  }

  async findActiveSessions(): Promise<VpnSessionRow[]> {
    return this.rows
      .filter((row) => row.status === "active")
      .map((row) => ({ ...row }));
  }

  async insertSession(row: NewVpnSessionRow): Promise<VpnSessionRow> {
    const created: VpnSessionRow = {
      id: row.id ?? crypto.randomUUID(),
      userId: row.userId,
      userEmail: row.userEmail,
      deviceId: row.deviceId,
      deviceName: row.deviceName,
      vpnIp: row.vpnIp,
      connectedAt: row.connectedAt,
      disconnectedAt: row.disconnectedAt ?? null,
      status: row.status,
    };
    this.rows.push(created);
    return { ...created };
  }

  async closeSession(
    id: string,
    disconnectedAt: Date,
    status: Exclude<VpnSessionStatus, "active">
  ): Promise<void> {
    const existing = this.rows.find((row) => row.id === id);
    if (existing) {
      existing.disconnectedAt = disconnectedAt;
      existing.status = status;
    }
  }

  async listSessions(
    params: ListSessionsParams
  ): Promise<PaginatedSessionsResult> {
    const filtered = this.rows
      .filter((row) => {
        if (params.userId && row.userId !== params.userId) return false;
        if (
          params.userEmail &&
          row.userEmail.toLowerCase() !== params.userEmail.toLowerCase()
        ) {
          return false;
        }
        if (params.deviceId && row.deviceId !== params.deviceId) return false;
        if (params.status && row.status !== params.status) return false;
        if (params.search) {
          const needle = params.search.toLowerCase();
          const matchesField =
            row.deviceName.toLowerCase().includes(needle) ||
            row.vpnIp.toLowerCase().includes(needle) ||
            row.userEmail.toLowerCase().includes(needle);
          if (!matchesField) return false;
        }
        return true;
      })
      .sort((a, b) => b.connectedAt.getTime() - a.connectedAt.getTime());

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / params.pageSize));
    const offset = (params.page - 1) * params.pageSize;
    const items = filtered
      .slice(offset, offset + params.pageSize)
      .map((row) => ({ ...row }));

    return {
      items,
      total,
      page: params.page,
      pageSize: params.pageSize,
      totalPages,
    };
  }
}

export function createMockSeedSessions(): VpnSessionRow[] {
  return [
    {
      id: "00000000-0000-4000-8000-000000000001",
      userId: "user-uuid-001",
      userEmail: "alice@company.local",
      deviceId: "peer-uuid-001",
      deviceName: "DESKTOP-WIN11-01",
      vpnIp: "100.64.0.12",
      connectedAt: new Date("2026-12-08T08:00:00Z"),
      disconnectedAt: null,
      status: "active",
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      userId: "user-uuid-001",
      userEmail: "alice@company.local",
      deviceId: "peer-uuid-002",
      deviceName: "LAPTOP-WIN11-02",
      vpnIp: "100.64.0.15",
      connectedAt: new Date("2026-12-07T09:00:00Z"),
      disconnectedAt: new Date("2026-12-07T17:00:00Z"),
      status: "expired",
    },
    {
      id: "00000000-0000-4000-8000-000000000003",
      userId: "user-uuid-002",
      userEmail: "admin@company.local",
      deviceId: "peer-uuid-003",
      deviceName: "ADMIN-WIN11-01",
      vpnIp: "100.64.0.2",
      connectedAt: new Date("2026-12-08T07:30:00Z"),
      disconnectedAt: null,
      status: "active",
    },
  ];
}
