import type { SerializedSession } from "@/components/PortalClient";
import {
  createMockSeedSessions,
  DrizzleVpnSessionRepository,
  InMemoryVpnSessionRepository,
  type VpnSessionRepository,
} from "@/db/sessions-repository";
import {
  resolveUserFromCookieHeader,
  type AuthenticatedUser,
} from "@/lib/auth/request-user";
import { createLogger, type Logger } from "@/lib/logger";
import {
  classifyNetBirdError,
  createNetBirdClient,
  type NetBirdErrorReason,
} from "@/lib/netbird/client";
import { filterUserDevicePeers } from "@/lib/netbird/peer-filter";
import type {
  NetBirdAuditEvent,
  NetBirdClient,
  NetBirdPeer,
  NetBirdPostureCheck,
  NetBirdUser,
} from "@/lib/netbird/types";
import {
  DEFAULT_MIN_WINDOWS_CLIENT_VERSION,
  resolveMinWindowsClientVersion,
} from "@/lib/netbird/version";

const defaultLogger = createLogger("companion-page");

export interface LoadPortalDataDeps {
  cookieHeader: string | null;
  mockHeader?: string | null;
  netbirdClient?: NetBirdClient;
  repository?: VpnSessionRepository;
  logger?: Logger;
}

export interface PortalDataResult {
  user: AuthenticatedUser | null;
  users: NetBirdUser[];
  devices: NetBirdPeer[];
  initialAuditEvents: NetBirdAuditEvent[];
  minClientVersion: string;
  initialSessions: SerializedSession[];
  initialPagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  netbirdDegraded: boolean;
  netbirdErrorReason: NetBirdErrorReason | null;
}

const ERROR_REASON_PRIORITY: Record<NetBirdErrorReason, number> = {
  unavailable: 1,
  not_found: 2,
  auth: 3,
  config: 4,
};

function mergeErrorReason(
  current: NetBirdErrorReason | null,
  next: NetBirdErrorReason
): NetBirdErrorReason {
  if (!current) {
    return next;
  }
  return ERROR_REASON_PRIORITY[next] > ERROR_REASON_PRIORITY[current]
    ? next
    : current;
}

export async function loadPortalData(
  deps: LoadPortalDataDeps
): Promise<PortalDataResult> {
  const logger = deps.logger ?? defaultLogger;

  let netbirdDegraded = false;
  let netbirdErrorReason: NetBirdErrorReason | null = null;
  let netbirdClient: NetBirdClient | undefined = deps.netbirdClient;

  if (!netbirdClient) {
    try {
      netbirdClient = createNetBirdClient();
    } catch (error: unknown) {
      netbirdDegraded = true;
      netbirdErrorReason = mergeErrorReason(
        netbirdErrorReason,
        classifyNetBirdError(error)
      );
      logger.warn(
        "Failed to initialize NetBird API client; serving degraded Companion Portal view.",
        { error }
      );
    }
  }

  let user: AuthenticatedUser | null = null;
  try {
    user = await resolveUserFromCookieHeader(
      deps.cookieHeader,
      deps.mockHeader ?? null,
      netbirdClient
    );
  } catch (error: unknown) {
    netbirdDegraded = true;
    netbirdErrorReason = mergeErrorReason(
      netbirdErrorReason,
      classifyNetBirdError(error)
    );
    logger.warn(
      "Failed to resolve authenticated user; serving degraded Companion Portal view.",
      { error }
    );
  }

  if (user?.degraded) {
    netbirdDegraded = true;
  }

  let devices: NetBirdPeer[] = [];
  let users: NetBirdUser[] = [];
  let initialAuditEvents: NetBirdAuditEvent[] = [];
  let minClientVersion = resolveMinWindowsClientVersion([]);
  let initialSessions: SerializedSession[] = [];
  let initialPagination = { page: 1, pageSize: 10, total: 0, totalPages: 1 };

  if (user && user.provisioned !== false) {
    if (netbirdClient) {
      const [allPeers, allUsers, postureChecks, auditEvents] =
        await Promise.all([
          netbirdClient.listPeers().catch((error: unknown) => {
            netbirdDegraded = true;
            netbirdErrorReason = mergeErrorReason(
              netbirdErrorReason,
              classifyNetBirdError(error)
            );
            logger.warn(
              "Failed to load NetBird peers; serving degraded Companion Portal view.",
              { error }
            );
            return [] as NetBirdPeer[];
          }),
          netbirdClient.listUsers().catch((error: unknown) => {
            netbirdDegraded = true;
            netbirdErrorReason = mergeErrorReason(
              netbirdErrorReason,
              classifyNetBirdError(error)
            );
            logger.warn(
              "Failed to load NetBird users; serving degraded Companion Portal view.",
              { error }
            );
            return [] as NetBirdUser[];
          }),
          netbirdClient.listPostureChecks().catch((error: unknown) => {
            netbirdDegraded = true;
            netbirdErrorReason = mergeErrorReason(
              netbirdErrorReason,
              classifyNetBirdError(error)
            );
            logger.warn(
              "Failed to load NetBird posture checks; falling back to MIN_WINDOWS_CLIENT_VERSION.",
              { error }
            );
            return [] as NetBirdPostureCheck[];
          }),
          user.role === "admin"
            ? netbirdClient.listAuditEvents().catch((error: unknown) => {
                netbirdDegraded = true;
                netbirdErrorReason = mergeErrorReason(
                  netbirdErrorReason,
                  classifyNetBirdError(error)
                );
                logger.warn(
                  "Failed to preload NetBird Audit Events; serving degraded view.",
                  { error }
                );
                return [] as NetBirdAuditEvent[];
              })
            : Promise.resolve<NetBirdAuditEvent[]>([]),
        ]);

      initialAuditEvents = auditEvents;
      minClientVersion =
        resolveMinWindowsClientVersion(postureChecks) ||
        DEFAULT_MIN_WINDOWS_CLIENT_VERSION;

      const userDevicePeers = filterUserDevicePeers(allPeers);
      devices =
        user.role === "admin"
          ? userDevicePeers
          : userDevicePeers.filter((peer) => peer.user_id === user.id);

      // Filter out NetBird service accounts with empty emails for directory views
      users =
        user.role === "admin"
          ? allUsers.filter((u) => u.email.trim().length > 0)
          : allUsers.filter((u) => u.id === user.id);
    }

    const repo =
      deps.repository ??
      (process.env.DATABASE_URL
        ? new DrizzleVpnSessionRepository()
        : new InMemoryVpnSessionRepository(createMockSeedSessions()));

    const isDegradedEmailScope =
      user.role !== "admin" &&
      user.degraded === true &&
      user.id.startsWith("degraded:");

    try {
      const result = await repo.listSessions({
        page: 1,
        pageSize: 10,
        userId:
          user.role === "admin"
            ? undefined
            : isDegradedEmailScope
              ? undefined
              : user.id,
        userEmail: isDegradedEmailScope ? user.email : undefined,
      });

      initialSessions = result.items.map((row) => ({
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
      }));
      initialPagination = {
        page: result.page,
        pageSize: result.pageSize,
        total: result.total,
        totalPages: result.totalPages,
      };
    } catch (error: unknown) {
      logger.error("Failed to load VPN Session history from repository.", {
        error,
      });
    }
  }

  return {
    user,
    users,
    devices,
    initialAuditEvents,
    minClientVersion,
    initialSessions,
    initialPagination,
    netbirdDegraded,
    netbirdErrorReason: netbirdDegraded
      ? (netbirdErrorReason ?? "unavailable")
      : null,
  };
}
