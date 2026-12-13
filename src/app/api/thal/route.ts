import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { ThalSchedule, Family, AuditLog } from "@/models";
import { initialFamilies } from "@/lib/seedData";
import { buildRoleThalFilter } from "@/lib/authScope";
import { getCaller, forbidden } from "@/lib/session";

export async function GET(req: Request) {
  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const month = searchParams.get("month"); // e.g., "2026-09"

    const callerResult = await getCaller(req);
    if (!callerResult.ok) return callerResult.response;
    const { caller } = callerResult;

    const query: any = {};
    if (month) {
      query.date = { $regex: `^${month}` };
    }

    // Role-scoped session: captains/members see only their own family's turns.
    if (caller.mode === "token" && !caller.scope.isAdmin) {
      const own = await ThalSchedule.find(buildRoleThalFilter(caller.scope, query)).sort({ date: 1, mealType: 1 });
      return NextResponse.json({ success: true, count: own.length, schedules: own, fairnessRanking: [] });
    }

    let schedules = await ThalSchedule.find(query).sort({ date: 1, mealType: 1 });
    let families = await Family.find({ status: "Active" });

    // Auto seed 60 turns for September 2026 across 30 families if empty
    if (schedules.length === 0 && (!month || month === "2026-09")) {
      if (families.length === 0) {
        await Family.insertMany(initialFamilies);
        families = await Family.find({ status: "Active" });
      }

      const year = 2026;
      const daysInMonth = 30;

      const menusMorning = [
        "Puri, Shrikhand, Bataka nu Shaak, Dal Bhat",
        "Rotli, Paneer Bhurji, Chana Dal, Rice",
        "Bhakhri, Sev Tameta, Gujarati Kadi, Khichdi",
        "Methi Thepla, Sukhi Bhaji, Dudhi Chana Dal, Rice",
        "Rotli, Undhiyu, Tuver Dal, Rice",
      ];
      const menusEvening = [
        "Khichdi, Kadhi, Ringan Bharta, Sukhdi",
        "Handvo, Vaghareli Khichdi, Masala Chhash",
        "Vagharlo Bhaat, Dal Fry, Jeera Rice, Mohanthal",
        "Kathiyawadi Khichdi, Kadhi, Lasaniya Bataka",
        "Sabudana Khichdi, Rajgira Puri, Farali Kadhi",
      ];

      for (let d = 1; d <= daysInMonth; d++) {
        const dayStr = d < 10 ? `0${d}` : `${d}`;
        const dateStr = `${year}-09-${dayStr}`;

        const mFam = families[(d - 1) % families.length];
        const eFam = families[(d + 14) % families.length];

        await ThalSchedule.create({
          scheduleCode: `THAL-2026-09${dayStr}-M`,
          date: dateStr,
          monthPeriod: "2026-09",
          mealType: "Breakfast (Morning Thal)",
          assignedFamilyId: mFam._id.toString(),
          assignedFamilyName: mFam.name,
          assignedPhone: mFam.phone || "9825000000",
          captainName: mFam.captainName,
          headcount: 45 + (d % 15),
          status: d <= 6 ? "Confirmed" : "Assigned",
          specialInstructions: menusMorning[d % menusMorning.length],
        });

        await ThalSchedule.create({
          scheduleCode: `THAL-2026-09${dayStr}-E`,
          date: dateStr,
          monthPeriod: "2026-09",
          mealType: "Dinner (Evening Thal)",
          assignedFamilyId: eFam._id.toString(),
          assignedFamilyName: eFam.name,
          assignedPhone: eFam.phone || "9825000000",
          captainName: eFam.captainName,
          headcount: 50 + (d % 20),
          status: d <= 6 ? "Confirmed" : d === 12 ? "Declined" : "Assigned",
          specialInstructions: menusEvening[d % menusEvening.length],
          declineReason: d === 12 ? "Family medical checkup; swap requested." : undefined,
          swapRequested: d === 12,
        });
      }

      schedules = await ThalSchedule.find(query).sort({ date: 1, mealType: 1 });
    }

    const fairnessRanking = families
      .map((f) => ({
        familyId: f._id.toString(),
        familyName: f.name,
        captainName: f.captainName,
        phone: f.phone,
        area: f.area,
        turnsThisYear: schedules.filter((s) => s.assignedFamilyName === f.name).length,
        lastTurnDate: f.lastInteractionAt,
      }))
      .sort((a, b) => a.turnsThisYear - b.turnsThisYear);

    return NextResponse.json({
      success: true,
      count: schedules.length,
      schedules,
      fairnessRanking,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    await connectDB();
    const callerResult = await getCaller(req);
    if (!callerResult.ok) return callerResult.response;
    if (callerResult.caller.mode === "token" && !callerResult.caller.scope.isAdmin) {
      return forbidden("Only Mandir Admins can assign or generate Thal turns.");
    }
    const body = await req.json();
    const {
      action,
      month = "2026-09",
      date,
      mealType = "Breakfast (Morning Thal)",
      mealCategory,
      familyId,
      assignedFamilyId,
      assignedFamilyName,
      assignedPhone,
      captainMemberId,
      captainId,
      headcount = 50,
      specialInstructions,
    } = body;

    // Monthly Auto-Schedule Generator
    if (action === "auto_generate") {
      const families = await Family.find({ status: "Active" });
      if (families.length === 0) {
        return NextResponse.json({ success: false, error: "No active families found for rotation." }, { status: 400 });
      }

      const year = parseInt(month.split("-")[0]);
      const m = parseInt(month.split("-")[1]);
      const daysInMonth = new Date(year, m, 0).getDate();

      let createdCount = 0;
      let familyIdx = 0;

      for (let d = 1; d <= daysInMonth; d++) {
        const dayStr = d < 10 ? `0${d}` : `${d}`;
        const dateStr = `${year}-${m < 10 ? `0${m}` : m}-${dayStr}`;

        const meals = ["Breakfast (Morning Thal)", "Dinner (Evening Thal)"];

        for (const meal of meals) {
          const existing = await ThalSchedule.findOne({ date: dateStr, mealType: meal });
          if (!existing) {
            const fam = families[familyIdx % families.length];
            familyIdx++;

            const scheduleCode = `THAL-${dateStr.replace(/-/g, "")}-${meal.includes("Breakfast") ? "B" : "D"}`;

            await ThalSchedule.create({
              scheduleCode,
              date: dateStr,
              monthPeriod: month,
              mealType: meal,
              assignedFamilyId: fam._id.toString(),
              assignedFamilyName: fam.name,
              assignedPhone: fam.phone || "9825000000",
              captainId: fam.captainId,
              captainName: fam.captainName,
              headcount: 50,
              status: "Assigned",
              specialInstructions: "Standard Satvik Mahaprasad preparation.",
            });
            createdCount++;
          }
        }
      }

      return NextResponse.json({
        success: true,
        message: `Successfully generated ${createdCount} Thal turns for ${month}`,
        createdCount,
      });
    }

    if (!date) {
      return NextResponse.json({ success: false, error: "Date is required." }, { status: 400 });
    }

    // Resolve Family details if familyId is passed
    const fId = familyId || assignedFamilyId;
    let resolvedFamilyName = assignedFamilyName;
    let resolvedPhone = assignedPhone;
    let resolvedCaptainName = body.captainName;
    let resolvedCaptainId = captainMemberId || captainId;

    if (fId) {
      let family = null;
      if (fId.match(/^[0-9a-fA-F]{24}$/)) {
        family = await Family.findById(fId);
      }
      if (!family) {
        family = await Family.findOne({
          $or: [{ familyCode: fId }, { name: new RegExp(fId, "i") }],
        });
      }

      if (family) {
        resolvedFamilyName = resolvedFamilyName || family.name;
        resolvedPhone = resolvedPhone || family.phone;
        resolvedCaptainName = resolvedCaptainName || family.captainName;
        resolvedCaptainId = resolvedCaptainId || family.captainId;
      }
    }

    if (!resolvedFamilyName) {
      return NextResponse.json(
        { success: false, error: "Family Name or valid familyId is required for assignment." },
        { status: 400 }
      );
    }

    // Resolve meal type if mealCategory passed (e.g. "Dinner" -> "Dinner (Evening Thal)")
    let resolvedMealType = mealType;
    if (mealCategory === "Dinner" || mealType.toLowerCase().includes("dinner") || mealType.toLowerCase().includes("evening")) {
      resolvedMealType = "Dinner (Evening Thal)";
    } else if (mealCategory === "Breakfast" || mealType.toLowerCase().includes("breakfast") || mealType.toLowerCase().includes("morning")) {
      resolvedMealType = "Breakfast (Morning Thal)";
    }

    // Check conflict
    const existing = await ThalSchedule.findOne({ date, mealType: resolvedMealType });
    if (existing) {
      return NextResponse.json(
        {
          success: false,
          error: `${resolvedMealType} on ${date} is already assigned to ${existing.assignedFamilyName}.`,
        },
        { status: 409 }
      );
    }

    const monthPeriod = date.substring(0, 7);
    const scheduleCode = `THAL-${date.replace(/-/g, "")}-${resolvedMealType.includes("Breakfast") ? "B" : "D"}`;

    const schedule = await ThalSchedule.create({
      scheduleCode,
      date,
      monthPeriod,
      mealType: resolvedMealType,
      assignedFamilyId: fId || "unassigned",
      assignedFamilyName: resolvedFamilyName,
      assignedPhone: resolvedPhone || "9825000000",
      captainId: resolvedCaptainId,
      captainName: resolvedCaptainName,
      headcount,
      status: "Assigned",
      specialInstructions: specialInstructions || "Standard Satvik Thal preparation.",
    });

    await AuditLog.create({
      actorId: "usr-admin",
      actorName: "Thal Coordinator",
      actorRole: "mandir_admin",
      action: "ASSIGN_THAL",
      module: "Thal Rotation",
      recordId: schedule._id.toString(),
      description: `Assigned ${resolvedFamilyName} for ${resolvedMealType} on ${date}`,
    });

    return NextResponse.json({
      success: true,
      message: "Thal turn assigned successfully",
      schedule,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    await connectDB();
    const body = await req.json();
    const { id, status, declineReason, specialInstructions } = body;

    const schedule = await ThalSchedule.findById(id);
    if (!schedule) {
      return NextResponse.json({ success: false, error: "Thal schedule entry not found" }, { status: 404 });
    }

    const callerResult = await getCaller(req);
    if (!callerResult.ok) return callerResult.response;
    const { caller } = callerResult;
    if (caller.mode === "token" && !caller.scope.isAdmin) {
      const ownTurn =
        caller.scope.activeRole === "captain" &&
        (caller.scope.familyKeys || []).includes(schedule.assignedFamilyId);
      if (!ownTurn) return forbidden("You can only update your own family's Thal turn.");
    }

    if (status) schedule.status = status;
    if (declineReason) {
      schedule.declineReason = declineReason;
      schedule.swapRequested = true;
    }
    if (specialInstructions) schedule.specialInstructions = specialInstructions;
    if (status === "Completed") schedule.completedAt = new Date();

    await schedule.save();

    return NextResponse.json({
      success: true,
      message: `Thal status updated to ${schedule.status}`,
      schedule,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
