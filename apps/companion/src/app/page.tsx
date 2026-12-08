import { getNetBirdApiMode } from "@/lib/netbird/client";

export default function HomePage() {
  const mode = getNetBirdApiMode();

  return (
    <main className="portal-shell">
      <section className="portal-card">
        <p className="portal-eyebrow">MANGO VPN</p>
        <h1>Companion Portal</h1>
        <p className="portal-description">
          Self-hosted WireGuard VPN portal for registered Windows Devices,
          assigned VPN Peers, and VPN Session history.
        </p>
        <div className="portal-meta">
          <span>
            API Mode: <strong>{mode}</strong>
          </span>
          <span>
            Health: <code>/api/companion/health</code>
          </span>
        </div>
      </section>
    </main>
  );
}
