/**
 * An agent is online from the moment their browser connects until they log out.
 * There is no timeout: switching tabs or a throttled background tab must not make an agent "offline".
 */
export const isOnline = (u?: { presence?: string } | null) => u?.presence === "online";
