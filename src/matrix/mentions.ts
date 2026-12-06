import type { Room } from "./types";

export type Me = { userId: string; name?: string; keywords: string[] };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const glob = (pattern: string) => escape(pattern).replace(/\\\*/g, ".*").replace(/\\\?/g, ".");

const word = (pattern: string, body: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}_])(?:${pattern})(?![\\p{L}\\p{N}_])`, "iu").test(body);

const localpart = (userId: string) => userId.slice(1).split(":")[0]!;

export const canNotifyRoom = (power: Room["power"], sender: string) =>
  !!power && (power.users[sender] ?? power.usersDefault) >= power.roomNotify;

export function mentionsMe(me: Me, sender: string, content: Record<string, any>, roomNotify: boolean) {
  if (sender === me.userId) return false;
  const body = typeof content.body === "string" ? content.body : "";
  if (me.keywords.some((keyword) => word(glob(keyword), body))) return true;
  const mentions = content["m.mentions"];
  if (mentions && typeof mentions === "object")
    return (Array.isArray(mentions.user_ids) && mentions.user_ids.includes(me.userId)) || (mentions.room === true && roomNotify);
  const names = [me.name, localpart(me.userId), ...(roomNotify ? ["@room"] : [])];
  return names.some((name) => !!name && word(escape(name), body));
}
