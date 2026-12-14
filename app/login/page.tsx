"use client";
import { useActionState } from "react";
import { login } from "@/app/actions";
import ThemeToggle from "@/components/ThemeToggle";
import {  button, input } from "@/components/ui";
import Image from "next/image";
import Logo from '@/public/logo.png'

export default function Login() {
  const [error, action, pending] = useActionState(login, "");
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-gradient-to-br from-accent via-[#4a2fd1] to-[#0f1b4d] p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-white/10 blur-3xl" />
        <div className="absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-chart-2/30 blur-3xl " />
        <span className="relative flex items-center gap-3 text-xl  font-bold w-fit bg-white p-1 rounded-2xl tracking-tight"><Image src={Logo} width={100} height={100} alt="Zolora_logo"/></span>
        <div className="relative max-w-md">
          <h2 className="text-4xl font-bold leading-tight tracking-tight">Every call and message, in one place.</h2>
          <p className="mt-4 text-white/75">Call from the browser, record every conversation and see how each agent is doing.</p>
        </div>
        <p className="relative text-sm text-white/60">Calls are recorded for quality and training.</p>
      </section>
      <section className="relative flex items-center justify-center p-6">
        <div className="absolute right-4 top-4"><ThemeToggle /></div>
        <form action={action} className="flex w-full max-w-sm flex-col gap-4">
          <span className="mb-2 flex items-center gap-3 text-xl font-bold tracking-tight lg:hidden"></span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Welcome back</h1>
            <p className="mt-1 text-sm text-muted">Log in to continue.</p>
          </div>
          <label className="flex flex-col gap-1.5 text-sm font-medium">Email
            <input name="email" type="email" required autoComplete="username" placeholder="you@company.com" className={`${input} py-2.5`} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">Password
            <input name="password" type="password" required autoComplete="current-password" placeholder="Your password" className={`${input} py-2.5`} />
          </label>
          {error && <p role="alert" className="rounded-xl bg-bad p-3 text-sm text-bad-fg">{error}</p>}
          <button disabled={pending} className={`${button} py-2.5`}>{pending ? "Logging in..." : "Log in"}</button>
        </form>
      </section>
    </main>
  );
}
