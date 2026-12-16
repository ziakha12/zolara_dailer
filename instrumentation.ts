/** Runs once when the server starts: every few seconds, hand waiting callers to agents who became free */
export async function register() {
    if (process.env.NEXT_RUNTIME !== "nodejs") return;
    const g = globalThis as { __queueTimer?: boolean };
    if (g.__queueTimer) return;
    g.__queueTimer = true;
    const { tickQueue } = await import("./lib/webhook-handlers");
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try { await tickQueue(); } catch (e: any) { console.warn("queue:", e.message); } finally { running = false; }
    }, 4000).unref();
  }
  