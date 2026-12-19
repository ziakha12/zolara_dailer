import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { oid, sessions, users } from "./db";

export type User = {
  id: string; name: string; email: string; role: "admin" | "agent";
  telnyxCredentialId: string | null; sessionId: string;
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

/** "Chrome on Windows" from the browser's user agent */
export function deviceName(ua: string) {
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "unknown device";
  return `${browser} on ${os}`;
}

/** Where the request came from. Behind IIS/a proxy this needs the X-Forwarded-For header. */
async function requestInfo() {
  const h = await headers();
  const ip = (h.get("x-forwarded-for")?.split(",")[0] || h.get("x-real-ip") || "unknown").trim().replace(/^::ffff:/, "");
  const userAgent = (h.get("user-agent") ?? "").slice(0, 300);
  return { ip: ip.slice(0, 64), userAgent, device: deviceName(userAgent) };
}

export async function createSession(userId: string, version: number) {
  const sid = randomBytes(16).toString("hex");
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  const now = new Date();
  await sessions().insertOne({ _id: sid, userId: oid(userId)!, ...(await requestInfo()), createdAt: now, lastSeenAt: now, expiresAt: new Date(exp * 1000) });
  const data = `${userId}.${version}.${exp}.${sid}`;
  (await cookies()).set(COOKIE, `${data}.${sign(data)}`, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: MAX_AGE,
    secure: process.env.APP_URL?.startsWith("https://") ?? false,
  });
}

function readCookie(token: string | undefined) {
  if (!token) return null;
  const [id, version, exp, sid, sig] = token.split(".");
  if (!sig || !safeEqual(sig, sign(`${id}.${version}.${exp}.${sid}`)) || Number(exp) < Date.now() / 1000) return null;
  return { id, version: Number(version), sid };
}

export async function destroySession() {
  const c = await cookies();
  const t = readCookie(c.get(COOKIE)?.value);
  if (t) await sessions().deleteOne({ _id: t.sid });
  c.delete(COOKIE);
}

/** Log a user out of every browser (or every one except the given session) */
export async function revokeSessions(userId: string, exceptSid?: string) {
  await sessions().deleteMany({ userId: oid(userId)!, ...(exceptSid ? { _id: { $ne: exceptSid } } : {}) });
}

export async function currentUser(): Promise<User | null> {
  const t = readCookie((await cookies()).get(COOKIE)?.value);
  if (!t) return null;
  const _id = oid(t.id);
  const user = _id && (await users().findOne({ _id, sessionVersion: t.version, active: true }));
  if (!user) return null;
  // the login must still exist: deleting it (log out a device) takes effect on the next request
  const session = await sessions().findOne({ _id: t.sid, userId: _id }, { projection: { lastSeenAt: 1 } });
  if (!session) return null;
  if (Date.now() - session.lastSeenAt.getTime() > 60_000) void sessions().updateOne({ _id: t.sid }, { $set: { lastSeenAt: new Date() } }); // at most once a minute
  return { id: String(user._id), name: user.name, email: user.email, role: user.role, telnyxCredentialId: user.telnyxCredentialId ?? null, sessionId: t.sid };
}

export async function requireRole(role: User["role"]) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.role !== role) redirect(user.role === "admin" ? "/admin/stats" : "/agent");
  return user;
}

/** Mark an agent offline when no browser is logged in for them any more */
export async function offlineIfNoSessions(userId: string) {
  if (!(await sessions().countDocuments({ userId: oid(userId)! }))) await users().updateOne({ _id: oid(userId)! }, { $set: { presence: "offline" } });
}
