import AdminShell from "@/components/AdminShell";
import { requireRole } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("admin");
  return <AdminShell name={user.name}>{children}</AdminShell>;
}
