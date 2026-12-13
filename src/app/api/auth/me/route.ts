import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { heldRoles } from "@/lib/authScope";
import { getCaller, sanitizeUser, unauthorized } from "@/lib/session";

/**
 * GET /api/auth/me
 *
 * Returns only the caller's own identity and the roles they hold. The app uses
 * this on sync instead of downloading the whole user directory.
 */
export async function GET(req: Request) {
  try {
    await connectDB();
    const result = await getCaller(req);
    if (!result.ok) return result.response;
    const { caller } = result;
    if (caller.mode !== "token" || !caller.user) return unauthorized("A signed session token is required.");

    return NextResponse.json({
      success: true,
      user: sanitizeUser(caller.user),
      roles: heldRoles(caller.user),
      activeRole: caller.scope.activeRole,
      scope: {
        familyId: caller.scope.familyId || "",
        familyKeys: caller.scope.familyKeys || [],
        zones: caller.scope.allowedZones,
        sabhaTypes: caller.scope.allowedSabhaTypes,
      },
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
