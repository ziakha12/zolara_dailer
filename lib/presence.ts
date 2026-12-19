/**
 * An agent is online while their browser is connected AND still reporting in.
 * The softphone sends a heartbeat every 30 s (even in a background tab). If nothing was heard for
 * 150 s the browser was closed or crashed, so the agent is not rung and shows offline.
 */
export const HEARTBEAT_GRACE_MS = 150_000;
export const isOnline = (u?: { presence?: string; lastSeenAt?: Date | null } | null) =>
  u?.presence === "online" && !!u.lastSeenAt && Date.now() - new Date(u.lastSeenAt).getTime() < HEARTBEAT_GRACE_MS;
