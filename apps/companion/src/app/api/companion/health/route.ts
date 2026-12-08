import { NextResponse } from "next/server";
import { getNetBirdApiMode } from "@/lib/netbird/client";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const netbirdApiMode = getNetBirdApiMode();

  return NextResponse.json(
    {
      status: "ok",
      service: "mango-companion",
      netbirdApiMode,
      timestamp: new Date().toISOString(),
    },
    { status: 200 }
  );
}
