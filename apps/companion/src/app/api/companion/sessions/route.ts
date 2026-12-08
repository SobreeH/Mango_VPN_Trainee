import type { NextResponse } from "next/server";
import { handleGetSessions } from "@/lib/sessions/handler";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetSessions(request);
}
