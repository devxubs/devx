import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "./prisma";

/**
 * JWT signing secret resolution (SEC-03 fix).
 *
 * - Production: JWT_SECRET MUST be configured. If it is missing, token
 *   signing/verification fails securely instead of falling back to a
 *   hard-coded secret committed to source control.
 * - Development (NODE_ENV !== "production"): if JWT_SECRET is unset, an
 *   ephemeral per-process secret is generated so local development keeps
 *   working. Tokens are invalidated on every server restart and a warning
 *   is printed. No usable secret exists in the codebase.
 */
let ephemeralSecret: string | null = null;

function getJwtSecret(): string {
   const configured = process.env.JWT_SECRET;
   if (configured && configured.length > 0) {
      return configured;
   }

   if (process.env.NODE_ENV === "production") {
      throw new Error(
         "JWT_SECRET environment variable is not set. Refusing to sign or verify tokens with an insecure fallback.",
      );
   }

   if (!ephemeralSecret) {
      ephemeralSecret = crypto.randomBytes(48).toString("hex");
      console.warn(
         "[auth] JWT_SECRET is not set — using an ephemeral development secret. Sessions will not survive restarts. Set JWT_SECRET in .env for persistent sessions.",
      );
   }
   return ephemeralSecret;
}

export interface SessionUser {
   id: string;
   name?: string | null;
   email: string;
   role?: string | null;
   /** Session revocation version (Phase D1) — the JWT `tv`
    * claim, mirrored from User.tokenVersion at issuance.
    * Absent on tokens issued before D1; every reader treats a
    * missing claim as version 0 (see tokenVersionMatches). */
   tv?: number;
   /** Token purpose (Phase E5): "session" on tokens issued from
    * E5 onward. ABSENT on pre-E5 tokens, which remain valid
    * session tokens (see verifyToken). Challenge tokens carry
    * "2fa-challenge" and are never valid here. */
   purpose?: string;
}

/**
 * Hash password securely with bcrypt
 */
export async function hashPassword(password: string): Promise<string> {
   return bcrypt.hash(password, 12);
}

/**
 * Verify password against bcrypt hash
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
   return bcrypt.compare(password, hash);
}

/**
 * Precomputed bcrypt hash (cost 12, the same as real password
 * hashes) of a random throwaway string, generated once and
 * stored here as a constant — never generated per request
 * (Phase E2, L1). The login route compares the supplied
 * password against this dummy when the account does not exist
 * (or has no password), so the unknown-account path performs
 * the same bcrypt work as the wrong-password path and response
 * timing does not reveal whether an account exists. The
 * comparison result is always discarded — that branch returns
 * the generic 401 regardless — and knowing the dummy's
 * plaintext would gain an attacker nothing.
 */
export const DUMMY_PASSWORD_HASH =
   "$2b$12$Z84JvIdC9fv0lNVU9Ny.ZOO7j3REnBseFOFCNh96kCmAwcBt3QP.q";

export const MIN_PASSWORD_LENGTH = 12;

/**
 * The single password policy (Phase C2): every place a password is
 * SET — registration, admin user create/update, and the
 * change-password flow — validates through here so the rules can't
 * drift apart again (they previously sat at three separate
 * length-6 checks). Existing passwords are never re-validated:
 * sign-in only verifies against the stored hash, so raising the
 * floor never locks anyone out; the policy bites the next time a
 * password is set. Returns a human-readable error, or null when
 * the password is acceptable.
 */
export function validatePassword(password: unknown): string | null {
   if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
      return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
   }
   return null;
}

/**
 * Issue a signed JWT token
 */
export function signToken(user: SessionUser): string {
   return jwt.sign(
      {
         id: user.id,
         email: user.email,
         name: user.name,
         role: user.role,
         // Phase D1: always write the claim (0 when the caller
         // has no version), so tokens issued from now on carry
         // their revocation version explicitly.
         tv: user.tv ?? 0,
         // Phase E5: session tokens declare their purpose.
         // Pre-E5 tokens have no purpose claim and stay valid
         // (verifyToken accepts an absent purpose).
         purpose: "session",
      },
      getJwtSecret(),
      // P4-13: pin the algorithm explicitly (the edge verifier in
      // middleware already pins HS256; the Node side now matches
      // instead of relying on library defaults).
      { expiresIn: "7d", algorithm: "HS256" },
   );
}

/**
 * Verify and decode JWT token
 */
export function verifyToken(token: string): SessionUser | null {
   try {
      const decoded = jwt.verify(token, getJwtSecret(), {
         algorithms: ["HS256"],
      }) as SessionUser;
      // Phase E5: a token carrying any purpose other than
      // "session" (e.g. a 2FA challenge token) is NOT a session
      // token. An ABSENT purpose is a pre-E5 legacy token and
      // remains valid until its natural expiry or a
      // tokenVersion bump — the rollout logs nobody out.
      if (decoded.purpose !== undefined && decoded.purpose !== "session") {
         return null;
      }
      return decoded;
   } catch {
      return null;
   }
}

