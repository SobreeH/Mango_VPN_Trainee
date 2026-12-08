export interface CsvSessionRecord {
  userEmail: string;
  deviceName: string;
  vpnIp: string;
  connectedAt: string;
  disconnectedAt: string | null;
  status: string;
}

const FORMULA_PREFIX = /^[\t\r\n ]*[=+\-@]/;

function escapeCsvCell(raw: string): string {
  const safe = FORMULA_PREFIX.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildSessionsCsv(
  sessions: readonly CsvSessionRecord[],
  includeUserEmail: boolean
): string {
  const headers = includeUserEmail
    ? [
        "user_email",
        "device_name",
        "vpn_ip",
        "connected_at",
        "disconnected_at",
        "status",
      ]
    : ["device_name", "vpn_ip", "connected_at", "disconnected_at", "status"];

  const lines = [headers.join(",")];
  for (const row of sessions) {
    const cells = includeUserEmail
      ? [
          row.userEmail,
          row.deviceName,
          row.vpnIp,
          row.connectedAt,
          row.disconnectedAt ?? "",
          row.status,
        ]
      : [
          row.deviceName,
          row.vpnIp,
          row.connectedAt,
          row.disconnectedAt ?? "",
          row.status,
        ];
    lines.push(cells.map(escapeCsvCell).join(","));
  }

  return lines.join("\r\n");
}
