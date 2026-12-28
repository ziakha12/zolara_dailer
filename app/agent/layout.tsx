import Disposition from "@/components/Disposition";
import Nav from "@/components/Nav";
import Softphone from "@/components/Softphone";
import { requireRole } from "@/lib/auth";
import { numbersOf } from "@/lib/db";

/** The dialer lives in the layout so changing pages does not drop a call */
export default async function AgentLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("agent");
  const numbers = await numbersOf(user.id);
  return (
    <>
      <Nav name={user.name} links={[["/agent", "Dialpad"], ["/agent/messages", "Messages"], ["/agent/stats", "My stats"], ["/agent/profile", "Profile"]]} />
      <main className="mx-auto grid max-w-7xl items-start gap-4 p-4 md:grid-cols-[360px_1fr]">
        <Softphone numbers={numbers} />
        <Disposition />
        <div className="min-w-0">{children}</div>
      </main>
    </>
  );
}
