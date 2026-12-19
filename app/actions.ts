"use server";
import { redirect } from "next/navigation";
import { createSession, currentUser, destroySession, verifyPassword } from "@/lib/auth";
import { logActivity, oid, sessions, users } from "@/lib/db";

const attempts = new Map<string, { n: number; until: number }>();

export async function login(_: string, form: FormData) {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const a = attempts.get(email);
  if (a && a.n >= 5 && a.until > Date.now()) return "Too many attempts. Try again in 15 minutes.";
  const user = await users().findOne({ email, active: true });
  if (!user || !verifyPassword(String(form.get("password") ?? ""), user.passwordHash)) {
    attempts.set(email, { n: a && a.until > Date.now() ? a.n + 1 : 1, until: Date.now() + 15 * 60_000 });
    return "Incorrect email or password";
  }
  attempts.delete(email);
  await createSession(String(user._id), user.sessionVersion);
  await logActivity(user._id, "login");
  redirect(user.role === "admin" ? "/admin/stats" : "/agent");
}

export async function logout() {
  const user = await currentUser();
  await destroySession();
  if (user) {
    if (!(await sessions().countDocuments({ userId: oid(user.id)! }))) await users().updateOne({ _id: oid(user.id)! }, { $set: { presence: "offline" } });
    await logActivity(user.id, "logout");
  }
  redirect("/login");
}
