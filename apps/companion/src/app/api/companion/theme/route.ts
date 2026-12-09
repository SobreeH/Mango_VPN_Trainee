import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  let rawTheme: string | undefined;
  try {
    const body = (await request.json()) as { theme?: unknown };
    if (typeof body.theme === "string") {
      rawTheme = body.theme;
    }
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const theme = rawTheme === "light" ? "light" : "dark";
  const response = NextResponse.json({ ok: true, theme }, { status: 200 });
  response.cookies.set("mango_theme", theme, {
    httpOnly: false,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return response;
}
