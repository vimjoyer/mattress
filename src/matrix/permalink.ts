const serverOf = (userId: string) => userId.slice(userId.indexOf(":") + 1);

const hostOf = (server: string) => server.replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1");

const routable = (server: string) => {
  const host = hostOf(server);
  return !/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && !host.includes(":");
};

export function viaServers(joined: string[], power: Record<string, number> = {}) {
  const members = joined.filter((userId) => routable(serverOf(userId)));
  const top = members.reduce<string | undefined>(
    (best, userId) => ((power[userId] ?? 0) > (best ? power[best]! : 0) ? userId : best),
    undefined,
  );
  const ranked = [...Map.groupBy(members, serverOf)]
    .sort(([, a], [, b]) => b.length - a.length)
    .map(([server]) => server);
  const first = top && power[top]! >= 50 ? [serverOf(top)] : [];
  return [...new Set([...first, ...ranked])].slice(0, 3);
}

export const viaQuery = (servers: string[]) =>
  servers.length ? `?${servers.map((server) => `via=${encodeURIComponent(server)}`).join("&")}` : "";
