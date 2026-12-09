import type { NextResponse } from "next/server";
import { handleExportSessionsCsv } from "@/lib/sessions/handler";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  return handleExportSessionsCsv(request);
}
