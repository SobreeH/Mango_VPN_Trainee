"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AuthenticatedUser } from "@/lib/auth/request-user";
import { getMessages, type Locale } from "@/lib/i18n";
import type { NetBirdApiMode, NetBirdPeer } from "@/lib/netbird/types";
import { buildSessionsCsv } from "@/lib/sessions/csv";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DeviceIcon,
  DownloadIcon,
  ExternalIcon,
  HistoryIcon,
  LogoutIcon,
  MenuIcon,
  MoonIcon,
  OverviewIcon,
  RefreshIcon,
  SunIcon,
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
  apiMode: NetBirdApiMode;
  user: AuthenticatedUser | null;
  devices: NetBirdPeer[];
  initialSessions: SerializedSession[];
  initialPagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  windowsDownloadUrl: string;
  adminDashboardUrl: string;
}

type ActiveTab = "overview" | "devices" | "sessions" | "setup";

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

export function PortalClient({
  initialLocale,
  apiMode,
  user,
  devices,
  initialSessions,
  initialPagination,
  windowsDownloadUrl,
  adminDashboardUrl,
}: PortalClientProps) {
  const router = useRouter();
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sessions, setSessions] =
    useState<SerializedSession[]>(initialSessions);
  const [pagination, setPagination] = useState(initialPagination);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [copiedIp, setCopiedIp] = useState<string | null>(null);

  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionsAbortRef = useRef<AbortController | null>(null);
  const sessionsRequestIdRef = useRef(0);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
      if (sessionsAbortRef.current) {
        sessionsAbortRef.current.abort();
      }
    };
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("mango_theme");
      if (saved === "dark" || saved === "light") {
        setTheme(saved);
        document.documentElement.setAttribute("data-theme", saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const t = getMessages(locale);
  const connectedDevices = devices.filter(
    (d) => d.connected && !d.login_expired
  );
  const primaryDevice = connectedDevices[0] ?? null;

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      window.localStorage.setItem("mango_theme", next);
    } catch {
      // ignore storage errors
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
      } else {
        setSessionsError(`HTTP ${res.status}`);
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      if (requestId === sessionsRequestIdRef.current) {
        setSessionsError("Network error");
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

  function handleRefresh() {
    router.refresh();
    if (user) {
      void loadSessions(pagination.page, statusFilter, searchQuery);
    }
  }

  function handleExportCsv() {
    const csv = buildSessionsCsv(sessions, user?.role === "admin");
    const blob = new Blob(["\uFEFF", csv], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "mango-vpn-sessions.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function selectTab(tab: ActiveTab) {
    setActiveTab(tab);
    setSidebarOpen(false);
  }

  /* -----------------------------------------------------------------------
   * Unauthenticated Architectural Split-Screen View (No Sidebar)
   * ----------------------------------------------------------------------- */
  if (!user) {
    return (
      <div className="auth-split">
        <aside className="auth-brand-pane">
          <div>
            <MangoLogo height={40} />
            <div className="auth-brand-tag">MANGO VPN · Companion Portal</div>
          </div>
          <ul className="auth-spec-list">
            <li>
              <span className="auth-spec-dot" />
              <span>{t.auth.specTunnel}</span>
            </li>
            <li>
              <span className="auth-spec-dot" />
              <span>{t.auth.specMfa}</span>
            </li>
            <li>
              <span className="auth-spec-dot" />
              <span>{t.auth.specExpiry}</span>
            </li>
            <li>
              <span className="auth-spec-dot" />
              <span>{t.auth.specPolicy}</span>
            </li>
          </ul>
        </aside>

        <main className="auth-form-pane">
          <div className="auth-top-controls">
            <div
              className="locale-toggle"
              role="group"
              aria-label="Language switcher"
            >
              <button
                type="button"
                className={`locale-btn ${locale === "th" ? "active" : ""}`}
                onClick={() => void handleLocaleChange("th")}
              >
                TH
              </button>
              <button
                type="button"
                className={`locale-btn ${locale === "en" ? "active" : ""}`}
                onClick={() => void handleLocaleChange("en")}
              >
                EN
              </button>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-icon"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? t.nav.lightMode : t.nav.darkMode}
              title={theme === "dark" ? t.nav.lightMode : t.nav.darkMode}
            >
              {theme === "dark" ? <SunIcon /> : <MoonIcon />}
            </button>
          </div>

          <div className="auth-form-center">
            <h1>{t.auth.welcomeTitle}</h1>
            <p>{t.auth.welcomeBody}</p>
            <a
              href="/api/auth/login"
              className="btn btn-primary"
              style={{ width: "100%" }}
            >
              {t.auth.signInButton}
            </a>

            {apiMode === "mock" && (
              <div className="auth-mock-box">
                <div className="auth-mock-label">{t.auth.mockHint}</div>
                <div className="auth-mock-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => void handleMockSwitch("alice@company.local")}
                  >
                    {t.nav.mockUser}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => void handleMockSwitch("admin@company.local")}
                  >
                    {t.nav.mockAdmin}
                  </button>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    );
  }

  const currentTabTitle =
    activeTab === "overview"
      ? t.nav.overview
      : activeTab === "devices"
        ? t.devices.title
        : activeTab === "sessions"
          ? t.sessions.title
          : t.onboarding.title;

  function renderDevicesTable(rows: NetBirdPeer[]) {
    if (rows.length === 0) {
      return <div className="empty-state">{t.devices.empty}</div>;
    }
    return (
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t.devices.columnDevice}</th>
              <th>{t.devices.columnVpnIp}</th>
              <th>{t.devices.columnStatus}</th>
              <th>{t.devices.columnLastSeen}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((device) => {
              const dotClass = device.login_expired
                ? "dot-warning"
                : device.connected
                  ? "dot-connected"
                  : "dot-disconnected";
              const textClass = device.login_expired
                ? "text-warning"
                : device.connected
                  ? "text-connected"
                  : "text-disconnected";
              const statusLabel = device.login_expired
                ? t.devices.statusExpired
                : device.connected
                  ? t.devices.statusConnected
                  : t.devices.statusDisconnected;
              const isCopied = copiedIp === device.ip;

              return (
                <tr key={device.id}>
                  <td>
                    <div className="device-name-cell">
                      <strong>{device.name}</strong>
                      <span className="device-meta">
                        {device.os} · v{device.version}
                      </span>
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
                    <span className={`status-inline ${textClass}`}>
                      <span className={`status-dot ${dotClass}`} />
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
    if (rows.length === 0) {
      return <div className="empty-state">{t.sessions.empty}</div>;
    }
    return (
      <>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                {user?.role === "admin" && <th>{t.sessions.columnUser}</th>}
                <th>{t.sessions.columnDevice}</th>
                <th>{t.sessions.columnVpnIp}</th>
                <th>{t.sessions.columnConnectedAt}</th>
                <th>{t.sessions.columnDuration}</th>
                <th>{t.sessions.columnStatus}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((session) => {
                const dotClass =
                  session.status === "active"
                    ? "dot-connected"
                    : session.status === "expired"
                      ? "dot-warning"
                      : "dot-disconnected";
                const textClass =
                  session.status === "active"
                    ? "text-connected"
                    : session.status === "expired"
                      ? "text-warning"
                      : "text-disconnected";
                const label =
                  session.status === "active"
                    ? t.sessions.statusActive
                    : session.status === "expired"
                      ? t.sessions.statusExpired
                      : t.sessions.statusDisconnected;

                return (
                  <tr key={session.id}>
                    {user?.role === "admin" && <td>{session.userEmail}</td>}
                    <td>
                      <strong>{session.deviceName}</strong>
                    </td>
                    <td>
                      <code className="mono-code tabular">{session.vpnIp}</code>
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
                      <span className={`status-inline ${textClass}`}>
                        <span className={`status-dot ${dotClass}`} />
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
   * Authenticated Enterprise Sidebar Console
   * ----------------------------------------------------------------------- */
  return (
    <div className="console-shell">
      <div
        className={`sidebar-backdrop ${sidebarOpen ? "open" : ""}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
        <div className="sidebar-brand">
          <div className="sidebar-brand-left">
            <MangoLogo height={26} />
            <span className="vpn-badge">VPN</span>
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

        <nav className="sidebar-nav" aria-label="Companion Portal navigation">
          <div className="nav-section-label">{t.nav.sectionMain}</div>

          <button
            type="button"
            className={`nav-item ${activeTab === "overview" ? "active" : ""}`}
            onClick={() => selectTab("overview")}
          >
            <span className="nav-item-left">
              <OverviewIcon />
              <span>{t.nav.overview}</span>
            </span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeTab === "devices" ? "active" : ""}`}
            onClick={() => selectTab("devices")}
          >
            <span className="nav-item-left">
              <DeviceIcon />
              <span>{t.nav.devices}</span>
            </span>
            <span className="nav-count tabular">{devices.length}</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeTab === "sessions" ? "active" : ""}`}
            onClick={() => selectTab("sessions")}
          >
            <span className="nav-item-left">
              <HistoryIcon />
              <span>{t.nav.sessions}</span>
            </span>
            <span className="nav-count tabular">{pagination.total}</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeTab === "setup" ? "active" : ""}`}
            onClick={() => selectTab("setup")}
          >
            <span className="nav-item-left">
              <DownloadIcon />
              <span>{t.nav.setup}</span>
            </span>
          </button>

          {user.role === "admin" && (
            <>
              <div className="nav-section-label">{t.nav.sectionAdmin}</div>
              <a
                href={adminDashboardUrl}
                target="_blank"
                rel="noreferrer"
                className="nav-item"
              >
                <span className="nav-item-left">
                  <ExternalIcon />
                  <span>{t.nav.adminDashboard}</span>
                </span>
              </a>
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <span className="user-avatar">
              {(user.name || user.email).charAt(0).toUpperCase()}
            </span>
            <div className="user-info">
              <div className="user-email" title={user.email}>
                {user.email}
              </div>
              <div className="user-role">
                {user.role === "admin" ? t.nav.roleAdmin : t.nav.roleUser}
              </div>
            </div>
          </div>

          <div className="sidebar-controls">
            <div
              className="locale-toggle"
              role="group"
              aria-label="Language switcher"
            >
              <button
                type="button"
                className={`locale-btn ${locale === "th" ? "active" : ""}`}
                onClick={() => void handleLocaleChange("th")}
              >
                TH
              </button>
              <button
                type="button"
                className={`locale-btn ${locale === "en" ? "active" : ""}`}
                onClick={() => void handleLocaleChange("en")}
              >
                EN
              </button>
            </div>

            <div className="pagination-actions">
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                onClick={toggleTheme}
                aria-label={theme === "dark" ? t.nav.lightMode : t.nav.darkMode}
                title={theme === "dark" ? t.nav.lightMode : t.nav.darkMode}
              >
                {theme === "dark" ? <SunIcon /> : <MoonIcon />}
              </button>
              <a
                href="/api/auth/logout"
                className="btn btn-secondary btn-icon"
                aria-label={t.nav.signOut}
                title={t.nav.signOut}
              >
                <LogoutIcon />
              </a>
            </div>
          </div>
        </div>
      </aside>

      <div className="console-main-col">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="btn btn-secondary btn-icon mobile-only"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <MenuIcon />
            </button>
            <h1 className="topbar-title">{currentTabTitle}</h1>
            <span className="topbar-meta tabular">
              <span className="status-dot dot-connected" />
              <span>{t.nav.portalOnline}</span>
              <span>·</span>
              <span>
                {connectedDevices.length}/{devices.length}{" "}
                {t.summary.connectedDevices}
              </span>
            </span>
          </div>

          <div className="topbar-right">
            {apiMode === "mock" && (
              <select
                aria-label="Switch mock user"
                className="mock-select"
                value={user.email}
                onChange={(e) => void handleMockSwitch(e.target.value)}
              >
                <option value="alice@company.local">
                  {t.nav.mockBanner}: {t.nav.mockUser}
                </option>
                <option value="admin@company.local">
                  {t.nav.mockBanner}: {t.nav.mockAdmin}
                </option>
                <option value="anonymous">
                  {t.nav.mockBanner}: {t.nav.mockSignedOut}
                </option>
              </select>
            )}

            <button
              type="button"
              className="btn btn-secondary btn-icon"
              onClick={handleRefresh}
              disabled={loadingSessions}
              aria-label={t.nav.refresh}
              title={t.nav.refresh}
            >
              <RefreshIcon />
            </button>
          </div>
        </header>

        <main className="console-content">
          {activeTab === "overview" && (
            <>
              <section className="connection-strip">
                <div className="connection-strip-left">
                  {primaryDevice ? (
                    <>
                      <div className="connection-primary">
                        <span className="status-inline text-connected">
                          <span className="status-dot dot-connected" />
                          {t.devices.statusConnected}
                        </span>
                        <span>·</span>
                        <span>{primaryDevice.name}</span>
                      </div>
                      <div className="connection-sub">
                        <span>{t.devices.columnVpnIp}:</span>
                        <span className="ip-copy-wrap">
                          <code className="mono-code tabular">
                            {primaryDevice.ip}
                          </code>
                          <button
                            type="button"
                            className={`copy-btn ${copiedIp === primaryDevice.ip ? "copied" : ""}`}
                            onClick={() => void handleCopyIp(primaryDevice.ip)}
                          >
                            {copiedIp === primaryDevice.ip ? (
                              <>
                                <CheckIcon />
                                <span>{t.summary.copied}</span>
                              </>
                            ) : (
                              <>
                                <CopyIcon />
                                <span>{t.summary.copyIp}</span>
                              </>
                            )}
                          </button>
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="connection-primary">
                      <span className="status-inline text-disconnected">
                        <span className="status-dot dot-disconnected" />
                        {t.summary.noActiveDevice}
                      </span>
                    </div>
                  )}
                </div>

                <a
                  href={windowsDownloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-primary btn-sm"
                >
                  <DownloadIcon size={14} />
                  <span>{t.onboarding.downloadButton}</span>
                </a>
              </section>

              <section className="panel">
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title">{t.devices.title}</h2>
                    <p className="panel-subtitle">{t.devices.subtitle}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => selectTab("devices")}
                  >
                    {t.summary.viewAll} →
                  </button>
                </div>
                {renderDevicesTable(devices)}
              </section>

              <section className="panel">
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title">{t.sessions.title}</h2>
                    <p className="panel-subtitle">
                      {user.role === "admin"
                        ? t.sessions.subtitleAdmin
                        : t.sessions.subtitleUser}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => selectTab("sessions")}
                  >
                    {t.summary.viewAll} →
                  </button>
                </div>
                {renderSessionsTable(sessions.slice(0, 5), false)}
              </section>
            </>
          )}

          {activeTab === "devices" && (
            <section className="panel">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">{t.devices.title}</h2>
                  <p className="panel-subtitle">{t.devices.subtitle}</p>
                </div>
              </div>
              {renderDevicesTable(devices)}
            </section>
          )}

          {activeTab === "sessions" && (
            <section className="panel">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">{t.sessions.title}</h2>
                  <p className="panel-subtitle">
                    {user.role === "admin"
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
                    aria-label="Filter VPN Session status"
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
                        onClick={() => handleStatusFilterChange(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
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
                <div
                  role="alert"
                  className="empty-state text-disconnected"
                  style={{ padding: "0.75rem 1.25rem", textAlign: "left" }}
                >
                  {sessionsError}
                </div>
              )}

              {renderSessionsTable(sessions, true)}
            </section>
          )}

          {activeTab === "setup" && (
            <section className="setup-grid">
              <div className="panel">
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title">{t.onboarding.title}</h2>
                    <p className="panel-subtitle">{t.onboarding.subtitle}</p>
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
              </div>

              <aside className="panel">
                <div className="panel-header">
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
                    className="btn btn-primary"
                    style={{ width: "100%" }}
                  >
                    <DownloadIcon size={15} />
                    <span>{t.onboarding.downloadButton}</span>
                  </a>
                </div>
              </aside>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
