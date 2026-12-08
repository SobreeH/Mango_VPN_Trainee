import type { NextResponse } from "next/server";
import { handleLogout } from "@/lib/auth/oidc";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return handleLogout();
}

export async function POST(): Promise<NextResponse> {
  return handleLogout();
}
