"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AuthenticatedUser } from "@/lib/auth/request-user";
import { deriveSha256SumsUrl } from "@/lib/download-url";
import { getMessages, type Locale } from "@/lib/i18n";
import type { NetBirdErrorReason } from "@/lib/netbird/client";
import type {
  NetBirdApiMode,
  NetBirdAuditEvent,
  NetBirdPeer,
  NetBirdUser,
} from "@/lib/netbird/types";
import {
  DEFAULT_MIN_WINDOWS_CLIENT_VERSION,
  getDeviceVersionStatus,
  isDeviceVersionOutdated,
  isWindowsDevice,
} from "@/lib/netbird/version";
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  AuditIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DeviceIcon,
  DownloadIcon,
  ExternalIcon,
  HistoryIcon,
  LockIcon,
  MenuIcon,
  MoonIcon,
  OverviewIcon,
  RefreshIcon,
  ShieldCheckIcon,
  SunIcon,
  UsersIcon,
} from "./Icons";
import { MangoLogo } from "./MangoLogo";

export interface SerializedSession {
  id: string;
  userId: string;
  userEmail: string;
  deviceId: string;
  deviceName: string;
  vpnIp: string;
  connectedAt: string;
  disconnectedAt: string | null;
  status: "active" | "disconnected" | "expired";
}

export interface PortalClientProps {
  initialLocale: Locale;
  initialTheme?: "dark" | "light";
  apiMode: NetBirdApiMode;
  user: AuthenticatedUser | null;
  users: NetBirdUser[];
  devices: NetBirdPeer[];
  initialSessions: SerializedSession[];
  initialPagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  initialAuditEvents?: NetBirdAuditEvent[];
  initialTab?: ActiveTab;
  minClientVersion?: string;
  netbirdDegraded?: boolean;
  netbirdErrorReason?: NetBirdErrorReason | null;
  authProviderLabel?: string;
  windowsDownloadUrl: string;
  adminDashboardUrl: string;
}

type ActiveTab =
  | "overview"
  | "users"
  | "devices"
  | "sessions"
  | "audit"
  | "setup";

