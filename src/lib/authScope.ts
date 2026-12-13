import mongoose from "mongoose";
import { User, Family, IUser, IUserResponsibility, ResponsibilityType, SabhaCategoryType } from "@/models";

/** The role the app currently has selected (sent as the X-Active-Role header). */
export type ActiveRole = "admin" | "captain" | "karyakarta" | "dept_head" | "member";
import { initialUsers } from "@/lib/seedData";

export interface ResolvedScope {
  userId: string;
  name: string;
  phone: string;
  memberId?: string;
  familyId?: string;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isKaryakarta: boolean;
  isThalCaptain: boolean;
  isMainCook: boolean;
  isCarOwner: boolean;
  responsibilities: IUserResponsibility[];
  // Allowed Scopes
  allowedZones: string[]; // e.g. ["North Nadiad"] or ["*"] for admin
  allowedSabhaTypes: SabhaCategoryType[]; // e.g. ["Youth Male"] or ["*"]
  allowedDepartments: string[];
  /** Set only for token (role-scoped) callers: the role this scope was built for. */
  activeRole?: ActiveRole;
  /** Every id form of the caller's family (Family _id, familyCode, raw familyId). */
  familyKeys?: string[];
}

/**
 * Safely resolves user from MongoDB by ID, phone, name, email, or seed fallback
 */
export async function findUserByIdentifier(identifier: string | null | undefined): Promise<any> {
  if (!identifier) return null;
  let user = null;
  if (mongoose.Types.ObjectId.isValid(identifier)) {
    user = await User.findById(identifier);
  }
  if (!user) {
    user = await User.findOne({
      $or: [
        { phone: identifier },
        { name: new RegExp(`^${identifier}$`, "i") },
        { email: identifier },
      ],
    });
  }
  if (!user) {
    const seed = initialUsers.find(
      (u: any) =>
        u.id === identifier ||
        (u as any)._id === identifier ||
        u.phone === identifier ||
        u.name.toLowerCase() === identifier.toLowerCase() ||
        u.email === identifier
    );
    if (seed) return seed as any;
  }
  return user;
}

/**
 * Resolves a User's aggregated capabilities, permissions, and database filter scopes.
 */
export function resolveUserScope(user: Partial<IUser> | null): ResolvedScope {
  if (!user) {
    return {
      userId: "",
      name: "Guest",
      phone: "",
      isSuperAdmin: false,
      isAdmin: false,
      isKaryakarta: false,
      isThalCaptain: false,
      isMainCook: false,
      isCarOwner: false,
      responsibilities: [],
      allowedZones: [],
      allowedSabhaTypes: [],
      allowedDepartments: [],
    };
  }

  const responsibilities = (user.responsibilities || []).filter((r) => r.active !== false);

  const isSuperAdmin = responsibilities.some((r) => r.type === "super_admin");
  const isAdmin = isSuperAdmin || responsibilities.some((r) => r.type === "mandir_admin");
  const isKaryakarta = responsibilities.some((r) => r.type === "sabha_karyakarta");
  const isThalCaptain = user.isCaptain || responsibilities.some((r) => r.type === "thal_captain");
  const isMainCook = responsibilities.some((r) => r.type === "main_cook");
  const isCarOwner = responsibilities.some((r) => r.type === "car_owner");

  const allowedZones = new Set<string>();
  const allowedSabhaTypes = new Set<SabhaCategoryType>();
  const allowedDepartments = new Set<string>();

  if (isAdmin) {
    // Admin has global access to all zones and sabhas
    return {
      userId: (user as any)._id?.toString() || (user as any).id || "",
      name: user.name || "Administrator",
      phone: user.phone || "",
      memberId: user.memberId,
      familyId: user.familyId,
      isSuperAdmin,
      isAdmin: true,
      isKaryakarta: true,
      isThalCaptain: true,
      isMainCook: true,
      isCarOwner: true,
      responsibilities,
      allowedZones: ["*"],
      allowedSabhaTypes: ["Youth Male", "Youth Female", "Yuvati", "Family Sabha", "Morning Sabha", "Evening Sabha", "Special Mahotsav", "Bal Sabha"],
      allowedDepartments: ["*"],
    };
  }

  for (const resp of responsibilities) {
    for (const z of scopeZones(resp)) allowedZones.add(z);
    for (const t of scopeSabhaTypes(resp)) allowedSabhaTypes.add(t);
    if (resp.scope?.department) {
      allowedDepartments.add(resp.scope.department);
    }
  }

  return {
    userId: (user as any)._id?.toString() || (user as any).id || "",
    name: user.name || "",
    phone: user.phone || "",
    memberId: user.memberId,
    familyId: user.familyId,
    isSuperAdmin: false,
    isAdmin: false,
    isKaryakarta,
    isThalCaptain,
    isMainCook,
    isCarOwner,
    responsibilities,
    allowedZones: Array.from(allowedZones),
    allowedSabhaTypes: Array.from(allowedSabhaTypes),
    allowedDepartments: Array.from(allowedDepartments),
  };
}

