import { createLogger } from "@/lib/logger";

const logger = createLogger("download-url");

export const DEFAULT_ADMIN_DASHBOARD_ORIGIN = "http://admin.mango.localhost:8080";
export const WINDOWS_INSTALLER_PATH = "/downloads/mango-vpn-setup.exe";
export const SHA256_SUMS_PATH = "/downloads/SHA256SUMS.txt";

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower === "127.0.0.1" ||
    lower === "[::1]" ||
    lower === "::1"
  );
}

export function isAllowedDownloadUrl(parsed: URL): boolean {
  if (parsed.protocol === "https:") {
    return true;
  }
  if (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname)) {
    return true;
  }
  return false;
}

export function buildDefaultWindowsDownloadUrl(
  adminDashboardUrl: string = DEFAULT_ADMIN_DASHBOARD_ORIGIN
): string {
  try {
    const parsed = new URL(adminDashboardUrl);
    if (isAllowedDownloadUrl(parsed)) {
      return `${parsed.origin}${WINDOWS_INSTALLER_PATH}`;
    }
  } catch {
    // fall through to default origin
  }
  return `${DEFAULT_ADMIN_DASHBOARD_ORIGIN}${WINDOWS_INSTALLER_PATH}`;
}

export function resolveWindowsDownloadUrl(
  raw: string | undefined,
  adminDashboardUrl: string = DEFAULT_ADMIN_DASHBOARD_ORIGIN
): string {
  const fallback = buildDefaultWindowsDownloadUrl(adminDashboardUrl);
  const trimmed = raw?.trim();
  if (!trimmed) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed);
    if (isAllowedDownloadUrl(parsed)) {
      return parsed.toString();
    }
  } catch {
    // fall through to safe default
  }
  logger.warn(
    "Ignoring invalid or untrusted WINDOWS_CLIENT_DOWNLOAD_URL; using default."
  );
  return fallback;
}

export function deriveSha256SumsUrl(downloadUrl: string): string | null {
  try {
    const parsed = new URL(downloadUrl);
    if (
      isAllowedDownloadUrl(parsed) &&
      parsed.pathname.includes("/downloads/")
    ) {
      return `${parsed.origin}${SHA256_SUMS_PATH}`;
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}
