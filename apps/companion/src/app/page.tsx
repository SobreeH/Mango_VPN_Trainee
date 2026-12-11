import { cookies } from "next/headers";
import {
  PortalClient,
  type SerializedSession,
} from "@/components/PortalClient";
import {
  createMockSeedSessions,
  DrizzleVpnSessionRepository,
  InMemoryVpnSessionRepository,
} from "@/db/sessions-repository";
import { resolveUserFromCookieHeader } from "@/lib/auth/request-user";
import { LOCALE_COOKIE_NAME, resolveLocale } from "@/lib/i18n";
import { createLogger } from "@/lib/logger";
import { createNetBirdClient, getNetBirdApiMode } from "@/lib/netbird/client";
import { filterUserDevicePeers } from "@/lib/netbird/peer-filter";
import type {
  NetBirdAuditEvent,
  NetBirdPeer,
  NetBirdUser,
} from "@/lib/netbird/types";
import {
  DEFAULT_MIN_WINDOWS_CLIENT_VERSION,
  resolveMinWindowsClientVersion,
} from "@/lib/netbird/version";

const logger = createLogger("companion-page");

export const dynamic = "force-dynamic";

const DEFAULT_WINDOWS_DOWNLOAD_URL = "https://pkgs.netbird.io/windows/x64";

function resolveWindowsDownloadUrl(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_WINDOWS_DOWNLOAD_URL;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    // fall through to safe default
  }
  logger.warn(
    "Ignoring invalid or non-HTTPS WINDOWS_CLIENT_DOWNLOAD_URL; using default."
  );
  return DEFAULT_WINDOWS_DOWNLOAD_URL;
}

function deriveAdminDashboardUrl(): string {
  const issuer = process.env.OIDC_ISSUER_URL;
  if (issuer) {
    try {
      const parsed = new URL(issuer);
      return parsed.origin;
    } catch {
      // fall through
    }
  }
  return "http://admin.mango.localhost:8080";
}

export default async function HomePage() {
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE_NAME)?.value);
  const initialTheme =
    cookieStore.get("mango_theme")?.value === "dark" ? "dark" : "light";
  const cookieHeader = cookieStore
    .getAll()
    .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
    .join("; ");

  const apiMode = getNetBirdApiMode();
  const netbirdClient = createNetBirdClient();
  const user = await resolveUserFromCookieHeader(
    cookieHeader,
    null,
    netbirdClient
  );

  let devices: NetBirdPeer[] = [];
  let users: NetBirdUser[] = [];
  let initialAuditEvents: NetBirdAuditEvent[] = [];
  let minClientVersion = resolveMinWindowsClientVersion([]);
  let initialSessions: SerializedSession[] = [];
  let initialPagination = { page: 1, pageSize: 10, total: 0, totalPages: 1 };

  if (user && user.provisioned !== false) {
    const [allPeers, allUsers, postureChecks, auditEvents] = await Promise.all([
      netbirdClient.listPeers(),
      netbirdClient.listUsers(),
      netbirdClient.listPostureChecks().catch((error: unknown) => {
        logger.warn(
          "Failed to load NetBird posture checks; falling back to MIN_WINDOWS_CLIENT_VERSION.",
          { error }
        );
        return [];
      }),
      user.role === "admin"
        ? netbirdClient.listAuditEvents().catch((error: unknown) => {
            logger.warn("Failed to preload NetBird Audit Events.", { error });
            return [];
          })
        : Promise.resolve<NetBirdAuditEvent[]>([]),
    ]);

    initialAuditEvents = auditEvents;

    minClientVersion = resolveMinWindowsClientVersion(postureChecks);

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

    const repo = process.env.DATABASE_URL
      ? new DrizzleVpnSessionRepository()
      : new InMemoryVpnSessionRepository(createMockSeedSessions());

    const result = await repo.listSessions({
      page: 1,
      pageSize: 10,
      userId: user.role === "admin" ? undefined : user.id,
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
  }

  const windowsDownloadUrl = resolveWindowsDownloadUrl(
    process.env.WINDOWS_CLIENT_DOWNLOAD_URL
  );
  const authProviderLabel = process.env.AUTH_PROVIDER_LABEL?.trim() || "";

  return (
    <PortalClient
      key={user?.id ?? "anonymous"}
      initialLocale={locale}
      initialTheme={initialTheme}
      apiMode={apiMode}
      user={user}
      users={users}
      devices={devices}
      initialSessions={initialSessions}
      initialPagination={initialPagination}
      initialAuditEvents={initialAuditEvents}
      minClientVersion={minClientVersion || DEFAULT_MIN_WINDOWS_CLIENT_VERSION}
      authProviderLabel={authProviderLabel}
      windowsDownloadUrl={windowsDownloadUrl}
      adminDashboardUrl={deriveAdminDashboardUrl()}
    />
  );
}
