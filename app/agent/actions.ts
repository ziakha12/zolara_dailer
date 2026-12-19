"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createSession, hashPassword, offlineIfNoSessions, requireRole, revokeSessions, verifyPassword } from "@/lib/auth";
import { logActivity, oid, sessions, users } from "@/lib/db";

const back = (kind: "ok" | "error", msg: string): never => {
  revalidatePath("/agent", "layout"); // the top bar shows the name
  return redirect(`/agent/profile?${kind}=${encodeURIComponent(msg)}`);
};

async function me() {
  const user = await requireRole("agent");
  const row = await users().findOne({ _id: oid(user.id)! });
  if (!row) redirect("/login");
  return row;
}

export async function changeMyPassword(form: FormData) {
  const row = await me();
  const current = String(form.get("current") ?? "");
  const next = String(form.get("password") ?? "");
  if (!verifyPassword(current, row.passwordHash)) back("error", "Your current password is not correct");
  if (next.length < 8) back("error", "The new password must be at least 8 characters");
  if (next !== String(form.get("confirm") ?? "")) back("error", "The two new passwords do not match");
  const version = row.sessionVersion + 1;
  // other devices are logged out; this browser gets a fresh session
  await users().updateOne({ _id: row._id }, { $set: { passwordHash: hashPassword(next), sessionVersion: version } });
  await revokeSessions(String(row._id));
  await createSession(String(row._id), version);
  await logActivity(row._id, "password_changed");
  back("ok", "Password changed");
}

export async function changeMyEmail(form: FormData) {
  const row = await me();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!verifyPassword(String(form.get("current") ?? ""), row.passwordHash)) back("error", "Your current password is not correct");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back("error", "Enter a valid email address");
  if (email === row.email) back("error", "That is already your email");
  if (await users().findOne({ email })) back("error", "This email is already in use");
  await users().updateOne({ _id: row._id }, { $set: { email } });
  await logActivity(row._id, "email_changed", `${row.email} → ${email}`);
  back("ok", "Email changed");
}

export async function changeMyName(form: FormData) {
  const row = await me();
  const name = String(form.get("name") ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 60) back("error", "Enter a name between 2 and 60 characters");
  await users().updateOne({ _id: row._id }, { $set: { name } });
  await logActivity(row._id, "name_changed", `${row.name} → ${name}`);
  back("ok", "Name changed");
}

/** Log one of my own browsers out (this one included) */
export async function logOutMyDevice(form: FormData) {
  const user = await requireRole("agent");
  const sid = String(form.get("sid") ?? "");
  await sessions().deleteOne({ _id: sid, userId: oid(user.id)! });
  await offlineIfNoSessions(user.id);
  await logActivity(user.id, "device_logged_out");
  redirect(sid === user.sessionId ? "/login" : "/agent/stats?ok=" + encodeURIComponent("Logged out of that device"));
}