/**
 * Builds a MongoDB query filter for Members based on the user's scope.
 * Youth Male Karyakarta Zone A can only query Youth Male Zone A members.
 */
export function buildMemberScopeFilter(scope: ResolvedScope, additionalQuery: Record<string, any> = {}) {
  if (scope.isAdmin || scope.allowedZones.includes("*")) {
    return additionalQuery;
  }

  const andConditions: any[] = [{ ...additionalQuery }];

  if (scope.isKaryakarta) {
    if (scope.allowedZones.length > 0) {
      andConditions.push({ zone: { $in: scope.allowedZones } });
    }
    if (scope.allowedSabhaTypes.length > 0) {
      andConditions.push({ sabhaCategory: { $in: scope.allowedSabhaTypes } });
    }
  } else {
    // Normal Member / Family Captain can only see their own family members
    if (scope.familyId) {
      andConditions.push({ $or: [{ familyId: scope.familyId }, { familyName: new RegExp(scope.familyId, "i") }] });
    } else if (scope.memberId) {
      andConditions.push({ memberCode: scope.memberId });
    } else {
      andConditions.push({ _id: new mongoose.Types.ObjectId() });
    }
  }

  return andConditions.length === 1 ? andConditions[0] : { $and: andConditions };
}

/**
 * Builds a MongoDB query filter for Sabha/Events based on the user's scope.
 */
export function buildSabhaScopeFilter(scope: ResolvedScope, additionalQuery: Record<string, any> = {}) {
  if (scope.isAdmin || scope.allowedZones.includes("*")) {
    return additionalQuery;
  }

  if (scope.allowedSabhaTypes.length > 0) {
    return {
      ...additionalQuery,
      type: { $in: [...scope.allowedSabhaTypes, "Evening Sabha", "Morning Sabha", "Special Mahotsav", "Family Sabha"] },
    };
  }

  return additionalQuery;
}

/**
 * Builds a MongoDB query filter for Follow-up Cases.
 */
export function buildFollowUpScopeFilter(scope: ResolvedScope, additionalQuery: Record<string, any> = {}) {
  if (scope.isAdmin || scope.allowedZones.includes("*")) {
    return additionalQuery;
  }

  if (scope.isKaryakarta) {
    const filters: any[] = [{ ...additionalQuery }];
    if (scope.allowedZones.length > 0) {
      filters.push({ zone: { $in: scope.allowedZones } });
    }
    return filters.length === 1 ? filters[0] : { $and: filters };
  }

  // Normal members cannot see follow-up records
  return { _id: new mongoose.Types.ObjectId() };
}



// ==========================================
// Role-scoped access (token callers)
// ==========================================

function scopeZones(resp: IUserResponsibility): string[] {
  const out = new Set<string>();
  for (const z of resp.scope?.zones || []) if (z && z.trim()) out.add(z.trim());
  if (resp.scope?.zone && resp.scope.zone.trim()) out.add(resp.scope.zone.trim());
  return Array.from(out);
}

function scopeSabhaTypes(resp: IUserResponsibility): SabhaCategoryType[] {
  const out = new Set<SabhaCategoryType>();
  for (const t of resp.scope?.sabhaTypes || []) if (t) out.add(t);
  if (resp.scope?.sabhaType) out.add(resp.scope.sabhaType);
  return Array.from(out);
}

