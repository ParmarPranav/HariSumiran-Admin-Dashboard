import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { Member, Family, User, AuditLog } from "@/models";
import { buildMemberScopeFilter, buildRoleMemberFilter } from "@/lib/authScope";
import { getCaller } from "@/lib/session";
import { initialMembers } from "@/lib/seedData";
import { notifySuperAdminsNewUser } from "@/lib/notifications";

export async function GET(req: Request) {
  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search") || "";
    const skill = searchParams.get("skill");
    const status = searchParams.get("status");
    const familyId = searchParams.get("familyId");
    const zone = searchParams.get("zone");
    const sabhaType = searchParams.get("sabhaType") || searchParams.get("sabhaCategory");
    const gender = searchParams.get("gender");
    const userId = searchParams.get("userId");

    const callerResult = await getCaller(req, userId);
    if (!callerResult.ok) return callerResult.response;
    const { caller } = callerResult;
    const scope = caller.scope;

    const query: any = {};

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: "i" } },
        { phone: { $regex: search, $options: "i" } },
        { familyName: { $regex: search, $options: "i" } },
        { memberCode: { $regex: search, $options: "i" } },
        { gujaratiName: { $regex: search, $options: "i" } },
      ];
    }

    if (skill && skill !== "All") {
      query.sevaSkills = { $regex: skill, $options: "i" };
    }

    if (status && status !== "All") {
      query.verificationStatus = status;
    }

    if (familyId) {
      query.familyId = familyId;
    }

    if (zone && zone !== "All") {
      query.zone = zone;
    }

    if (sabhaType && sabhaType !== "All") {
      query.sabhaCategory = sabhaType;
    }

    if (gender && gender !== "All") {
      query.gender = gender;
    }

    if (caller.mode === "token") {
      // Role-scoped session: never fall back to sample data.
      const scoped = await Member.find(buildRoleMemberFilter(scope, query)).sort({ attendanceStreak: -1, createdAt: -1 });
      return NextResponse.json({ success: true, count: scoped.length, members: scoped });
    }

    const scopedFilter = buildMemberScopeFilter(scope, query);
    let members = await Member.find(scopedFilter).sort({ attendanceStreak: -1, createdAt: -1 });

    if (!members || members.length === 0) {
      if (search || familyId || zone || sabhaType || gender) {
        members = [];
      } else {
        members = initialMembers as any;
      }
    }

    return NextResponse.json({ success: true, count: members.length, members });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    await connectDB();
    const body = await req.json();
    const {
      familyId,
      familyName,
      name,
      gujaratiName,
      dob,
      gender,
      phone,
      email,
      relationship,
      zone = "North Nadiad",
      area = "Station Road",
      sabhaCategory = "Family Sabha",
      sevaSkills,
      communicationConsent = true,
      photoConsent = true,
    } = body;

    if (!name || !phone || !dob || !gender) {
      return NextResponse.json(
        { success: false, error: "Name, Phone, Date of Birth, and Gender are required." },
        { status: 400 }
      );
    }

    let targetFamily = null;
    if (familyId) {
      targetFamily = await Family.findById(familyId);
    } else if (familyName) {
      targetFamily = await Family.findOne({ name: familyName });
    }

    const resolvedFamilyId = targetFamily ? targetFamily._id.toString() : "unassigned";
    const resolvedFamilyName = targetFamily ? targetFamily.name : (familyName || "Independent Devotee");

    const count = await Member.countDocuments();
    const memberCode = `MEM-NAD-${String(count + 1).padStart(3, "0")}`;
    const qrCode = `MEMBER:${memberCode}:${name.toUpperCase().replace(/\s+/g, "_")}`;

    const member = await Member.create({
      memberCode,
      familyId: resolvedFamilyId,
      familyName: resolvedFamilyName,
      name,
      gujaratiName: gujaratiName || "",
      dob,
      gender,
      phone: phone.replace(/\D/g, ""),
      email: email || "",
      relationship: relationship || "Self",
      zone: targetFamily ? targetFamily.zone : zone,
      area: targetFamily ? targetFamily.area : area,
      sabhaCategory,
      sevaSkills: sevaSkills || ["General Seva"],
      attendanceStreak: 0,
      verificationStatus: "Verified",
      communicationConsent,
      photoConsent,
      qrCode,
    });

    if (targetFamily) {
      targetFamily.memberCount += 1;
      await targetFamily.save();
    }

    await AuditLog.create({
      actorId: "usr-current",
      actorName: "Active User",
      actorRole: "karyakarta",
      action: "REGISTER_MEMBER",
      module: "Members",
      recordId: member._id.toString(),
      description: `Registered canonical member: ${name} (${memberCode}) in family ${resolvedFamilyName}`,
    });

    // Send Super Admin Onboarding Alert (FCM Push + Email)
    try {
      await notifySuperAdminsNewUser({
        name,
        gujaratiName,
        phone: phone.replace(/\D/g, ""),
        email,
        memberId: memberCode,
        familyId: resolvedFamilyId,
        familyName: resolvedFamilyName,
        role: "MEMBER",
        zone: targetFamily ? targetFamily.zone : zone,
        area: targetFamily ? targetFamily.area : area,
        sabhaCategory,
        channel: "Admin Directory Addition",
        onboardedAt: member.createdAt,
      });
    } catch (mailErr: any) {
      console.error("[Member Directory Alert Exception]:", mailErr?.message || mailErr);
    }

    return NextResponse.json({
      success: true,
      message: "Member registered successfully",
      member,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
