import { cookies } from "next/headers";
import { PortalClient } from "@/components/PortalClient";
import {
  DEFAULT_ADMIN_DASHBOARD_ORIGIN,
  resolveWindowsDownloadUrl,
} from "@/lib/download-url";
import { LOCALE_COOKIE_NAME, resolveLocale } from "@/lib/i18n";
import { createLogger } from "@/lib/logger";
import { getNetBirdApiMode } from "@/lib/netbird/client";
import type { NetBirdApiMode } from "@/lib/netbird/types";
import { DEFAULT_MIN_WINDOWS_CLIENT_VERSION } from "@/lib/netbird/version";
import { loadPortalData } from "@/lib/portal/load-portal-data";

const logger = createLogger("companion-page");

export const dynamic = "force-dynamic";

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
  return DEFAULT_ADMIN_DASHBOARD_ORIGIN;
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

  let apiMode: NetBirdApiMode = "live";
  try {
    apiMode = getNetBirdApiMode();
  } catch (error: unknown) {
    logger.warn(
      "Invalid NETBIRD_API_MODE; falling back to degraded live mode.",
      { error }
    );
  }
  const portalData = await loadPortalData({
    cookieHeader,
    logger,
  });

  const adminDashboardUrl = deriveAdminDashboardUrl();
  const windowsDownloadUrl = resolveWindowsDownloadUrl(
    process.env.WINDOWS_CLIENT_DOWNLOAD_URL,
    adminDashboardUrl
  );
  const authProviderLabel = process.env.AUTH_PROVIDER_LABEL?.trim() || "";

  return (
    <PortalClient
      key={portalData.user?.id ?? "anonymous"}
      initialLocale={locale}
      initialTheme={initialTheme}
      apiMode={apiMode}
      user={portalData.user}
      users={portalData.users}
      devices={portalData.devices}
      initialSessions={portalData.initialSessions}
      initialPagination={portalData.initialPagination}
      initialAuditEvents={portalData.initialAuditEvents}
      minClientVersion={
        portalData.minClientVersion || DEFAULT_MIN_WINDOWS_CLIENT_VERSION
      }
      netbirdDegraded={portalData.netbirdDegraded}
      netbirdErrorReason={portalData.netbirdErrorReason}
      authProviderLabel={authProviderLabel}
      windowsDownloadUrl={windowsDownloadUrl}
      adminDashboardUrl={adminDashboardUrl}
    />
  );
}