const ROLE_TYPES: Record<ActiveRole, ResponsibilityType[]> = {
  admin: ["super_admin", "mandir_admin"],
  captain: ["thal_captain"],
  karyakarta: ["sabha_karyakarta"],
  dept_head: ["main_cook"],
  member: [],
};

/** Roles the user actually holds (active responsibilities only). */
export function heldRoles(user: Partial<IUser> | null): ActiveRole[] {
  if (!user || (user as any).active === false) return [];
  const active = (user.responsibilities || []).filter((r) => r.active !== false);
  const held: ActiveRole[] = [];
  for (const role of ["admin", "captain", "karyakarta", "dept_head"] as ActiveRole[]) {
    if (active.some((r) => ROLE_TYPES[role].includes(r.type))) held.push(role);
  }
  held.push("member");
  return held;
}

/**
 * Builds a scope from ONLY [requested] role. Roles are independent: an Admin
 * who switches to the Captain view gets the captain's single-family scope.
 * A role the user does not hold degrades to the plain member scope.
 */
export function resolveRoleScope(user: Partial<IUser> | null, requested: ActiveRole | null): ResolvedScope {
  const base = resolveUserScope(null);
  if (!user) return { ...base, activeRole: "member" };

  const held = heldRoles(user);
  const role: ActiveRole = requested && held.includes(requested) ? requested : "member";
  const active = (user.responsibilities || []).filter((r) => r.active !== false);
  const roleResps = active.filter((r) => ROLE_TYPES[role].includes(r.type));

  const identity = {
    userId: (user as any)._id?.toString() || (user as any).id || "",
    name: user.name || "",
    phone: user.phone || "",
    memberId: user.memberId,
    familyId: user.familyId,
    responsibilities: active,
    activeRole: role,
  };

  if (role === "admin") {
    return {
      ...resolveUserScope(user),
      ...identity,
      isSuperAdmin: active.some((r) => r.type === "super_admin"),
    };
  }

  if (role === "captain") {
    const familyId = roleResps.map((r) => r.scope?.familyId).find((f) => f && f.trim()) || user.familyId;
    return { ...base, ...identity, familyId, isThalCaptain: true };
  }

  if (role === "karyakarta") {
    const zones = new Set<string>();
    const types = new Set<SabhaCategoryType>();
    for (const r of roleResps) {
      scopeZones(r).forEach((z) => zones.add(z));
      scopeSabhaTypes(r).forEach((t) => types.add(t));
    }
    return {
      ...base,
      ...identity,
      isKaryakarta: true,
      allowedZones: Array.from(zones),
      allowedSabhaTypes: Array.from(types),
    };
  }

  if (role === "dept_head") {
    const depts = roleResps.map((r) => r.scope?.department).filter((d): d is string => !!d);
    return { ...base, ...identity, isMainCook: true, allowedDepartments: depts };
  }

  return { ...base, ...identity };
}

/**
 * Fills scope.familyKeys with every id form of the caller's family, because
 * ThalSchedule.assignedFamilyId stores the Family _id while User.familyId may
 * hold the _id, the familyCode, or a placeholder like "FAM-IND-01".
 */
export async function attachFamilyKeys(scope: ResolvedScope): Promise<ResolvedScope> {
  const raw = (scope.familyId || "").trim();
  if (!raw) return { ...scope, familyKeys: [] };
  const keys = new Set<string>([raw]);
  const or: any[] = [{ familyCode: raw }];
  if (mongoose.Types.ObjectId.isValid(raw)) or.push({ _id: raw });
  const family = await Family.findOne({ $or: or }).lean<any>();
  if (family) {
    keys.add(family._id.toString());
    if (family.familyCode) keys.add(family.familyCode);
  }
  return { ...scope, familyKeys: Array.from(keys) };
}

/** A filter that matches no document. */
export const MATCH_NOTHING = { _id: { $in: [] as any[] } };

export function isGlobalScope(scope: ResolvedScope): boolean {
  return scope.isAdmin || scope.allowedZones.includes("*");
}

