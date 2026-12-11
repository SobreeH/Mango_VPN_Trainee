import type { NextResponse } from "next/server";
import { handleGetAuditEvents } from "@/lib/audit/handler";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  return handleGetAuditEvents(request);
}
