import { NextResponse } from "next/server";
import { LOCALE_COOKIE_NAME, resolveLocale } from "@/lib/i18n";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  let rawLocale: string | undefined;
  try {
    const body = (await request.json()) as { locale?: unknown };
    if (typeof body.locale === "string") {
      rawLocale = body.locale;
    }
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const locale = resolveLocale(rawLocale);
  const response = NextResponse.json({ ok: true, locale }, { status: 200 });
  response.cookies.set(LOCALE_COOKIE_NAME, locale, {
    httpOnly: false,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return response;
}
