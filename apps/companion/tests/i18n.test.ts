import { describe, expect, it } from "vitest";
import { POST as setLocaleRoute } from "@/app/api/companion/locale/route";
import { getMessages, LOCALE_COOKIE_NAME, resolveLocale } from "@/lib/i18n";

function collectKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectKeys(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

describe("i18n dictionaries and locale API", () => {
  it("keeps identical message keys between th.json and en.json", () => {
    const thKeys = collectKeys(getMessages("th"));
    const enKeys = collectKeys(getMessages("en"));
    expect(thKeys).toEqual(enKeys);
    expect(thKeys.length).toBeGreaterThan(20);
  });

  it("normalizes locales with Thai default", () => {
    expect(resolveLocale(undefined)).toBe("th");
    expect(resolveLocale("th")).toBe("th");
    expect(resolveLocale("th-TH")).toBe("th");
    expect(resolveLocale("en")).toBe("en");
    expect(resolveLocale("en-US")).toBe("en");
  });

  it("sets mango_locale cookie via POST /api/companion/locale", async () => {
    const res = await setLocaleRoute(
      new Request("http://portal.mango.localhost:8080/api/companion/locale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: "en" }),
      })
    );
    expect(res.status).toBe(200);
    expect(res.cookies.get(LOCALE_COOKIE_NAME)?.value).toBe("en");
  });
});
