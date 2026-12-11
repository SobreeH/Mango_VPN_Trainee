import type { NextResponse } from "next/server";
import { handleGetHealth } from "@/lib/health/handler";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return handleGetHealth();
}
