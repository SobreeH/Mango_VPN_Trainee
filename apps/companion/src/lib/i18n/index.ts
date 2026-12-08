import enMessages from "../../../messages/en.json";
import thMessages from "../../../messages/th.json";

export const SUPPORTED_LOCALES = ["th", "en"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const LOCALE_COOKIE_NAME = "mango_locale";

export type Messages = typeof enMessages;

const DICTIONARIES: Record<Locale, Messages> = {
  th: thMessages,
  en: enMessages,
};

export function resolveLocale(raw: string | null | undefined): Locale {
  if (!raw) return "th";
  const lower = raw.toLowerCase();
  if (lower === "en" || lower.startsWith("en-")) {
    return "en";
  }
  return "th";
}

export function getMessages(locale: Locale): Messages {
  return DICTIONARIES[locale];
}
