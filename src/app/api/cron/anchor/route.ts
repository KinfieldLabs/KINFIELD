import { NextRequest, NextResponse } from "next/server";
import { runAnchor } from "@/server/anchor";
import { cronAuthorized } from "@/server/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Daily anchoring of shared ledgers on Elysium (scheduled in vercel.json, after the
 * dataset publish). Does nothing until ANCHOR_CONTRACT and ANCHOR_PRIVATE_KEY are set.
 */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await runAnchor());
  } catch (e) {
    console.error("ledger anchoring failed:", e);
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