/**
 * Phase E5: issue a 2FA challenge token after the password step.
 * Deliberately minimal claims (subject + purpose + jti), a
 * 5-minute life, and NEVER set as the session cookie — the
 * client holds it in memory for the single challenge call. Its
 * database counterpart (TwoFactorChallenge, keyed by the
 * SHA-256 of the jti) is what makes it single-use.
 */
export function signChallengeToken(userId: string, jti: string): string {
   return jwt.sign(
      { sub: userId, purpose: "2fa-challenge", jti },
      getJwtSecret(),
      { expiresIn: "5m", algorithm: "HS256" },
   );
}

/**
 * Verify a challenge token. Requires the challenge purpose, a
 * string subject, and a string jti — a session token (legacy or
 * new) presented here is rejected, and vice versa (verifyToken).
 */
export function verifyChallengeToken(
   token: unknown,
): { userId: string; jti: string } | null {
   if (typeof token !== "string" || !token) return null;
   try {
      const decoded = jwt.verify(token, getJwtSecret(), {
         algorithms: ["HS256"],
      }) as { sub?: unknown; purpose?: unknown; jti?: unknown };
      if (decoded.purpose !== "2fa-challenge") return null;
      if (typeof decoded.sub !== "string" || !decoded.sub) return null;
      if (typeof decoded.jti !== "string" || !decoded.jti) return null;
      return { userId: decoded.sub, jti: decoded.jti };
   } catch {
      return null;
   }
}

/**
 * Session revocation check (Phase D1): does the version a token
 * CLAIMS still equal the account's CURRENT User.tokenVersion?
 * A missing or malformed claim counts as version 0 — that is
 * what makes pre-D1 tokens (which carry no `tv` claim at all)
 * keep working while every existing account is still at
 * version 0, and start failing the moment the account's version
 * is first bumped by a password change or admin reset.
 */
export function tokenVersionMatches(
   sessionTv: unknown,
   currentVersion: number,
): boolean {
   const claimed =
      typeof sessionTv === "number" && Number.isFinite(sessionTv)
         ? sessionTv
         : 0;
   return claimed === currentVersion;
}

/**
 * Extract authenticated user session from NextRequest (via cookie or Bearer header)
 */
export function getSessionUser(request: NextRequest): SessionUser | null {
   // 1. Check Bearer Authorization header
   const authHeader = request.headers.get("authorization");
   if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.substring(7);
      return verifyToken(token);
   }

   // 2. Check devx_token cookie
   const cookieToken = request.cookies.get("devx_token")?.value;
   if (cookieToken) {
      return verifyToken(cookieToken);
   }

   return null;
}

// ─────────────────────────────────────────────
// RBAC — server-side role / permission enforcement (SEC-01 fix)
//
// Role.permissions is stored as a flat JSON map of permission keys to
// booleans. Two shapes exist in the wild:
//   - Seed roles:   { all: true, orders: true, users: true, ... }
//   - UI-saved:     { user_view_user: true, user_create: true, ... }
//     (keys are "<category>_<permission>" lower-cased, spaces → "_")
// permissionMatches() accepts both shapes, plus an array of
// { name, allow } entries, so enforcement works with existing data.
// ─────────────────────────────────────────────

export type PermissionMap = Record<string, boolean>;

export function normalizePermissions(raw: unknown): PermissionMap {
   const out: PermissionMap = {};
   if (!raw) return out;

   if (Array.isArray(raw)) {
      for (const entry of raw as any[]) {
         if (entry && typeof entry === "object") {
            const key = String(entry.key || entry.name || "")
               .trim()
               .toLowerCase()
               .replace(/\s+/g, "_");
            if (key) out[key] = entry.allow !== false && entry.value !== false;
         } else if (typeof entry === "string") {
            out[entry.trim().toLowerCase().replace(/\s+/g, "_")] = true;
         }
      }
      return out;
   }

   if (typeof raw === "object") {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
         out[k.trim().toLowerCase().replace(/\s+/g, "_")] = v === true || v === "true";
      }
   }
   return out;
}

/**
 * True when the permission map grants any of the candidate keys.
 * The `all` key (seeded System Admin) grants everything.
 */
export function permissionMatches(
   permissions: PermissionMap | null | undefined,
   candidates: string[],
): boolean {
   if (!permissions) return false;
   if (permissions["all"] === true) return true;
   return candidates.some(
      (c) => permissions[c.trim().toLowerCase().replace(/\s+/g, "_")] === true,
   );
}

export interface AuthContext {
   session: SessionUser;
   userId: string;
   email: string;
   roleName: string | null;
   permissions: PermissionMap;
   isAdmin: boolean;
   hasPermission: (candidates: string[]) => boolean;
}

/**
 * Load the full authorization context for the request's session:
 * the live user record + role + permissions from the database.
 * Returns null when there is no valid session, the user no longer
 * exists, or the account is not ACTIVE (suspended/inactive accounts
 * lose privileged access immediately, even with an unexpired token).
 */
