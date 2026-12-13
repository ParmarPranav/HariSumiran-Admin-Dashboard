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
    const dates = upcomingSaturdays();
    let created = 0;
    for (const date of dates) {
      const result = await ensureSaturdaySabha(date);
      if (result.created) created++;
    }
    return NextResponse.json({ success: true, checked: dates.length, created });
  } catch (error) {
    console.error("Saturday Sabha reconciliation failed", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
