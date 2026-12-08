import type { NextResponse } from "next/server";
import { handleOidcLogin } from "@/lib/auth/oidc";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return handleOidcLogin();
}