export async function getAuthContext(
   request: NextRequest,
): Promise<AuthContext | null> {
   const session = getSessionUser(request);
   if (!session) return null;

   const user = await prisma.user.findUnique({
      where: { id: session.id },
      include: { role: true },
   });
   if (!user) return null;
   if (user.status !== "ACTIVE") return null;
   // Phase D1: session revocation — a token whose claimed
   // version no longer matches the account's current version
   // was invalidated by a password change / admin reset. The
   // user row is already loaded, so this costs no extra query;
   // because every DB-backed gate funnels through here, this
   // one comparison covers the whole gated API surface.
   if (!tokenVersionMatches(session.tv, user.tokenVersion)) return null;

   const permissions = normalizePermissions(user.role?.permissions);
   const roleName = user.role?.name || null;
   const isAdmin = roleName === "System Admin" || permissions["all"] === true;

   return {
      session,
      userId: user.id,
      email: user.email,
      roleName,
      permissions,
      isAdmin,
      hasPermission: (candidates: string[]) =>
         isAdmin || permissionMatches(permissions, candidates),
   };
}

/**
 * Guard for endpoints that need a signed-in user whose account is
 * still valid (S-2/S-4 Phase 1 fix). Unlike the bare getSessionUser()
 * token check, this verifies against the database via getAuthContext()
 * that the user still exists and is ACTIVE — so a suspended, inactive
 * or deleted account's unexpired token stops working immediately, and
 * role/permission changes apply on the next request. Returns the
 * AuthContext on success, or a ready-to-return NextResponse (401 when
 * there is no session, 403 when the account is no longer active) —
 * check with `instanceof NextResponse`, same contract as requireAdmin().
 */
export async function requireActiveSession(
   request: NextRequest,
): Promise<AuthContext | NextResponse> {
   const session = getSessionUser(request);
   if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
   }
   const ctx = await getAuthContext(request);
   if (!ctx) {
      const user = await prisma.user.findUnique({
         where: { id: session.id },
         select: { status: true },
      });
      const isSuspended = user?.status === "SUSPENDED";
      const response = NextResponse.json(
         {
            error: isSuspended
               ? "Account suspended. Contact administrator."
               : "Forbidden: account is not active",
            code: isSuspended ? "ACCOUNT_SUSPENDED" : "ACCOUNT_INACTIVE",
         },
         { status: 403 },
      );
      response.cookies.set("devx_token", "", {
         httpOnly: true,
         expires: new Date(0),
         path: "/",
      });
      return response;
   }
   return ctx;
}

/**
 * Guard for administrator-only endpoints (user/role management,
 * settings, recycle bin mutations, system export, ...).
 * Returns the AuthContext on success, or a ready-to-return
 * NextResponse (401/403) on failure — check with `instanceof NextResponse`.
 */
export async function requireAdmin(
   request: NextRequest,
): Promise<AuthContext | NextResponse> {
   const session = getSessionUser(request);
   if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
   }
   const ctx = await getAuthContext(request);
   if (!ctx) {
      const user = await prisma.user.findUnique({
         where: { id: session.id },
         select: { status: true },
      });
      const isSuspended = user?.status === "SUSPENDED";
      const response = NextResponse.json(
         {
            error: isSuspended
               ? "Account suspended. Contact administrator."
               : "Forbidden: account is not active",
            code: isSuspended ? "ACCOUNT_SUSPENDED" : "ACCOUNT_INACTIVE",
         },
         { status: 403 },
      );
      response.cookies.set("devx_token", "", {
         httpOnly: true,
         expires: new Date(0),
         path: "/",
      });
      return response;
   }
   if (!ctx.isAdmin) {
      return NextResponse.json(
         { error: "Forbidden: administrator access required" },
         { status: 403 },
      );
   }
   return ctx;
}

/**
 * Guard for endpoints restricted to admins or to roles holding one of
 * the given permission keys. Same return contract as requireAdmin().
 */
export async function requirePermission(
   request: NextRequest,
   candidates: string[],
): Promise<AuthContext | NextResponse> {
   const session = getSessionUser(request);
   if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
   }
   const ctx = await getAuthContext(request);
   if (!ctx) {
      const user = await prisma.user.findUnique({
         where: { id: session.id },
         select: { status: true },
      });
      const isSuspended = user?.status === "SUSPENDED";
      const response = NextResponse.json(
         {
            error: isSuspended
               ? "Account suspended. Contact administrator."
               : "Forbidden: account is not active",
            code: isSuspended ? "ACCOUNT_SUSPENDED" : "ACCOUNT_INACTIVE",
         },
         { status: 403 },
      );
      response.cookies.set("devx_token", "", {
         httpOnly: true,
         expires: new Date(0),
         path: "/",
      });
      return response;
   }
   if (!ctx.hasPermission(candidates)) {
      return NextResponse.json(
         { error: "Forbidden: insufficient permissions" },
         { status: 403 },
      );
   }
   return ctx;
}
