"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { logout } from "@/app/actions";
import Logo from '@/public/logo.png'
import {
  ChatIcon, CloseIcon, DashboardIcon, HashIcon, ListIcon, LogoutIcon, MenuIcon, PulseIcon, ShieldIcon, UsersIcon, WaveIcon,
} from "./Icons";
import ThemeToggle from "./ThemeToggle";
import Image from "next/image";

const GROUPS: { title: string; items: [string, string, (p: { className?: string }) => React.ReactNode][] }[] = [
  { title: "Overview", items: [["/admin/stats", "Dashboard", DashboardIcon]] },
  { title: "Calls & messages", items: [
    ["/admin/recordings", "Recordings", WaveIcon], ["/admin/logs", "Call Logs", ListIcon], ["/admin/messages", "Messages", ChatIcon],
  ] },
  { title: "Manage", items: [["/admin/agents", "Agents", UsersIcon], ["/admin/numbers", "Numbers", HashIcon], ["/admin/dispositions", "Call outcomes", ListIcon], ["/admin/contacts", "Transfer contacts", UsersIcon]] },
  { title: "System", items: [["/admin/activity", "Activity", PulseIcon], ["/admin/check", "Telnyx Check", ShieldIcon]] },
];

const ALL = GROUPS.flatMap((g) => g.items);

/** Admin dashboard frame: sidebar on desktop, slide-in menu on mobile, top bar with theme switch */
export default function AdminShell({ name, children }: { name: string; children: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const current = ALL.find(([href]) => path.startsWith(href))?.[1] ?? "Admin";

  const sidebar = (
    <div className="flex h-full flex-col gap-6 p-4">
      <div className="flex items-center gap-3 px-2 pt-1">
        <div className="bg-white p-2 rounded-2xl">
          <Image src={Logo} alt="logo" width={100} height={100}/>
        </div>
        <div className="leading-tight">
          <p className="text-xs text-muted">Admin console</p>
        </div>
        <button className="ml-auto rounded-lg p-1.5 text-muted hover:bg-surface-2 md:hidden" aria-label="Close menu" onClick={() => setOpen(false)}>
          <CloseIcon className="h-5 w-5" />
        </button>
      </div>
      <nav className="flex flex-1 flex-col gap-5 overflow-y-auto">
        {GROUPS.map((g) => (
          <div key={g.title}>
            <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-faint">{g.title}</p>
            <div className="flex flex-col gap-0.5">
              {g.items.map(([href, label, Icon]) => {
                const on = path.startsWith(href);
                return (
                  <Link key={href} href={href} aria-current={on ? "page" : undefined}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${on ? "bg-accent text-white shadow-md shadow-accent/25" : "text-muted hover:bg-surface-2 hover:text-fg"}`}>
                    <Icon className="h-[18px] w-[18px]" />{label}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
      <form action={logout} className="rounded-2xl border border-line bg-surface-2 p-3">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent-text">{name.slice(0, 1).toUpperCase()}</span>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-semibold">{name}</p>
            <p className="text-xs text-muted">Administrator</p>
          </div>
          <button aria-label="Logout" title="Logout" className="rounded-lg p-2 text-muted transition hover:bg-surface hover:text-fg">
            <LogoutIcon className="h-[18px] w-[18px]" />
          </button>
        </div>
      </form>
    </div>
  );

  return (
    <div className="min-h-screen md:pl-64">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-line bg-surface md:block">{sidebar}</aside>

      {open && <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm md:hidden" onClick={() => setOpen(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] border-r border-line bg-surface shadow-2xl transition-transform duration-200 md:hidden ${open ? "translate-x-0" : "-translate-x-full"}`}>
        {sidebar}
      </aside>

      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-bg/85 px-4 py-3 backdrop-blur md:px-8">
        <button className="rounded-xl border border-line bg-surface p-2 text-muted md:hidden" aria-label="Open menu" onClick={() => setOpen(true)}>
          <MenuIcon className="h-5 w-5" />
        </button>
        <p className="text-sm font-medium text-muted">Admin <span className="mx-1 text-faint">/</span> <span className="text-fg">{current}</span></p>
        <div className="ml-auto"><ThemeToggle /></div>
      </header>
      <main className="mx-auto max-w-[1400px] p-4 md:p-8">{children}</main>
    </div>
  );
}
