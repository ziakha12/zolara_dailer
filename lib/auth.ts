import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { oid, users } from "./db";

export type User = {
  id: string; name: string; email: string; role: "admin" | "agent";
  telnyxCredentialId: string | null;
};

const COOKIE = "session";
const MAX_AGE = 60 * 60 * 12;

function sign(data: string) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  return createHmac("sha256", secret).update(data).digest("base64url");
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

export function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  return safeEqual(scryptSync(password, salt, 64).toString("hex"), hash);
}

export async function createSession(userId: string, version: number) {
  const data = `${userId}.${version}.${Math.floor(Date.now() / 1000) + MAX_AGE}`;
  (await cookies()).set(COOKIE, `${data}.${sign(data)}`, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: MAX_AGE,
    secure: process.env.APP_URL?.startsWith("https://") ?? false,
  });
}

export async function destroySession() {
  (await cookies()).delete(COOKIE);
}

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const [id, version, exp, sig] = token.split(".");
  if (!sig || !safeEqual(sig, sign(`${id}.${version}.${exp}`)) || Number(exp) < Date.now() / 1000) return null;
  const _id = oid(id);
  const user = _id && (await users().findOne({ _id, sessionVersion: Number(version), active: true }));
  if (!user) return null;
  return { id: String(user._id), name: user.name, email: user.email, role: user.role, telnyxCredentialId: user.telnyxCredentialId ?? null };
}

export async function requireRole(role: User["role"]) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.role !== role) redirect(user.role === "admin" ? "/admin/stats" : "/agent");
  return user;
}
