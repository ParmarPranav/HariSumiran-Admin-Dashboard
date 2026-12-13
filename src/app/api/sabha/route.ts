import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { AuditLog, Sabha } from "@/models";
import { ensureSaturdaySabha } from "@/lib/saturday-sabha";
import { upcomingSaturdays, YOUTH_SABHA } from "@/lib/saturday-sabha-calendar";
import { buildRoleSabhaFilter } from "@/lib/authScope";
import { getCaller, forbidden } from "@/lib/session";

export async function GET(req: Request) {
  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const type = searchParams.get("type");
    const status = searchParams.get("status");
    const date = searchParams.get("date");

    const query: any = {};
    if (type && type !== "All") query.type = type;
    if (status && status !== "All") query.status = status;
    if (date) query.date = date;

    const callerResult = await getCaller(req);
    if (!callerResult.ok) return callerResult.response;
    const { caller } = callerResult;
    const filter = caller.mode === "token" ? buildRoleSabhaFilter(caller.scope, query) : query;

    const sabhas = await Sabha.find(filter).sort({ date: -1, startTime: -1 });
    return NextResponse.json({ success: true, count: sabhas.length, sabhas });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid Sabha details." }, { status: 400 });
  }
  if (!body || body.date !== upcomingSaturdays()[0]) {
    return NextResponse.json(
      { success: false, error: "Choose the next Saturday in India time." },
      { status: 400 },
    );
  }
  if (body.type !== YOUTH_SABHA.type) {
    return NextResponse.json(
      { success: false, error: "Only Saturday Youth Sabha is open for scheduling." },
      { status: 400 },
    );
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const gujaratiTitle = typeof body.gujaratiTitle === "string" ? body.gujaratiTitle.trim() : "";
  const location = typeof body.location === "string" ? body.location.trim() : "";
  const expectedCount = body.expectedCount;
  if (!title || !location || !Number.isInteger(expectedCount) || expectedCount <= 0) {
    return NextResponse.json(
      { success: false, error: "Enter a title, venue, and positive expected count." },
      { status: 400 },
    );
  }

  try {
    await connectDB();

    // Role-scoped session: only admins, or a karyakarta whose sabha types
    // include this sabha (no sabha types = all types), may schedule it.
    const callerResult = await getCaller(req);
    if (!callerResult.ok) return callerResult.response;
    const { caller } = callerResult;
    if (caller.mode === "token" && !caller.scope.isAdmin) {
      const types = caller.scope.allowedSabhaTypes as string[];
      const allowed =
        caller.scope.activeRole === "karyakarta" &&
        (types.length === 0 || types.includes(YOUTH_SABHA.type));
      if (!allowed) return forbidden("You can only schedule sabhas for your assigned sabha types.");
    }

    const { sabha, created } = await ensureSaturdaySabha(body.date, {
      title, gujaratiTitle, location, expectedCount,
    });
    if (sabha.status === "Cancelled") {
      return NextResponse.json(
        { success: false, error: "This Saturday’s Sabha has been cancelled." },
        { status: 409 },
      );
    }
    if (created) {
      try {
        await AuditLog.create({
          actorId: "usr-current",
          actorName: "Active User",
          actorRole: "karyakarta",
          action: "SCHEDULE_SABHA",
          module: "Sabha",
          recordId: sabha._id.toString(),
          description: `Scheduled ${YOUTH_SABHA.type}: ${title} for ${body.date}`,
        });
      } catch {
        console.error("Could not write the Sabha publish audit entry");
      }
    }
    return NextResponse.json({ success: true, sabha, created }, { status: created ? 201 : 200 });
  } catch (error) {
    console.error("Saturday Sabha publish failed", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json(
      { success: false, error: "Could not publish the Sabha. Try again." },
      { status: 500 },
    );
  }
}
