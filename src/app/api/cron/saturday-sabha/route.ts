import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { ensureSaturdaySabha } from "@/lib/saturday-sabha";
import { upcomingSaturdays } from "@/lib/saturday-sabha-calendar";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    await connectDB();
    const [date] = upcomingSaturdays();
    const { created } = await ensureSaturdaySabha(date);
    return NextResponse.json({ success: true, date, created });
  } catch (error) {
    console.error("Saturday Sabha reconciliation failed", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