function formatTimestamp(iso: string, locale: Locale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatDuration(
  connectedAt: string,
  disconnectedAt: string | null,
  locale: Locale,
  stillActiveLabel: string
): string {
  if (!disconnectedAt) {
    return stillActiveLabel;
  }
  const start = Date.parse(connectedAt);
  const end = Date.parse(disconnectedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) {
    return "—";
  }
  const totalMinutes = Math.floor((end - start) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (locale === "th") {
    return hours > 0 ? `${hours} ชม. ${minutes} น.` : `${minutes} น.`;
  }
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function shortUserName(email: string): string {
  const idx = email.indexOf("@");
  return idx > 0 ? email.slice(0, idx) : email;
}

function formatVersionTag(version: string): string {
  const cleaned = version.trim().replace(/^v+/i, "");
  return cleaned ? `v${cleaned}` : "";
}

function collectAuditActivities(events: NetBirdAuditEvent[]): string[] {
  const set = new Set<string>();
  for (const ev of events) {
    const key = ev.activity_code.trim() || ev.activity.trim();
    if (key) set.add(key);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

function formatAuditDetails(event: NetBirdAuditEvent): string {
  const parts: string[] = [];
  if (typeof event.meta.name === "string" && event.meta.name.trim()) {
    parts.push(event.meta.name.trim());
  }
  for (const [k, v] of Object.entries(event.meta)) {
    if (k === "name" || v === null || v === undefined || v === "") continue;
    const formatted = typeof v === "object" ? JSON.stringify(v) : String(v);
    parts.push(`${k}: ${formatted}`);
  }
  if (parts.length === 0 && event.target_id) {
    return event.target_id;
  }
  return parts.join(" · ") || "—";
}

export function PortalClient({
  initialLocale,
  initialTheme = "light",
  apiMode,
  user,
  users,
  devices,
  initialSessions,
  initialPagination,
  initialAuditEvents = [],
  initialTab = "overview",
  minClientVersion = DEFAULT_MIN_WINDOWS_CLIENT_VERSION,
  netbirdDegraded = false,
  netbirdErrorReason = null,
  authProviderLabel = "",
  windowsDownloadUrl,
  adminDashboardUrl,
}: PortalClientProps) {
  const router = useRouter();
  const isAdminUser = user?.role === "admin";
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    initialTab === "audit" && !isAdminUser ? "overview" : initialTab
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sessions, setSessions] =
    useState<SerializedSession[]>(initialSessions);
  const [pagination, setPagination] = useState(initialPagination);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [auditEvents, setAuditEvents] = useState<NetBirdAuditEvent[]>(
    isAdminUser ? initialAuditEvents : []
  );
  const [auditActivities, setAuditActivities] = useState<string[]>(() =>
    isAdminUser ? collectAuditActivities(initialAuditEvents) : []
  );
  const [auditSearch, setAuditSearch] = useState<string>("");
  const [auditActivityFilter, setAuditActivityFilter] = useState<string>("");
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [theme, setTheme] = useState<"dark" | "light">(initialTheme);
  const [copiedIp, setCopiedIp] = useState<string | null>(null);
  const [copiedHashCmd, setCopiedHashCmd] = useState(false);
  const [deviceSearch, setDeviceSearch] = useState<string>("");
  const [deviceStatusFilter, setDeviceStatusFilter] = useState<
    "" | "connected" | "offline" | "outdated"
  >("");
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const auditDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionsAbortRef = useRef<AbortController | null>(null);
  const sessionsRequestIdRef = useRef(0);
  const auditAbortRef = useRef<AbortController | null>(null);
  const auditRequestIdRef = useRef(0);

  function showToast(message: string) {
    setToastMessage(message);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2400);
  }

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
      if (auditDebounceRef.current) {
        clearTimeout(auditDebounceRef.current);
      }
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      if (sessionsAbortRef.current) {
        sessionsAbortRef.current.abort();
      }
      if (auditAbortRef.current) {
        auditAbortRef.current.abort();
      }
    };
  }, []);

  const t = getMessages(locale);
  const isAdmin = user?.role === "admin";
  const isUnprovisioned = user?.provisioned === false;
  const trimmedAuthProviderLabel = authProviderLabel.trim();
  const minVersionDisplay = formatVersionTag(minClientVersion) || "v0.35.0";
  const connectedDevices = devices.filter(
    (d) => d.connected && !d.login_expired
  );
  const expiredDevices = devices.filter((d) => d.login_expired);
  const outdatedDevices = devices.filter(
    (d) =>
      isWindowsDevice(d.os) &&
      isDeviceVersionOutdated(d.version, minClientVersion)
  );
  const primaryDevice = connectedDevices[0] ?? null;

  const userEmailById = new Map<string, string>();
  const deviceCountByUserId = new Map<string, number>();
  for (const u of users) {
    userEmailById.set(u.id, u.email);
  }
  for (const d of devices) {
    deviceCountByUserId.set(
      d.user_id,
      (deviceCountByUserId.get(d.user_id) ?? 0) + 1
    );
  }

  async function applyTheme(next: "dark" | "light") {
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      await fetch("/api/companion/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: next }),
      });
    } catch {
      // ignore network error on preference save
    }
  }

  async function handleLocaleChange(nextLocale: Locale) {
    setLocale(nextLocale);
    await fetch("/api/companion/locale", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locale: nextLocale }),
    });
  }

  async function handleMockSwitch(targetUser: string) {
    await fetch("/api/auth/mock-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: targetUser }),
    });
    router.refresh();
  }

  async function handleCopyIp(ip: string) {
    try {
      await navigator.clipboard.writeText(ip);
      setCopiedIp(ip);
      showToast(`${t.summary.copied}: ${ip}`);
      setTimeout(() => {
        setCopiedIp((current) => (current === ip ? null : current));
      }, 1500);
    } catch {
      // clipboard unavailable
    }
  }

  async function loadSessions(
    nextPage: number,
    nextStatus: string,
    nextSearch: string
  ) {
    if (sessionsAbortRef.current) {
      sessionsAbortRef.current.abort();
    }
    const controller = new AbortController();
    sessionsAbortRef.current = controller;
    const requestId = ++sessionsRequestIdRef.current;

    setLoadingSessions(true);
    setSessionsError(null);
    try {
      const qs = new URLSearchParams({
        page: String(nextPage),
        pageSize: String(pagination.pageSize),
      });
      if (nextStatus) {
        qs.set("status", nextStatus);
      }
      if (nextSearch.trim()) {
        qs.set("search", nextSearch.trim());
      }
      const res = await fetch(`/api/companion/sessions?${qs.toString()}`, {
        signal: controller.signal,
      });
      if (requestId !== sessionsRequestIdRef.current) {
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as {
          items: SerializedSession[];
          pagination: typeof pagination;
        };
        setSessions(data.items);
        setPagination(data.pagination);
        setLastUpdatedAt(
          new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-US", {
            hour: "2-digit",
            minute: "2-digit",
          }).format(new Date())
        );
      } else {
        setSessionsError(`${t.sessions.loadError} (HTTP ${res.status})`);
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      if (requestId === sessionsRequestIdRef.current) {
        setSessionsError(t.sessions.loadError);
      }
    } finally {
      if (requestId === sessionsRequestIdRef.current) {
        setLoadingSessions(false);
      }
    }
  }

  function handleStatusFilterChange(nextStatus: string) {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setStatusFilter(nextStatus);
    void loadSessions(1, nextStatus, searchQuery);
  }

  function handleSearchChange(nextSearch: string) {
    const clamped = nextSearch.slice(0, 100);
    setSearchQuery(clamped);
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }
    searchDebounceRef.current = setTimeout(() => {
      searchDebounceRef.current = null;
      void loadSessions(1, statusFilter, clamped);
    }, 250);
  }

  function handleClearFilters() {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setSearchQuery("");
    setStatusFilter("");
    void loadSessions(1, "", "");
  }

  async function loadAuditEvents(nextSearch: string, nextActivity: string) {
    if (!isAdmin) return;
    if (auditAbortRef.current) {
      auditAbortRef.current.abort();
    }
    const controller = new AbortController();
    auditAbortRef.current = controller;
    const requestId = ++auditRequestIdRef.current;

    setLoadingAudit(true);
    setAuditError(null);
    try {
      const qs = new URLSearchParams();
      if (nextSearch.trim()) {
        qs.set("search", nextSearch.trim());
      }
      if (nextActivity) {
        qs.set("activity", nextActivity);
      }
      const query = qs.toString();
      const url = query
        ? `/api/companion/audit-events?${query}`
        : "/api/companion/audit-events";
      const res = await fetch(url, { signal: controller.signal });
      if (requestId !== auditRequestIdRef.current) {
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as {
          items: NetBirdAuditEvent[];
          activities?: string[];
        };
        setAuditEvents(data.items);
        if (Array.isArray(data.activities)) {
          setAuditActivities(data.activities);
        }
        setLastUpdatedAt(
          new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-US", {
            hour: "2-digit",
            minute: "2-digit",
          }).format(new Date())
        );
      } else {
        setAuditError(`${t.audit.loadError} (HTTP ${res.status})`);
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      if (requestId === auditRequestIdRef.current) {
        setAuditError(t.audit.loadError);
      }
    } finally {
      if (requestId === auditRequestIdRef.current) {
        setLoadingAudit(false);
      }
    }
  }

  function handleAuditSearchChange(nextSearch: string) {
    const clamped = nextSearch.slice(0, 100);
    setAuditSearch(clamped);
    if (auditDebounceRef.current) {
      clearTimeout(auditDebounceRef.current);
    }
    auditDebounceRef.current = setTimeout(() => {
      auditDebounceRef.current = null;
      void loadAuditEvents(clamped, auditActivityFilter);
    }, 250);
  }

  function handleAuditActivityChange(nextActivity: string) {
    if (auditDebounceRef.current) {
      clearTimeout(auditDebounceRef.current);
      auditDebounceRef.current = null;
    }
    setAuditActivityFilter(nextActivity);
    void loadAuditEvents(auditSearch, nextActivity);
  }

  function handleClearAuditFilters() {
    if (auditDebounceRef.current) {
      clearTimeout(auditDebounceRef.current);
      auditDebounceRef.current = null;
    }
    setAuditSearch("");
    setAuditActivityFilter("");
    void loadAuditEvents("", "");
  }

  function handleRefresh() {
    router.refresh();
    if (user) {
      void loadSessions(pagination.page, statusFilter, searchQuery);
      if (isAdmin && activeTab === "audit") {
        void loadAuditEvents(auditSearch, auditActivityFilter);
      }
    }
  }

  function handleExportCsv() {
    const qs = new URLSearchParams();
    if (statusFilter) {
      qs.set("status", statusFilter);
    }
    if (searchQuery.trim()) {
      qs.set("search", searchQuery.trim());
    }
    const query = qs.toString();
    const exportUrl = query
      ? `/api/companion/sessions/export?${query}`
      : "/api/companion/sessions/export";
    const link = document.createElement("a");
    link.href = exportUrl;
    link.download = "mango-vpn-sessions.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast(t.sessions.csvExported);
  }

  function selectTab(tab: ActiveTab) {
    if (tab === "audit" && !isAdmin) {
      return;
    }
    setActiveTab(tab);
    setSidebarOpen(false);
    if (tab === "audit" && isAdmin) {
      void loadAuditEvents(auditSearch, auditActivityFilter);
    }
  }

  function renderLocaleAndThemeControls() {
    return (
      <>
        <div
          className="pill-toggle"
          role="group"
          aria-label={t.nav.languageSwitcher}
        >
          <button
            type="button"
            className={`pill-toggle-btn ${locale === "th" ? "active" : ""}`}
            aria-pressed={locale === "th"}
            aria-label="ภาษาไทย"
            onClick={() => void handleLocaleChange("th")}
          >
            TH
          </button>
          <button
            type="button"
            className={`pill-toggle-btn ${locale === "en" ? "active" : ""}`}
            aria-pressed={locale === "en"}
            aria-label="English"
            onClick={() => void handleLocaleChange("en")}
          >
            EN
          </button>
        </div>

        <div className="pill-toggle" role="group" aria-label={t.nav.colorTheme}>
          <button
            type="button"
            className={`pill-toggle-btn ${theme === "light" ? "active" : ""}`}
            aria-pressed={theme === "light"}
            onClick={() => applyTheme("light")}
            aria-label={t.nav.lightMode}
            title={t.nav.lightMode}
          >
            <SunIcon size={14} />
          </button>
          <button
            type="button"
            className={`pill-toggle-btn ${theme === "dark" ? "active" : ""}`}
            aria-pressed={theme === "dark"}
            onClick={() => applyTheme("dark")}
            aria-label={t.nav.darkMode}
            title={t.nav.darkMode}
          >
            <MoonIcon size={14} />
          </button>
        </div>
      </>
    );
  }

  /* -----------------------------------------------------------------------
   * Unauthenticated Split-Screen View (Images 2 & 3 Style + OIDC PKCE)
   * ----------------------------------------------------------------------- */
  if (!user) {
    return (
      <div className="auth-page">
        <header className="auth-header">
          <div className="auth-brand-lockup logo-adapt">
            <MangoLogo height={42} />
            <div className="auth-brand-meta">
              <span className="auth-brand-name">MANGO VPN</span>
              <span className="auth-brand-company">{t.auth.companyName}</span>
            </div>
          </div>
          <div className="auth-controls">{renderLocaleAndThemeControls()}</div>
        </header>

        <main className="auth-body">
          <section className="auth-hero">
            <h1>{t.auth.heroTitle}</h1>
            <p>{t.auth.heroSubtitle}</p>
            <ul className="auth-specs">
              <li>
                <span className="status-dot" aria-hidden="true" style={{ color: "#68bb45" }} />
                <span>{t.auth.specTunnel}</span>
              </li>
              <li>
                <span className="status-dot" aria-hidden="true" style={{ color: "#68bb45" }} />
                <span>{t.auth.specMfa}</span>
              </li>
              <li>
                <span className="status-dot" aria-hidden="true" style={{ color: "#27bfa9" }} />
                <span>{t.auth.specExpiry}</span>
              </li>
              <li>
                <span className="status-dot" aria-hidden="true" style={{ color: "#27bfa9" }} />
                <span>{t.auth.specPolicy}</span>
              </li>
            </ul>
          </section>

          <section className="auth-card">
            <h2>{t.auth.welcomeTitle}</h2>
            <p className="auth-card-desc">{t.auth.welcomeBody}</p>
            {trimmedAuthProviderLabel && (
              <div className="auth-provider-pill">
                <span className="auth-provider-kicker">
                  {t.auth.ssoProviderBadge}:
                </span>{" "}
                <strong>{trimmedAuthProviderLabel}</strong>
              </div>
            )}
            <a
              href="/api/auth/login"
              className="btn btn-primary"
              style={{ width: "100%" }}
            >
              {trimmedAuthProviderLabel
                ? `${t.auth.signInWithProvider} ${trimmedAuthProviderLabel}`
                : t.auth.signInButton}
            </a>
            <p className="auth-it-note">{t.auth.itHelpNote}</p>

            {apiMode === "mock" && (
              <div className="auth-mock-divider">
                <div className="auth-mock-title">{t.auth.mockHint}</div>
                <div className="auth-mock-row">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleMockSwitch("alice@company.local")}
                  >
                    {t.nav.mockUser}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleMockSwitch("admin@company.local")}
                  >
                    {t.nav.mockAdmin}
                  </button>
                </div>
              </div>
            )}
          </section>
        </main>

        <footer className="auth-footer">{t.auth.copyright}</footer>
      </div>
    );
  }

  const currentTabTitle =
    activeTab === "overview"
      ? isAdmin
        ? t.nav.overviewOrg
        : t.nav.overview
      : activeTab === "users"
        ? t.users.title
        : activeTab === "devices"
          ? isAdmin
            ? t.nav.devicesAll
            : t.nav.devices
          : activeTab === "sessions"
            ? isAdmin
              ? t.nav.sessionsAll
              : t.nav.sessions
            : activeTab === "audit" && isAdmin
              ? t.audit.title
              : t.onboarding.title;

  const hashCheckCommand =
    "Get-FileHash .\\mango-vpn-setup.exe -Algorithm SHA256";

  async function handleCopyHashCommand() {
    try {
      await navigator.clipboard.writeText(hashCheckCommand);
      setCopiedHashCmd(true);
      showToast(t.onboarding.hashCommandCopied);
      setTimeout(() => {
        setCopiedHashCmd(false);
      }, 1500);
    } catch {
      // clipboard unavailable
    }
  }

  const normalizedDeviceQuery = deviceSearch.trim().toLowerCase();
  const hasDeviceFilters = Boolean(normalizedDeviceQuery || deviceStatusFilter);
  const filteredDevices = devices.filter((device) => {
    if (deviceStatusFilter === "connected") {
      if (!device.connected || device.login_expired) return false;
    } else if (deviceStatusFilter === "offline") {
      if (device.connected && !device.login_expired) return false;
    } else if (deviceStatusFilter === "outdated") {
      const outdated =
        isWindowsDevice(device.os) &&
        isDeviceVersionOutdated(device.version, minClientVersion);
      if (!outdated) return false;
    }

    if (!normalizedDeviceQuery) return true;
    const ownerEmail = userEmailById.get(device.user_id) ?? "";
    return (
      device.name.toLowerCase().includes(normalizedDeviceQuery) ||
      device.ip.toLowerCase().includes(normalizedDeviceQuery) ||
      device.os.toLowerCase().includes(normalizedDeviceQuery) ||
      device.version.toLowerCase().includes(normalizedDeviceQuery) ||
      ownerEmail.toLowerCase().includes(normalizedDeviceQuery)
    );
  });

  function renderDevicesTable(
    rows: NetBirdPeer[],
    options?: { isFiltered?: boolean }
  ) {
    if (rows.length === 0) {
      return (
        <div className="empty-state">
          <span>
            {options?.isFiltered ? t.devices.emptyFiltered : t.devices.empty}
          </span>
          {options?.isFiltered ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setDeviceSearch("");
                setDeviceStatusFilter("");
              }}
            >
              {t.devices.clearFilters}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-teal btn-sm"
              onClick={() => selectTab("setup")}
            >
              <span>{t.devices.setupCta}</span>
              <ArrowRightIcon size={14} />
            </button>
          )}
        </div>
      );
    }
    return (
      <div className="table-wrap">
        <table className="data-table">
          <caption className="sr-only">{t.devices.title}</caption>
          <thead>
            <tr>
              <th scope="col">{t.devices.columnDevice}</th>
              <th scope="col">{t.devices.columnVpnIp}</th>
              <th scope="col">{t.devices.columnStatus}</th>
              <th scope="col">{t.devices.columnLastSeen}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((device) => {
              const pillClass = device.login_expired
                ? "pill-warning"
                : device.connected
                  ? "pill-connected"
                  : "pill-disconnected";
              const statusLabel = device.login_expired
                ? t.devices.statusExpired
                : device.connected
                  ? t.devices.statusConnected
                  : t.devices.statusDisconnected;
              const isCopied = copiedIp === device.ip;
              const isWindows = isWindowsDevice(device.os);
              const versionStatus = isWindows
                ? getDeviceVersionStatus(device.version, minClientVersion)
                : "unknown";
              const isOutdated = versionStatus === "outdated";

              return (
                <tr key={device.id}>
                  <td>
                    <div className="device-name-cell">
                      <strong>{device.name}</strong>
                      <div className="device-version-row">
                        <span className="device-meta">
                          {device.os}
                          {formatVersionTag(device.version)
                            ? ` · ${formatVersionTag(device.version)}`
                            : ""}
                          {isAdmin && userEmailById.get(device.user_id)
                            ? ` · ${userEmailById.get(device.user_id)}`
                            : ""}
                        </span>
                        {versionStatus === "outdated" && (
                          <span className="version-badge version-badge-outdated">
                            {t.posture.badgeOutdated} ({minVersionDisplay}+)
                          </span>
                        )}
                        {versionStatus === "compliant" && (
                          <span className="version-badge version-badge-ok">
                            {t.posture.badgeCompliant}
                          </span>
                        )}
                        {isOutdated && (
                          <a
                            href={windowsDownloadUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-link"
                          >
                            {t.posture.upgradeCta}
                          </a>
                        )}
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="ip-copy-wrap">
                      <code className="mono-code tabular">{device.ip}</code>
                      <button
                        type="button"
                        className={`copy-btn ${isCopied ? "copied" : ""}`}
                        onClick={() => void handleCopyIp(device.ip)}
                        aria-label={`${t.summary.copyIp} ${device.ip}`}
                        title={isCopied ? t.summary.copied : t.summary.copyIp}
                      >
                        {isCopied ? <CheckIcon /> : <CopyIcon />}
                      </button>
                    </span>
                  </td>
                  <td>
                    <span className={`status-pill ${pillClass}`}>
                      <span className="status-dot" aria-hidden="true" />
                      {statusLabel}
                    </span>
                  </td>
                  <td className="tabular">
                    {formatTimestamp(device.last_seen, locale)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  function renderSessionsTable(
    rows: SerializedSession[],
    showPagination: boolean
  ) {
    const hasActiveFilters = Boolean(searchQuery.trim() || statusFilter);
    if (rows.length === 0) {
      return (
        <div className="empty-state">
          <span>{t.sessions.empty}</span>
          {showPagination && hasActiveFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleClearFilters}
            >
              {t.sessions.clearFilters}
            </button>
          )}
        </div>
      );
    }
    return (
      <>
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">{t.sessions.title}</caption>
            <thead>
              <tr>
                {isAdmin && <th scope="col">{t.sessions.columnUser}</th>}
                <th scope="col">{t.sessions.columnDevice}</th>
                <th scope="col">{t.sessions.columnVpnIp}</th>
                <th scope="col">{t.sessions.columnConnectedAt}</th>
                <th scope="col">{t.sessions.columnDuration}</th>
                <th scope="col">{t.sessions.columnStatus}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((session) => {
                const pillClass =
                  session.status === "active"
                    ? "pill-connected"
                    : session.status === "expired"
                      ? "pill-warning"
                      : "pill-disconnected";
                const label =
                  session.status === "active"
                    ? t.sessions.statusActive
                    : session.status === "expired"
                      ? t.sessions.statusExpired
                      : t.sessions.statusDisconnected;

                return (
                  <tr key={session.id}>
                    {isAdmin && <td>{session.userEmail}</td>}
                    <td>
                      <strong>{session.deviceName}</strong>
                    </td>
                    <td>
                      <span className="ip-copy-wrap">
                        <code className="mono-code tabular">
                          {session.vpnIp}
                        </code>
                        <button
                          type="button"
                          className={`copy-btn ${copiedIp === session.vpnIp ? "copied" : ""}`}
                          onClick={() => void handleCopyIp(session.vpnIp)}
                          aria-label={`${t.summary.copyIp} ${session.vpnIp}`}
                          title={
                            copiedIp === session.vpnIp
                              ? t.summary.copied
                              : t.summary.copyIp
                          }
                        >
                          {copiedIp === session.vpnIp ? (
                            <CheckIcon />
                          ) : (
                            <CopyIcon />
                          )}
                        </button>
                      </span>
                    </td>
                    <td className="tabular">
                      {formatTimestamp(session.connectedAt, locale)}
                    </td>
                    <td className="tabular">
                      {formatDuration(
                        session.connectedAt,
                        session.disconnectedAt,
                        locale,
                        t.sessions.stillActive
                      )}
                    </td>
                    <td>
                      <span className={`status-pill ${pillClass}`}>
                        <span className="status-dot" aria-hidden="true" />
                        {label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {showPagination && (
          <div className="pagination-bar tabular">
            <span>
              {t.sessions.pageOf} {pagination.page} / {pagination.totalPages} (
              {pagination.total})
            </span>
            <div className="pagination-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loadingSessions || pagination.page <= 1}
                onClick={() =>
                  void loadSessions(
                    pagination.page - 1,
                    statusFilter,
                    searchQuery
                  )
                }
              >
                {t.sessions.prevPage}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={
                  loadingSessions || pagination.page >= pagination.totalPages
                }
                onClick={() =>
                  void loadSessions(
                    pagination.page + 1,
                    statusFilter,
                    searchQuery
                  )
                }
              >
                {t.sessions.nextPage}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  /* -----------------------------------------------------------------------
   * Authenticated Floating Forest-Emerald Sidebar Console (Image 1 Style)
   * ----------------------------------------------------------------------- */
  return (
    <div className={`forest-wrapper ${isAdmin ? "role-admin" : ""}`}>
      <a href="#main-content" className="skip-link">
        {t.nav.skipToContent}
      </a>

      <div
        className={`sidebar-backdrop ${sidebarOpen ? "open" : ""}`}
        onClick={() => setSidebarOpen(false)}
      />

      <div className="forest-grid">
        <aside className={`floating-sidebar ${sidebarOpen ? "open" : ""}`}>
          <div className="sidebar-top">
            <div className="sidebar-top-row">
              <div className="sidebar-brand-lockup logo-adapt">
                <MangoLogo height={54} />
                <span className="vpn-tag">VPN</span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-icon mobile-only"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close navigation"
              >
                <CloseIcon />
              </button>
            </div>
            <span
              className="role-badge-pill"
              role="status"
              aria-label={`${t.users.columnRole}: ${isAdmin ? t.nav.roleAdmin : t.nav.roleUser}`}
            >
              {isAdmin ? t.nav.roleAdmin : t.nav.roleUser}
            </span>
          </div>

          <nav
            className="sidebar-nav"
            aria-label="Companion Portal navigation"
          >
            <button
              type="button"
              className={`nav-item ${activeTab === "overview" ? "active" : ""}`}
              aria-current={activeTab === "overview" ? "page" : undefined}
              onClick={() => selectTab("overview")}
            >
              <span className="nav-item-left">
                <OverviewIcon />
                <span>{isAdmin ? t.nav.overviewOrg : t.nav.overview}</span>
              </span>
            </button>

            {isAdmin && (
              <button
                type="button"
                className={`nav-item ${activeTab === "users" ? "active" : ""}`}
                aria-current={activeTab === "users" ? "page" : undefined}
                onClick={() => selectTab("users")}
              >
                <span className="nav-item-left">
                  <UsersIcon />
                  <span>{t.nav.users}</span>
                </span>
                <span className="nav-count tabular">{users.length}</span>
              </button>
            )}

            <button
              type="button"
              className={`nav-item ${activeTab === "devices" ? "active" : ""}`}
              aria-current={activeTab === "devices" ? "page" : undefined}
              onClick={() => selectTab("devices")}
            >
              <span className="nav-item-left">
                <DeviceIcon />
                <span>{isAdmin ? t.nav.devicesAll : t.nav.devices}</span>
              </span>
              <span className="nav-count tabular">{devices.length}</span>
            </button>

            <button
              type="button"
              className={`nav-item ${activeTab === "sessions" ? "active" : ""}`}
              aria-current={activeTab === "sessions" ? "page" : undefined}
              onClick={() => selectTab("sessions")}
            >
              <span className="nav-item-left">
                <HistoryIcon />
                <span>{isAdmin ? t.nav.sessionsAll : t.nav.sessions}</span>
              </span>
              <span className="nav-count tabular">{pagination.total}</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                className={`nav-item ${activeTab === "audit" ? "active" : ""}`}
                aria-current={activeTab === "audit" ? "page" : undefined}
                onClick={() => selectTab("audit")}
              >
                <span className="nav-item-left">
                  <AuditIcon />
                  <span>{t.nav.auditEvents}</span>
                </span>
                <span className="nav-count tabular">{auditEvents.length}</span>
              </button>
            )}

            <button
              type="button"
              className={`nav-item ${activeTab === "setup" ? "active" : ""}`}
              aria-current={activeTab === "setup" ? "page" : undefined}
              onClick={() => selectTab("setup")}
            >
              <span className="nav-item-left">
                <DownloadIcon />
                <span>{t.nav.setup}</span>
              </span>
            </button>

            {isAdmin && (
              <a
                href={adminDashboardUrl}
                target="_blank"
                rel="noreferrer"
                className="nav-item"
              >
                <span className="nav-item-left">
                  <ExternalIcon size={16} />
                  <span>{t.nav.adminDashboard}</span>
                </span>
              </a>
            )}
          </nav>

          <div className="sidebar-bottom">
            <div className="sidebar-user-email" title={user.email}>
              {user.email}
            </div>
            <a href="/api/auth/logout" className="sidebar-logout-link">
              {t.nav.switchOrLogout}
            </a>
          </div>
        </aside>

        <main id="main-content" className="main-stack">
          <header className="floating-header">
            <div className="header-left">
              <button
                type="button"
                className="btn btn-secondary btn-icon mobile-only"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open navigation"
                aria-expanded={sidebarOpen}
              >
                <MenuIcon />
              </button>
              <h1 className="header-title">{currentTabTitle}</h1>
            </div>

            <div className="header-right">
              <span
                className={`status-pill ${netbirdDegraded ? "pill-warning" : "pill-connected"}`}
                role="status"
                aria-live="polite"
              >
                <span className="status-dot" aria-hidden="true" />
                {netbirdDegraded ? t.degraded.badge : t.nav.portalOnline}
              </span>
              {apiMode === "mock" && (
                <select
                  aria-label="Switch mock user"
                  className="mock-select"
                  value={user.email}
                  onChange={(e) => void handleMockSwitch(e.target.value)}
                >
                  <option value="alice@company.local">{t.nav.mockUser}</option>
                  <option value="admin@company.local">{t.nav.mockAdmin}</option>
                  <option value="anonymous">{t.nav.mockSignedOut}</option>
                </select>
              )}
              {renderLocaleAndThemeControls()}
              {lastUpdatedAt && (
                <span className="updated-meta tabular">
                  {t.nav.lastUpdated} {lastUpdatedAt}
                </span>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                onClick={handleRefresh}
                disabled={loadingSessions}
                aria-label={t.nav.refresh}
                title={t.nav.refresh}
              >
                <span className={loadingSessions ? "spin" : undefined}>
                  <RefreshIcon />
                </span>
              </button>
            </div>
          </header>

          <div className="console-content">
          {netbirdDegraded && (
            <section
              className="degraded-banner"
              role="status"
              aria-live="polite"
              aria-label={t.degraded.bannerTitle}
            >
              <div className="posture-banner-copy">
                <div className="banner-title-row">
                  <span className="status-pill pill-warning">
                    <span className="status-dot" aria-hidden="true" />
                    {t.degraded.badge}
                  </span>
                  <span className="posture-banner-title">
                    {t.degraded.bannerTitle}
                  </span>
                </div>
                <p className="posture-banner-body">{t.degraded.bannerBody}</p>
                <p className="posture-banner-meta">
                  {netbirdErrorReason === "auth"
                    ? t.degraded.adminHintAuth
                    : netbirdErrorReason === "not_found"
                      ? t.degraded.adminHintNotFound
                      : netbirdErrorReason === "config"
                        ? t.degraded.adminHintConfig
                        : t.degraded.adminHintUnavailable}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleRefresh}
              >
                <RefreshIcon size={14} />
                <span>{t.degraded.retryCta}</span>
              </button>
            </section>
          )}

          {isUnprovisioned && (
            <section
              className="info-banner"
              role="status"
              aria-label={t.unprovisioned.bannerTitle}
            >
              <div className="posture-banner-copy">
                <div className="banner-title-row">
                  <span className="status-pill pill-teal">
                    {t.unprovisioned.badge}
                  </span>
                  <span className="info-banner-title">
                    {t.unprovisioned.bannerTitle}
                  </span>
                </div>
                <p className="posture-banner-body">
                  {t.unprovisioned.bannerBody}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-teal btn-sm"
                onClick={() => selectTab("setup")}
              >
                <DownloadIcon size={14} />
                <span>{t.unprovisioned.setupCta}</span>
              </button>
            </section>
          )}

          {expiredDevices.length > 0 && (
            <section
              className="reauth-banner"
              role="alert"
              aria-label={t.reauth.bannerTitle}
            >
              <div className="posture-banner-copy">
                <div className="banner-title-row">
                  <span className="status-pill pill-warning">
                    <span className="status-dot" aria-hidden="true" />
                    {t.reauth.badge}
                  </span>
                  <span className="posture-banner-title">
                    {t.reauth.bannerTitle}
                  </span>
                </div>
                <p className="posture-banner-body">{t.reauth.bannerBody}</p>
                <div className="posture-banner-meta">
                  <span>
                    {t.reauth.affectedLabel}:{" "}
                    <strong>
                      {expiredDevices.map((d) => d.name).join(", ")}
                    </strong>
                  </span>
                </div>
                <ol className="reauth-steps">
                  <li>{t.reauth.step1}</li>
                  <li>{t.reauth.step2}</li>
                  <li>{t.reauth.step3}</li>
                </ol>
              </div>
            </section>
          )}

          {outdatedDevices.length > 0 && (
            <section
              className="posture-banner"
              role="status"
              aria-live="polite"
              aria-label={t.posture.bannerTitle}
            >
              <div className="posture-banner-copy">
                <div className="posture-banner-title">
                  {t.posture.bannerTitle}
                </div>
                <p className="posture-banner-body">{t.posture.bannerBody}</p>
                <div className="posture-banner-meta">
                  <span>
                    {t.posture.minVersionLabel}:{" "}
                    <code className="mono-code">{minVersionDisplay}</code>
                  </span>
                  <span>
                    · {t.posture.affectedDevicesLabel}:{" "}
                    {outdatedDevices
                      .map((d) => `${d.name} (${formatVersionTag(d.version)})`)
                      .join(", ")}
                  </span>
                </div>
              </div>
              <a
                href={windowsDownloadUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-primary btn-sm"
              >
                <DownloadIcon size={14} />
                <span>{t.posture.upgradeCta}</span>
              </a>
            </section>
          )}

          {activeTab === "overview" && (
            <>
              <section
                className={`hero-protection-card ${connectedDevices.length > 0 ? "hero-protected" : "hero-idle"}`}
                aria-label="VPN protection status"
              >
                <div className="hero-protection-left">
                  <div className="hero-shield-badge" aria-hidden="true">
                    <ShieldCheckIcon size={24} />
                  </div>
                  <div className="hero-protection-copy">
                    <h2 className="hero-protection-title">
                      {connectedDevices.length > 0
                        ? t.summary.heroProtectedTitle
                        : t.summary.heroUnprotectedTitle}
                    </h2>
                    <p className="hero-protection-sub">
                      {devices.length > 0
                        ? `${connectedDevices.length} ${t.summary.heroConnectedOf} ${devices.length} ${t.summary.heroConnectedThrough}`
                        : t.summary.heroNoDevicesBody}
                    </p>
                    <div className="hero-pills">
                      <span className="hero-pill">
                        <LockIcon size={12} />
                        <span>{t.summary.heroPillWireGuard}</span>
                      </span>
                      <span className="hero-pill">
                        <CheckIcon size={12} />
                        <span>{t.summary.heroPillMfa}</span>
                      </span>
                      <span className="hero-pill">
                        <HistoryIcon size={12} />
                        <span>{t.summary.heroPillTtl}</span>
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-hero-white"
                  onClick={() => selectTab("devices")}
                >
                  <ArrowRightIcon size={15} />
                  <span>{t.summary.heroManageCta}</span>
                </button>
              </section>

              <section className="metrics-grid" aria-label="Summary metrics">
                <div className="metric-card">
                  <span className="metric-label metric-label-icon">
                    <DeviceIcon size={14} />
                    <span>
                      {isAdmin ? t.nav.devicesAll : t.nav.devices}
                    </span>
                  </span>
                  <span className="metric-value tabular">{devices.length}</span>
                  <span className="metric-sub">
                    {connectedDevices.length} {t.summary.connectedCountLabel} ·{" "}
                    {Math.max(0, devices.length - connectedDevices.length)}{" "}
                    {t.summary.offlineCountLabel}
                  </span>
                </div>

                <div className="metric-card">
                  <span className="metric-label metric-label-icon">
                    <HistoryIcon size={14} />
                    <span>{t.summary.recentSessions}</span>
                  </span>
                  <span className="metric-value tabular">
                    {pagination.total}
                  </span>
                  <span className="metric-sub">
                    {isAdmin
                      ? `${t.summary.usersLabel}: ${users.length}`
                      : primaryDevice
                        ? `${t.devices.columnVpnIp}: ${primaryDevice.ip}`
                        : t.summary.activeSessionsSub}
                  </span>
                </div>

                <div className="metric-card">
                  <span className="metric-label metric-label-icon">
                    <AlertTriangleIcon size={14} />
                    <span>{t.summary.postureWarningsLabel}</span>
                  </span>
                  <span
                    className={`metric-value tabular ${outdatedDevices.length > 0 ? "metric-value-warn" : ""}`}
                  >
                    {outdatedDevices.length}
                  </span>
                  <span className="metric-sub">
                    {outdatedDevices.length > 0
                      ? t.summary.postureOutdatedSub
                      : t.summary.postureCompliantSub}
                  </span>
                </div>

                <div className="metric-card">
                  <span className="metric-label metric-label-icon">
                    <AuditIcon size={14} />
                    <span>
                      {expiredDevices.length > 0
                        ? t.summary.actionRequired
                        : t.summary.accessScopeLabel}
                    </span>
                  </span>
                  <span
                    className={`metric-value tabular ${expiredDevices.length > 0 ? "metric-value-warn" : ""}`}
                  >
                    {expiredDevices.length > 0
                      ? expiredDevices.length
                      : isAdmin
                        ? t.summary.accessScopeAdmin
                        : t.summary.accessScopeUser}
                  </span>
                  <span className="metric-sub">
                    {expiredDevices.length > 0
                      ? t.summary.actionBadge
                      : isAdmin
                        ? t.summary.accessScopeAdminSub
                        : t.summary.accessScopeUserSub}
                  </span>
                </div>
              </section>

              <section className="overview-split-grid">
                <div className="glass-panel">
                  <div className="panel-head">
                    <div>
                      <h2 className="panel-title">
                        {isAdmin ? t.nav.devicesAll : t.nav.devices}
                      </h2>
                      <p className="panel-sub">{t.devices.subtitle}</p>
                    </div>
                    <span className="status-pill pill-teal">
                      <span className="status-dot" aria-hidden="true" />
                      {t.summary.staticVpnIpsBadge}
                    </span>
                  </div>
                  <div className="compact-list">
                    {devices.length === 0 ? (
                      <div className="empty-state">{t.devices.empty}</div>
                    ) : (
                      devices.slice(0, 5).map((dev) => {
                        const outdated =
                          isWindowsDevice(dev.os) &&
                          isDeviceVersionOutdated(
                            dev.version,
                            minClientVersion
                          );
                        const pillClass = dev.login_expired
                          ? "pill-warning"
                          : outdated
                            ? "pill-warning"
                            : dev.connected
                              ? "pill-connected"
                              : "pill-disconnected";
                        const pillLabel = dev.login_expired
                          ? t.summary.actionBadge
                          : outdated
                            ? t.posture.badgeOutdated
                            : dev.connected
                              ? t.devices.statusConnected
                              : t.devices.statusDisconnected;
                        return (
                          <div className="device-overview-row" key={dev.id}>
                            <div className="device-overview-left">
                              <span
                                className="device-icon-box"
                                aria-hidden="true"
                              >
                                <DeviceIcon size={16} />
                              </span>
                              <div className="stack-row-info">
                                <span className="stack-row-title">
                                  {dev.name}
                                </span>
                                <span className="stack-row-sub">
                                  {dev.os || "Windows"} · Client{" "}
                                  {formatVersionTag(dev.version)}
                                </span>
                              </div>
                            </div>
                            <div className="device-overview-right">
                              <span className="mono-code device-overview-ip">
                                {dev.ip}
                              </span>
                              <button
                                type="button"
                                className="copy-btn"
                                title={t.summary.copyIp}
                                aria-label={`${t.summary.copyIp} ${dev.ip}`}
                                onClick={() => void handleCopyIp(dev.ip)}
                              >
                                {copiedIp === dev.ip ? (
                                  <CheckIcon size={13} />
                                ) : (
                                  <CopyIcon size={13} />
                                )}
                              </button>
                              <span className={`status-pill ${pillClass}`}>
                                <span
                                  className="status-dot"
                                  aria-hidden="true"
                                />
                                {pillLabel}
                              </span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <div className="glass-panel">
                  <div className="panel-head">
                    <div>
                      <h2 className="panel-title">
                        {t.summary.recentSessionsTitle}
                      </h2>
                      <p className="panel-sub">
                        {t.summary.recentSessionsSubtitle}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => selectTab("sessions")}
                    >
                      {t.summary.viewAll}
                    </button>
                  </div>
                  <div className="compact-list">
                    {sessions.length === 0 ? (
                      <div className="empty-state">{t.sessions.empty}</div>
                    ) : (
                      sessions.slice(0, 5).map((s) => {
                        const pillClass =
                          s.status === "active"
                            ? "pill-connected"
                            : s.status === "expired"
                              ? "pill-warning"
                              : "pill-disconnected";
                        const label =
                          s.status === "active"
                            ? t.sessions.statusActive
                            : s.status === "expired"
                              ? t.sessions.statusExpired
                              : t.sessions.statusDisconnected;
                        return (
                          <div className="stack-row" key={s.id}>
                            <div className="stack-row-info">
                              <span className="stack-row-title">
                                {s.deviceName}
                              </span>
                              <span className="stack-row-sub">
                                {shortUserName(s.userEmail)} ·{" "}
                                {formatDuration(
                                  s.connectedAt,
                                  s.disconnectedAt,
                                  locale,
                                  t.sessions.stillActive
                                )}
                              </span>
                            </div>
                            <span className={`status-pill ${pillClass}`}>
                              <span className="status-dot" aria-hidden="true" />
                              {label}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </section>

              {isAdmin ? (
                <section className="admin-callout">
                  <div className="admin-callout-copy">
                    <div className="admin-callout-title">
                      {t.nav.adminHintTitle}
                    </div>
                    <div className="admin-callout-text">{t.nav.adminHint}</div>
                  </div>
                  <a
                    href={adminDashboardUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-teal"
                  >
                    <span>{t.nav.adminDashboard}</span>
                    <ExternalIcon size={14} />
                  </a>
                </section>
              ) : (
                <section className="admin-callout">
                  <div className="admin-callout-copy">
                    <div className="admin-callout-title">
                      {t.onboarding.title}
                    </div>
                    <div className="admin-callout-text">
                      {t.onboarding.subtitle}
                    </div>
                  </div>
                  <a
                    href={windowsDownloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-teal"
                  >
                    <DownloadIcon size={15} />
                    <span>{t.onboarding.downloadButton}</span>
                  </a>
                </section>
              )}
            </>
          )}

          {activeTab === "users" && isAdmin && (
            <section className="glass-panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">{t.users.title}</h2>
                  <p className="panel-sub">{t.users.subtitle}</p>
                </div>
              </div>
              {users.length === 0 ? (
                <div className="empty-state">{t.users.empty}</div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">{t.users.title}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t.users.columnName}</th>
                        <th scope="col">{t.users.columnEmail}</th>
                        <th scope="col">{t.users.columnRole}</th>
                        <th scope="col">{t.users.columnDevices}</th>
                        <th scope="col">{t.users.columnStatus}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => (
                        <tr key={u.id}>
                          <td>
                            <strong>{u.name || shortUserName(u.email)}</strong>
                          </td>
                          <td>{u.email}</td>
                          <td>
                            <span className="mono-code">{u.role}</span>
                          </td>
                          <td className="tabular">
                            {deviceCountByUserId.get(u.id) ?? 0}
                          </td>
                          <td>
                            <span
                              className={`status-pill ${u.is_blocked ? "pill-disconnected" : "pill-connected"}`}
                            >
                              <span className="status-dot" aria-hidden="true" />
                              {u.is_blocked
                                ? t.users.statusBlocked
                                : t.users.statusActive}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {activeTab === "devices" && (
            <section className="glass-panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">{t.devices.title}</h2>
                  <p className="panel-sub">{t.devices.subtitle}</p>
                </div>

                <div className="sessions-toolbar">
                  <input
                    type="search"
                    aria-label={t.devices.searchPlaceholder}
                    className="search-input"
                    placeholder={t.devices.searchPlaceholder}
                    maxLength={100}
                    value={deviceSearch}
                    onChange={(e) =>
                      setDeviceSearch(e.target.value.slice(0, 100))
                    }
                  />
                  <div
                    className="segmented-filter"
                    role="group"
                    aria-label={t.devices.filterStatusLabel}
                  >
                    {(
                      [
                        ["", t.devices.filterAll],
                        ["connected", t.devices.filterConnected],
                        ["offline", t.devices.filterOffline],
                        ["outdated", t.devices.filterOutdated],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val || "all"}
                        type="button"
                        className={`seg-btn ${deviceStatusFilter === val ? "active" : ""}`}
                        aria-pressed={deviceStatusFilter === val}
                        onClick={() => setDeviceStatusFilter(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {hasDeviceFilters && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setDeviceSearch("");
                        setDeviceStatusFilter("");
                      }}
                    >
                      {t.devices.clearFilters}
                    </button>
                  )}
                </div>
              </div>
              {renderDevicesTable(filteredDevices, {
                isFiltered: hasDeviceFilters,
              })}
            </section>
          )}

          {activeTab === "sessions" && (
            <section className="glass-panel" aria-busy={loadingSessions}>
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">{t.sessions.title}</h2>
                  <p className="panel-sub">
                    {isAdmin
                      ? t.sessions.subtitleAdmin
                      : t.sessions.subtitleUser}
                  </p>
                </div>

                <div className="sessions-toolbar">
                  <input
                    type="search"
                    aria-label={t.sessions.searchPlaceholder}
                    className="search-input"
                    placeholder={t.sessions.searchPlaceholder}
                    maxLength={100}
                    value={searchQuery}
                    onChange={(e) => handleSearchChange(e.target.value)}
                  />
                  <div
                    className="segmented-filter"
                    role="group"
                    aria-label={t.sessions.filterStatusLabel}
                  >
                    {(
                      [
                        ["", t.sessions.filterAll],
                        ["active", t.sessions.filterActive],
                        ["disconnected", t.sessions.filterDisconnected],
                        ["expired", t.sessions.filterExpired],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val || "all"}
                        type="button"
                        className={`seg-btn ${statusFilter === val ? "active" : ""}`}
                        aria-pressed={statusFilter === val}
                        onClick={() => handleStatusFilterChange(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {(searchQuery.trim() || statusFilter) && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleClearFilters}
                    >
                      {t.sessions.clearFilters}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={sessions.length === 0}
                    onClick={handleExportCsv}
                  >
                    {t.sessions.exportCsv}
                  </button>
                </div>
              </div>

              {sessionsError && (
                <div role="alert" className="error-banner">
                  <span>{sessionsError}</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      void loadSessions(
                        pagination.page,
                        statusFilter,
                        searchQuery
                      )
                    }
                  >
                    {t.sessions.retry}
                  </button>
                </div>
              )}

              {renderSessionsTable(sessions, true)}
            </section>
          )}

          {activeTab === "audit" && isAdmin && (
            <section className="glass-panel" aria-busy={loadingAudit}>
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">{t.audit.title}</h2>
                  <p className="panel-sub">{t.audit.subtitle}</p>
                </div>

                <div className="sessions-toolbar">
                  <input
                    type="search"
                    aria-label={t.audit.searchPlaceholder}
                    className="search-input"
                    placeholder={t.audit.searchPlaceholder}
                    maxLength={100}
                    value={auditSearch}
                    onChange={(e) => handleAuditSearchChange(e.target.value)}
                  />
                  <select
                    aria-label={t.audit.filterAllActivities}
                    className="mock-select"
                    value={auditActivityFilter}
                    onChange={(e) => handleAuditActivityChange(e.target.value)}
                  >
                    <option value="">{t.audit.filterAllActivities}</option>
                    {auditActivities.map((act) => (
                      <option key={act} value={act}>
                        {act}
                      </option>
                    ))}
                  </select>
                  {(auditSearch.trim() || auditActivityFilter) && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleClearAuditFilters}
                    >
                      {t.audit.clearFilters}
                    </button>
                  )}
                </div>
              </div>

              {auditError && (
                <div role="alert" className="error-banner">
                  <span>{auditError}</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      void loadAuditEvents(auditSearch, auditActivityFilter)
                    }
                  >
                    {t.audit.retry}
                  </button>
                </div>
              )}

              {loadingAudit && auditEvents.length === 0 ? (
                <div className="empty-state">{t.audit.loading}</div>
              ) : auditEvents.length === 0 ? (
                <div className="empty-state">
                  <span>{t.audit.empty}</span>
                  {(auditSearch.trim() || auditActivityFilter) && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleClearAuditFilters}
                    >
                      {t.audit.clearFilters}
                    </button>
                  )}
                </div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">{t.audit.title}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t.audit.columnTimestamp}</th>
                        <th scope="col">{t.audit.columnActor}</th>
                        <th scope="col">{t.audit.columnActivity}</th>
                        <th scope="col">{t.audit.columnTarget}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {auditEvents.map((ev) => (
                        <tr key={ev.id}>
                          <td className="tabular">
                            {formatTimestamp(ev.timestamp, locale)}
                          </td>
                          <td>
                            <div className="device-name-cell">
                              <strong>
                                {ev.initiator_name ||
                                  ev.initiator_email ||
                                  t.audit.systemActor}
                              </strong>
                              {ev.initiator_email && (
                                <span className="device-meta">
                                  {ev.initiator_email}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <div className="device-name-cell">
                              <strong>{ev.activity}</strong>
                              {ev.activity_code && (
                                <code className="mono-code">
                                  {ev.activity_code}
                                </code>
                              )}
                            </div>
                          </td>
                          <td>
                            <span className="device-meta">
                              {formatAuditDetails(ev)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {activeTab === "setup" && (
            <section className="setup-grid">
              <div className="glass-panel">
                <div className="panel-head">
                  <div>
                    <h2 className="panel-title">{t.onboarding.title}</h2>
                    <p className="panel-sub">{t.onboarding.subtitle}</p>
                  </div>
                </div>
                <ol className="setup-steps">
                  <li className="setup-step">
                    <span className="step-num">1</span>
                    <div>
                      <div className="step-title">
                        {t.onboarding.step1Title}
                      </div>
                      <div className="step-body">{t.onboarding.step1}</div>
                    </div>
                  </li>
                  <li className="setup-step">
                    <span className="step-num">2</span>
                    <div>
                      <div className="step-title">
                        {t.onboarding.step2Title}
                      </div>
                      <div className="step-body">{t.onboarding.step2}</div>
                    </div>
                  </li>
                  <li className="setup-step">
                    <span className="step-num">3</span>
                    <div>
                      <div className="step-title">
                        {t.onboarding.step3Title}
                      </div>
                      <div className="step-body">{t.onboarding.step3}</div>
                    </div>
                  </li>
                </ol>
                <div className="setup-callout">
                  <div className="setup-callout-head">
                    <ShieldCheckIcon size={16} />
                    <div className="step-title">
                      {t.onboarding.connectHintTitle}
                    </div>
                  </div>
                  <div className="step-body">
                    {t.onboarding.connectHintBody}
                  </div>
                </div>
                <div
                  data-testid="smartscreen-hint"
                  className="setup-callout setup-callout-warning"
                >
                  <div className="setup-callout-head">
                    <AlertTriangleIcon size={16} />
                    <div className="step-title">
                      {t.onboarding.smartScreenTitle}
                    </div>
                  </div>
                  <div className="step-body">
                    {t.onboarding.smartScreenBody}
                  </div>
                </div>
              </div>

              <aside className="glass-panel">
                <div className="panel-head">
                  <h2 className="panel-title">
                    {t.onboarding.requirementsTitle}
                  </h2>
                </div>
                <div className="req-body">
                  <ul className="req-list">
                    <li>{t.onboarding.reqOs}</li>
                    <li>{t.onboarding.reqVersion}</li>
                    <li>{t.onboarding.reqTtl}</li>
                  </ul>
                  <a
                    href={windowsDownloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-teal"
                    style={{
                      width: "100%",
                      whiteSpace: "normal",
                      textAlign: "center",
                      lineHeight: 1.35,
                    }}
                  >
                    <DownloadIcon size={15} />
                    <span>{t.onboarding.downloadButton}</span>
                  </a>
                  <p
                    className="mono-code"
                    style={{
                      fontSize: "0.75rem",
                      opacity: 0.72,
                      textAlign: "center",
                      margin: "0.45rem 0 0",
                    }}
                  >
                    mango-vpn-setup.exe
                  </p>
                  {(() => {
                    const sha256Url = deriveSha256SumsUrl(windowsDownloadUrl);
                    if (!sha256Url) return null;
                    return (
                      <a
                        href={sha256Url}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-ghost"
                        style={{ width: "100%", marginTop: "0.5rem" }}
                      >
                        <ExternalIcon size={14} />
                        <span>{t.onboarding.sha256LinkLabel}</span>
                      </a>
                    );
                  })()}
                  <div
                    className="setup-hash-box"
                    data-testid="powershell-hash-box"
                  >
                    <div className="setup-hash-header">
                      <span>{t.onboarding.hashCommandTitle}</span>
                      <button
                        type="button"
                        className={`copy-btn ${copiedHashCmd ? "copied" : ""}`}
                        onClick={() => void handleCopyHashCommand()}
                        aria-label={t.onboarding.copyHashCommand}
                        title={
                          copiedHashCmd
                            ? t.onboarding.hashCommandCopied
                            : t.onboarding.copyHashCommand
                        }
                      >
                        {copiedHashCmd ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                      </button>
                    </div>
                    <code className="setup-hash-code">{hashCheckCommand}</code>
                  </div>
                </div>
              </aside>
            </section>
          )}
          </div>
        </main>
      </div>

      {toastMessage && (
        <div className="toast-banner" role="status" aria-live="polite">
          <CheckIcon size={15} />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
