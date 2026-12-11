import { cookies } from "next/headers";
import { PortalClient } from "@/components/PortalClient";
import { LOCALE_COOKIE_NAME, resolveLocale } from "@/lib/i18n";
import { createLogger } from "@/lib/logger";
import { createNetBirdClient, getNetBirdApiMode } from "@/lib/netbird/client";
import { DEFAULT_MIN_WINDOWS_CLIENT_VERSION } from "@/lib/netbird/version";
import { loadPortalData } from "@/lib/portal/load-portal-data";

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
  const portalData = await loadPortalData({
    cookieHeader,
    netbirdClient,
    logger,
  });

  const windowsDownloadUrl = resolveWindowsDownloadUrl(
    process.env.WINDOWS_CLIENT_DOWNLOAD_URL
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
      authProviderLabel={authProviderLabel}
      windowsDownloadUrl={windowsDownloadUrl}
      adminDashboardUrl={deriveAdminDashboardUrl()}
    />
  );
}
