import { describe, expect, it } from "vitest";
import {
  buildDefaultWindowsDownloadUrl,
  deriveSha256SumsUrl,
  resolveWindowsDownloadUrl,
} from "@/lib/download-url";
import { getMessages } from "@/lib/i18n";

describe("ADR-0006 Windows VPN Client download URL & SmartScreen copy", () => {
  it("defaults to adminDashboardUrl/downloads/mango-vpn-setup.exe", () => {
    expect(buildDefaultWindowsDownloadUrl("https://admin.mango.local")).toBe(
      "https://admin.mango.local/downloads/mango-vpn-setup.exe"
    );
    expect(
      resolveWindowsDownloadUrl(undefined, "https://admin.mango.company.com")
    ).toBe("https://admin.mango.company.com/downloads/mango-vpn-setup.exe");
  });

  it("allows HTTPS and local loopback HTTP download URLs", () => {
    expect(
      resolveWindowsDownloadUrl(
        "https://admin.mango.local/downloads/mango-vpn-setup.exe"
      )
    ).toBe("https://admin.mango.local/downloads/mango-vpn-setup.exe");

    expect(
      resolveWindowsDownloadUrl(
        "http://admin.mango.localhost:8080/downloads/mango-vpn-setup.exe"
      )
    ).toBe("http://admin.mango.localhost:8080/downloads/mango-vpn-setup.exe");

    expect(
      resolveWindowsDownloadUrl(
        "http://127.0.0.1:8080/downloads/mango-vpn-setup.exe"
      )
    ).toBe("http://127.0.0.1:8080/downloads/mango-vpn-setup.exe");
  });

  it("rejects untrusted non-HTTPS schemes and remote HTTP hosts", () => {
    expect(
      resolveWindowsDownloadUrl(
        "http://evil.example/mango-vpn-setup.exe",
        "https://admin.mango.local"
      )
    ).toBe("https://admin.mango.local/downloads/mango-vpn-setup.exe");

    expect(
      resolveWindowsDownloadUrl(
        "javascript:alert(1)",
        "https://admin.mango.local"
      )
    ).toBe("https://admin.mango.local/downloads/mango-vpn-setup.exe");
  });

  it("derives SHA256SUMS.txt URL for /downloads/ endpoints only", () => {
    expect(
      deriveSha256SumsUrl(
        "https://admin.mango.local/downloads/mango-vpn-setup.exe"
      )
    ).toBe("https://admin.mango.local/downloads/SHA256SUMS.txt");

    expect(
      deriveSha256SumsUrl(
        "http://admin.mango.localhost:8080/downloads/mango-vpn-setup.exe"
      )
    ).toBe("http://admin.mango.localhost:8080/downloads/SHA256SUMS.txt");

    expect(
      deriveSha256SumsUrl("https://pkgs.netbird.io/windows/x64")
    ).toBeNull();
  });

  it("includes MANGO VPN Client and SmartScreen test-drive guidance in both th and en", () => {
    for (const locale of ["th", "en"] as const) {
      const t = getMessages(locale);
      expect(t.onboarding.title).toContain("MANGO VPN Client");
      expect(t.onboarding.downloadButton).toContain("MANGO VPN Client");
      expect(t.onboarding.step1).toContain("mango-vpn-setup.exe");
      expect(t.onboarding.smartScreenBody).toContain("More info");
      expect(t.onboarding.smartScreenBody).toContain("Run anyway");
      expect(t.onboarding.smartScreenBody).toContain("SHA256SUMS.txt");
      expect(t.posture.bannerBody).toContain("MANGO VPN Client");
      expect(t.reauth.bannerTitle).toContain("MANGO VPN Client");
    }
  });
});
