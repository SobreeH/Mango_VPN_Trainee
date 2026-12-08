import type { NextResponse } from "next/server";
import { handleOidcCallback } from "@/lib/auth/oidc";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  return handleOidcCallback(request);
}
