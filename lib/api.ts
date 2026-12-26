import { ObjectId } from "mongodb";
import { numbers } from "./db";
import { currentUser, type User } from "./auth";
import { UserError } from "./errors";

/** Agent API routes: login check + JSON errors */
export function agentRoute(fn: (user: User, req: Request) => Promise<unknown>) {
  return async (req: Request) => {
    const user = await currentUser();
    if (!user || user.role !== "agent") return Response.json({ error: "Please log in" }, { status: 401 });
    try {
      return Response.json(await fn(user, req));
    } catch (e: any) {
      if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
      console.error(e);
      return Response.json({ error: "Server error. Please contact your admin." }, { status: 500 });
    }
  };
}

export { UserError };

/** "+1 (555) 123-4567" -> "+15551234567". The country code is required. */
export function e164(input: unknown) {
  const v = String(input ?? "").replace(/[\s\-().]/g, "");
  if (!/^\+[1-9]\d{6,14}$/.test(v)) throw new UserError("Enter the number with its country code, e.g. +15551234567");
  return v;
}

export async function ownNumber(userId: string, number: unknown) {
  // String() is required: otherwise JSON like { "$ne": null } could inject a query
  const row = await numbers().findOne({ number: String(number), agentId: new ObjectId(userId) });
  if (!row) throw new UserError("This number is not assigned to you");
  return row.number;
}
