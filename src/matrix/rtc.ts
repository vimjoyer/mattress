import type { RawEvent } from "./types.ts";

export const callMemberType = "org.matrix.msc3401.call.member";
export const callRoomType = "org.matrix.msc3417.call";

const defaultExpiry = 4 * 60 * 60 * 1000;

type Membership = { userId: string; since: number; expires: number };

const roomCall = (content: Record<string, any>) =>
  content.application === "m.call" && !content.call_id && (content.scope ?? "m.room") === "m.room";

function memberships(event: RawEvent): Membership[] {
  const ts = event.origin_server_ts ?? 0;
  const legacy: Record<string, any>[] | undefined = event.content?.memberships;
  if (Array.isArray(legacy))
    return legacy.filter(roomCall).map((membership) => {
      const since = membership.created_ts ?? ts;
      return {
        userId: event.state_key!,
        since,
        expires: membership.expires_ts ?? since + (membership.expires ?? defaultExpiry),
      };
    });
  if (!event.content?.device_id || !roomCall(event.content)) return [];
  const since = event.content.created_ts ?? ts;
  return [{ userId: event.sender, since, expires: since + (event.content.expires ?? defaultExpiry) }];
}

export function callMembers(events: RawEvent[], now: number, left: (userId: string) => boolean = () => false) {
  const active = events
    .filter((event) => event.type === callMemberType)
    .flatMap(memberships)
    .filter((membership) => membership.expires > now && !left(membership.userId))
    .sort((a, b) => a.since - b.since);
  return {
    users: [...new Set(active.map((membership) => membership.userId))],
    expires: active.length ? Math.min(...active.map((membership) => membership.expires)) : undefined,
  };
}
