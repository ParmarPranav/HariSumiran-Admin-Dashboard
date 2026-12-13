import crypto from "crypto";
import { NextResponse } from "next/server";
import { User } from "@/models";
import {
  ActiveRole,
  ResolvedScope,
  attachFamilyKeys,
  findUserByIdentifier,
  resolveRoleScope,
  resolveUserScope,
} from "@/lib/authScope";

/**
 * Signed session tokens for the mobile app.
 *
 * Format: `hs1.<base64url(payload)>.<base64url(hmac-sha256)>`
 * The `hs1.` prefix lets us tell our tokens apart from the legacy
 * `jwt_token_<timestamp>` strings older app builds still send: those are
 * treated as "no token" (legacy mode) instead of being rejected.
 */
const TOKEN_PREFIX = "hs1.";
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

interface TokenPayload {
  sub: string; // User _id
  iat: number;
  exp: number;
}

function getSecret(): string | null {
  const secret = process.env.AUTH_TOKEN_SECRET;
  if (!secret || secret.length < 32) return null;
  return secret;
}

/** True when STRICT_AUTH=true: requests without a valid token are refused. */
export function isStrictAuth(): boolean {
  return process.env.STRICT_AUTH === "true";
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(data: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

/** Issues a token for [userId], or null if AUTH_TOKEN_SECRET is not configured. */
export function issueSessionToken(userId: string): string | null {
  const secret = getSecret();
  if (!secret) {
    console.warn("[session] AUTH_TOKEN_SECRET missing or shorter than 32 chars: no session token issued.");
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  const payload: TokenPayload = { sub: userId, iat: now, exp: now + TOKEN_TTL_SECONDS };
  const body = b64url(JSON.stringify(payload));
  return `${TOKEN_PREFIX}${body}.${sign(body, secret)}`;
}

/** Returns the user id inside a valid, unexpired token, else null. */
export function verifySessionToken(token: string): string | null {
  const secret = getSecret();
  if (!secret || !token.startsWith(TOKEN_PREFIX)) return null;
  const [body, signature] = token.slice(TOKEN_PREFIX.length).split(".");
  if (!body || !signature) return null;

  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as TokenPayload;
    if (!payload.sub || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload.sub;
  } catch {
    return null;
  }
}

function readBearer(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header || !header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

function readActiveRole(req: Request): ActiveRole | null {
  const raw = (req.headers.get("x-active-role") || "").trim().toLowerCase();
  switch (raw) {
    case "admin":
    case "captain":
    case "karyakarta":
    case "dept_head":
    case "member":
      return raw;
    default:
      return null;
  }
}

export interface Caller {
  /** "token": verified app session, data is filtered by the selected role.
   *  "legacy": no token (web panel / older app builds), previous behaviour. */
  mode: "token" | "legacy";
  user: any | null;
  scope: ResolvedScope;
}

export type CallerResult = { ok: true; caller: Caller } | { ok: false; response: NextResponse };

export function unauthorized(message = "Session expired. Please unlock the app again.") {
  return NextResponse.json({ success: false, error: message, code: "UNAUTHORIZED" }, { status: 401 });
}

export function forbidden(message = "Your current role does not have access to this record.") {
  return NextResponse.json({ success: false, error: message, code: "FORBIDDEN" }, { status: 403 });
}

/**
 * Identifies who is calling.
 *
 * - A valid `hs1.` bearer token wins: the user is loaded from MongoDB and the
 *   scope is built from ONLY the role named in the `X-Active-Role` header.
 * - An `hs1.` token that fails verification is refused (401).
 * - Anything else is legacy mode: refused when STRICT_AUTH=true, otherwise
 *   resolved the old way from [legacyIdentifier] (e.g. `?userId=`).
 */
export async function getCaller(req: Request, legacyIdentifier?: string | null): Promise<CallerResult> {
  const bearer = readBearer(req);

  if (bearer && bearer.startsWith(TOKEN_PREFIX)) {
    const userId = verifySessionToken(bearer);
    if (!userId) return { ok: false, response: unauthorized() };

    const user = await User.findById(userId);
    if (!user || user.active === false) {
      return { ok: false, response: unauthorized("This account is no longer active.") };
    }
    const scope = await attachFamilyKeys(resolveRoleScope(user as any, readActiveRole(req)));
    return { ok: true, caller: { mode: "token", user, scope } };
  }

  if (isStrictAuth()) return { ok: false, response: unauthorized("Please unlock the app to continue.") };

  const identifier = legacyIdentifier || (bearer && !bearer.startsWith("jwt_token_") ? bearer : null);
  const user = await findUserByIdentifier(identifier);
  return { ok: true, caller: { mode: "legacy", user, scope: resolveUserScope(user as any) } };
}

/** Removes secrets from a User document before it is sent to a client. */
export function sanitizeUser(user: any): any {
  if (!user) return user;
  const plain = typeof user.toObject === "function" ? user.toObject() : { ...user };
  delete plain.passcodeHash;
  delete plain.password;
  delete plain.pin;
  delete plain.deviceTokens;
  delete plain.biometricCredentialId;
  return plain;
}

/**
 * Guards a Thal swap decision for token callers.
 * "target": only the captain of the swap's target family (or an admin).
 * "admin": only an admin.
 * Legacy callers keep the previous unrestricted behaviour.
 */
export function swapDecisionDenied(
  caller: Caller,
  swap: { targetFamilyId?: string },
  kind: "target" | "admin"
): NextResponse | null {
  if (caller.mode !== "token" || caller.scope.isAdmin) return null;
  if (kind === "admin") return forbidden("Only Mandir Admins can approve or override Thal swaps.");
  const keys = caller.scope.familyKeys || [];
  if (caller.scope.activeRole === "captain" && swap.targetFamilyId && keys.includes(swap.targetFamilyId)) {
    return null;
  }
  return forbidden("Only the target family's captain can respond to this swap.");
}
