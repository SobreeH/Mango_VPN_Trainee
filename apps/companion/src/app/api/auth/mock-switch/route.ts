import type { NextResponse } from "next/server";
import { handleMockSwitch } from "@/lib/auth/oidc";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  return handleMockSwitch(request);
}