/** Member filter for a token caller's active role. */
export function buildRoleMemberFilter(scope: ResolvedScope, additional: Record<string, any> = {}) {
  if (isGlobalScope(scope)) return additional;
  if (scope.activeRole === "karyakarta") {
    if (scope.allowedZones.length === 0) return MATCH_NOTHING;
    const and: any[] = [additional, { zone: { $in: scope.allowedZones } }];
    if (scope.allowedSabhaTypes.length > 0) and.push({ sabhaCategory: { $in: scope.allowedSabhaTypes } });
    return { $and: and };
  }
  const keys = scope.familyKeys || [];
  if (keys.length > 0) return { $and: [additional, { familyId: { $in: keys } }] };
  if (scope.memberId) return { $and: [additional, { memberCode: scope.memberId }] };
  return MATCH_NOTHING;
}

/** Family filter for a token caller's active role. */
export function buildRoleFamilyFilter(scope: ResolvedScope, additional: Record<string, any> = {}) {
  if (isGlobalScope(scope)) return additional;
  if (scope.activeRole === "karyakarta") {
    if (scope.allowedZones.length === 0) return MATCH_NOTHING;
    return { $and: [additional, { zone: { $in: scope.allowedZones } }] };
  }
  const keys = scope.familyKeys || [];
  const ids = keys.filter((k) => mongoose.Types.ObjectId.isValid(k));
  if (keys.length === 0) return MATCH_NOTHING;
  return { $and: [additional, { $or: [{ _id: { $in: ids } }, { familyCode: { $in: keys } }] }] };
}

/** ThalSchedule filter: admins see the whole rota, everyone else only their own family's turns. */
export function buildRoleThalFilter(scope: ResolvedScope, additional: Record<string, any> = {}) {
  if (isGlobalScope(scope)) return additional;
  const keys = scope.familyKeys || [];
  if (keys.length === 0) return MATCH_NOTHING;
  return { $and: [additional, { assignedFamilyId: { $in: keys } }] };
}

/** ThalSwapRequest filter: swaps the caller's family requested or is the target of. */
export function buildRoleSwapFilter(scope: ResolvedScope, additional: Record<string, any> = {}) {
  if (isGlobalScope(scope)) return additional;
  const keys = scope.familyKeys || [];
  if (keys.length === 0) return MATCH_NOTHING;
  return {
    $and: [additional, { $or: [{ requestingFamilyId: { $in: keys } }, { targetFamilyId: { $in: keys } }] }],
  };
}

/**
 * Sabha filter. Karyakartas see sabhas of their sabha types (all types if none
 * set) that are mandir-wide (no zone) or in one of their zones. Captains and
 * devotees see the public schedule.
 */
export function buildRoleSabhaFilter(scope: ResolvedScope, additional: Record<string, any> = {}) {
  if (isGlobalScope(scope) || scope.activeRole !== "karyakarta") return additional;
  const and: any[] = [
    additional,
    { $or: [{ zone: { $exists: false } }, { zone: "" }, { zone: null }, { zone: { $in: scope.allowedZones } }] },
  ];
  if (scope.allowedSabhaTypes.length > 0) and.push({ type: { $in: scope.allowedSabhaTypes } });
  return { $and: and };
}

/** Follow-up filter: karyakartas see their zones; captains and members see none. */
export function buildRoleFollowUpFilter(scope: ResolvedScope, additional: Record<string, any> = {}) {
  if (isGlobalScope(scope)) return additional;
  if (scope.activeRole === "karyakarta" && scope.allowedZones.length > 0) {
    return { $and: [additional, { zone: { $in: scope.allowedZones } }] };
  }
  return MATCH_NOTHING;
}

/** True when a token caller in karyakarta scope may act on [member]. */
export function karyakartaCoversMember(scope: ResolvedScope, member: { zone?: string; sabhaCategory?: string }): boolean {
  if (isGlobalScope(scope)) return true;
  if (scope.activeRole !== "karyakarta") return false;
  if (!member.zone || !scope.allowedZones.includes(member.zone)) return false;
  if (scope.allowedSabhaTypes.length === 0) return true;
  return !!member.sabhaCategory && scope.allowedSabhaTypes.includes(member.sabhaCategory as SabhaCategoryType);
}
