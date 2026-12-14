"use client";
import { MoonIcon, SunIcon } from "./Icons";

/** Light / dark switch. Both icons are in the page and CSS shows the right one, so there is no flash. */
export default function ThemeToggle({ className = "" }: { className?: string }) {
  function toggle() {
    const dark = document.documentElement.classList.toggle("dark");
    try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch { /* private mode */ }
  }
  return (
    <button type="button" onClick={toggle} aria-label="Switch light and dark mode" title="Switch light / dark"
      className={`flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-2 hover:text-fg ${className}`}>
      <SunIcon className="hidden h-[18px] w-[18px] dark:block" />
      <MoonIcon className="h-[18px] w-[18px] dark:hidden" />
    </button>
  );
}
