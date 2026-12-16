import { currentUser } from "@/lib/auth";
import { teamStatus } from "@/lib/team";

/** Live team board: any logged-in agent or admin may read it. It only has names, status and timers. */
export async function GET() {
  if (!(await currentUser())) return Response.json({ error: "Please log in" }, { status: 401 });
  return Response.json(await teamStatus(), { headers: { "Cache-Control": "no-store" } });
}
