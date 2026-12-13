import crypto from "crypto";
import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { User, AuditLog } from "@/models";
import { heldRoles } from "@/lib/authScope";
import { issueSessionToken, sanitizeUser } from "@/lib/session";

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

function pinMatches(stored: string | undefined, given: string): boolean {
  if (!stored) return false;
  const a = Buffer.from(stored);
  const b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * POST /api/auth/session  { phone, pin }
 *
 * Verifies the PIN on the server and issues a signed session token. This is
 * the only endpoint that issues `hs1.` tokens; data APIs filter by the role
 * the app sends in X-Active-Role, using the user inside this token.
 */
export async function POST(req: Request) {
  try {
    await connectDB();
    const body = await req.json().catch(() => ({}));
    const cleanPhone = (body.phone || "").toString().replace(/\D/g, "").slice(-10);
    const pin = (body.pin || "").toString().trim();

    if (cleanPhone.length !== 10 || !/^\d{4,6}$/.test(pin)) {
      return NextResponse.json(
        { success: false, error: "Valid 10-digit mobile number and 4-6 digit PIN required." },
        { status: 400 }
      );
    }

    const user = await User.findOne({ phone: { $regex: `${cleanPhone}$` } });
    // Same message for unknown number and wrong PIN, so numbers can't be probed.
    const invalid = NextResponse.json(
      { success: false, error: "Mobile number or PIN is incorrect.", code: "INVALID_CREDENTIALS" },
      { status: 401 }
    );
    if (!user || user.active === false) return invalid;

    if (user.pinLockedUntil && user.pinLockedUntil.getTime() > Date.now()) {
      const minutes = Math.ceil((user.pinLockedUntil.getTime() - Date.now()) / 60000);
      return NextResponse.json(
        { success: false, error: `Too many wrong PINs. Try again in ${minutes} min or reset your PIN.`, code: "PIN_LOCKED" },
        { status: 429 }
      );
    }

    if (!pinMatches(user.passcodeHash, pin)) {
      const attempts = (user.failedPinAttempts || 0) + 1;
      user.failedPinAttempts = attempts;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        user.pinLockedUntil = new Date(Date.now() + LOCK_MINUTES * 60000);
        user.failedPinAttempts = 0;
        await AuditLog.create({
          actorId: user._id.toString(),
          actorName: user.name,
          actorRole: user.role || "member",
          action: "PIN_LOCKOUT",
          module: "Auth",
          recordId: user._id.toString(),
          description: `App PIN locked for ${LOCK_MINUTES} min after ${MAX_FAILED_ATTEMPTS} wrong attempts`,
        }).catch(() => null);
      }
      await user.save();
      return invalid;
    }

    const token = issueSessionToken(user._id.toString());
    if (!token) {
      return NextResponse.json(
        { success: false, error: "Server session signing is not configured.", code: "SESSION_UNAVAILABLE" },
        { status: 503 }
      );
    }

    user.failedPinAttempts = 0;
    user.pinLockedUntil = undefined;
    user.lastLoginAt = new Date();
    await user.save();

    return NextResponse.json({
      success: true,
      token,
      user: sanitizeUser(user),
      roles: heldRoles(user as any),
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
