"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { AuthenticatedUser } from "@/lib/auth/request-user";
import { getMessages, type Locale } from "@/lib/i18n";
import type { NetBirdApiMode, NetBirdPeer } from "@/lib/netbird/types";
import { buildSessionsCsv } from "@/lib/sessions/csv";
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
  const [sessions, setSessions] =
    useState<SerializedSession[]>(initialSessions);
  const [pagination, setPagination] = useState(initialPagination);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");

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

  const t = getMessages(locale);
  const connectedCount = devices.filter(
    (d) => d.connected && !d.login_expired
  ).length;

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

  async function loadSessions(
    nextPage: number,
    nextStatus: string,
    nextSearch: string
  ) {
    setLoadingSessions(true);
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
      const res = await fetch(`/api/companion/sessions?${qs.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as {
          items: SerializedSession[];
          pagination: typeof pagination;
        };
        setSessions(data.items);
        setPagination(data.pagination);
      }
    } finally {
      setLoadingSessions(false);
    }
  }

  function handleStatusFilterChange(nextStatus: string) {
    setStatusFilter(nextStatus);
    void loadSessions(1, nextStatus, searchQuery);
  }

  function handleSearchChange(nextSearch: string) {
    setSearchQuery(nextSearch);
    void loadSessions(1, statusFilter, nextSearch);
  }

  function handleRefresh() {
    router.refresh();
    if (user) {
      void loadSessions(pagination.page, statusFilter, searchQuery);
    }
  }

  function handleExportCsv() {
    const csv = buildSessionsCsv(sessions, user?.role === "admin");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "mango-vpn-sessions.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div className="top-accent-bar" />

      <header className="portal-header">
        <div className="portal-header-inner">
          <div className="brand-group">
            <MangoLogo height={34} />
            <div className="brand-divider" />
            <div>
              <div className="brand-product">MANGO VPN</div>
              <div className="brand-sub">Companion Portal</div>
            </div>
          </div>

          <div className="header-actions">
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
              className="btn btn-secondary btn-sm"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
            >
              {theme === "dark" ? t.nav.lightMode : t.nav.darkMode}
            </button>

            {user && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleRefresh}
                disabled={loadingSessions}
              >
                {t.nav.refresh}
              </button>
            )}

            {user ? (
              <>
                <span className="user-pill">
                  <span>{user.email}</span>
                  <span className="role-tag">
                    {user.role === "admin"
                      ? t.nav.roleAdmin
                      : t.nav.roleUser}
                  </span>
                </span>
                {user.role === "admin" && (
                  <a
                    href={adminDashboardUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-primary btn-sm"
                  >
                    {t.nav.adminDashboard}
                  </a>
                )}
                <a href="/api/auth/logout" className="btn btn-secondary btn-sm">
                  {t.nav.signOut}
                </a>
              </>
            ) : (
              <a href="/api/auth/login" className="btn btn-primary btn-sm">
                {t.nav.signIn}
              </a>
            )}
          </div>
        </div>
      </header>

      {apiMode === "mock" && (
        <div className="mock-bar">
          <div className="mock-bar-inner">
            <span className="mock-label">{t.nav.mockBanner}</span>
            <div className="mock-buttons">
              <button
                type="button"
                className={`btn btn-secondary btn-sm ${user?.email === "alice@company.local" ? "active" : ""}`}
                onClick={() => void handleMockSwitch("alice@company.local")}
              >
                {t.nav.mockUser}
              </button>
              <button
                type="button"
                className={`btn btn-secondary btn-sm ${user?.email === "admin@company.local" ? "active" : ""}`}
                onClick={() => void handleMockSwitch("admin@company.local")}
              >
                {t.nav.mockAdmin}
              </button>
              <button
                type="button"
                className={`btn btn-secondary btn-sm ${user === null ? "active" : ""}`}
                onClick={() => void handleMockSwitch("anonymous")}
              >
                {t.nav.mockSignedOut}
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="portal-main">
        {!user ? (
          <section className="auth-card">
            <MangoLogo height={44} />
            <h1>{t.auth.welcomeTitle}</h1>
            <p>{t.auth.welcomeBody}</p>
            <a href="/api/auth/login" className="btn btn-primary">
              {t.auth.signInButton}
            </a>
            {apiMode === "mock" && (
              <div className="auth-hint">{t.auth.mockHint}</div>
            )}
          </section>
        ) : (
          <>
            <section className="summary-grid" aria-label="Portal summary">
              <div className="stat-card">
                <div className="stat-label">{t.summary.portalStatus}</div>
                <div className="stat-value">
                  <span className="status-pill status-connected">
                    <span className="status-dot" />
                    {t.summary.online}
                  </span>
                </div>
              </div>

              <div className="stat-card">
                <div className="stat-label">{t.summary.connectedDevices}</div>
                <div className="stat-value">
                  <span>{connectedCount}</span>
                  <span className="stat-sub">
                    {t.summary.totalDevices} {devices.length}
                  </span>
                </div>
              </div>

              <div className="stat-card">
                <div className="stat-label">{t.summary.recentSessions}</div>
                <div className="stat-value">{pagination.total}</div>
              </div>

              <div className="stat-card">
                <div className="stat-label">{t.summary.apiMode}</div>
                <div className="stat-value">
                  <span className="mono-badge">{apiMode}</span>
                </div>
              </div>
            </section>

            <section className="two-col-grid">
              <div className="panel">
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title">{t.devices.title}</h2>
                    <p className="panel-subtitle">{t.devices.subtitle}</p>
                  </div>
                </div>

                {devices.length === 0 ? (
                  <div className="empty-state">{t.devices.empty}</div>
                ) : (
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
                        {devices.map((device) => {
                          const statusClass = device.login_expired
                            ? "status-warning"
                            : device.connected
                              ? "status-connected"
                              : "status-disconnected";
                          const statusLabel = device.login_expired
                            ? t.devices.statusExpired
                            : device.connected
                              ? t.devices.statusConnected
                              : t.devices.statusDisconnected;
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
                                <span className="mono-badge">{device.ip}</span>
                              </td>
                              <td>
                                <span className={`status-pill ${statusClass}`}>
                                  <span className="status-dot" />
                                  {statusLabel}
                                </span>
                              </td>
                              <td>
                                {formatTimestamp(device.last_seen, locale)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <aside className="panel">
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title">{t.onboarding.title}</h2>
                    <p className="panel-subtitle">{t.onboarding.subtitle}</p>
                  </div>
                </div>
                <ol className="onboarding-steps">
                  <li>{t.onboarding.step1}</li>
                  <li>{t.onboarding.step2}</li>
                  <li>{t.onboarding.step3}</li>
                </ol>
                <a
                  href={windowsDownloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                >
                  {t.onboarding.downloadButton}
                </a>
              </aside>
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

                <div className="sessions-toolbar">
                  <input
                    type="search"
                    aria-label={t.sessions.searchPlaceholder}
                    className="search-input"
                    placeholder={t.sessions.searchPlaceholder}
                    value={searchQuery}
                    onChange={(e) => handleSearchChange(e.target.value)}
                  />
                  <select
                    aria-label="Filter VPN Session status"
                    className="filter-select"
                    value={statusFilter}
                    onChange={(e) => handleStatusFilterChange(e.target.value)}
                  >
                    <option value="">{t.sessions.filterAll}</option>
                    <option value="active">{t.sessions.filterActive}</option>
                    <option value="disconnected">
                      {t.sessions.filterDisconnected}
                    </option>
                    <option value="expired">{t.sessions.filterExpired}</option>
                  </select>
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

              {sessions.length === 0 ? (
                <div className="empty-state">{t.sessions.empty}</div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        {user.role === "admin" && (
                          <th>{t.sessions.columnUser}</th>
                        )}
                        <th>{t.sessions.columnDevice}</th>
                        <th>{t.sessions.columnVpnIp}</th>
                        <th>{t.sessions.columnConnectedAt}</th>
                        <th>{t.sessions.columnDisconnectedAt}</th>
                        <th>{t.sessions.columnStatus}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sessions.map((session) => {
                        const pillClass =
                          session.status === "active"
                            ? "status-connected"
                            : session.status === "expired"
                              ? "status-warning"
                              : "status-disconnected";
                        const pillText =
                          session.status === "active"
                            ? t.sessions.statusActive
                            : session.status === "expired"
                              ? t.sessions.statusExpired
                              : t.sessions.statusDisconnected;
                        return (
                          <tr key={session.id}>
                            {user.role === "admin" && (
                              <td>{session.userEmail}</td>
                            )}
                            <td>
                              <strong>{session.deviceName}</strong>
                            </td>
                            <td>
                              <span className="mono-badge">
                                {session.vpnIp}
                              </span>
                            </td>
                            <td>
                              {formatTimestamp(session.connectedAt, locale)}
                            </td>
                            <td>
                              {session.disconnectedAt
                                ? formatTimestamp(
                                    session.disconnectedAt,
                                    locale
                                  )
                                : t.sessions.stillActive}
                            </td>
                            <td>
                              <span className={`status-pill ${pillClass}`}>
                                <span className="status-dot" />
                                {pillText}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="pagination-bar">
                <span>
                  {t.sessions.pageOf} {pagination.page} /{" "}
                  {pagination.totalPages} ({pagination.total})
                </span>
                <div className="mock-buttons">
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
                      loadingSessions ||
                      pagination.page >= pagination.totalPages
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
            </section>
          </>
        )}
      </main>
    </div>
  );
}
