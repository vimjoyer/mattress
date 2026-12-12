import { latestContent, relations } from "./relations.ts";
import type { Room, TimelineEvent } from "./types";

export function matchingRooms(rooms: Room[], query: string) {
  const text = query.toLowerCase();
  return rooms.filter((room) => !room.invite && !room.space &&
    [room.name, room.alias, room.dmUser, room.id].some((name) => name?.toLowerCase().includes(text)));
}

export function matchingMessages(events: TimelineEvent[], query: string, ignored: string[]) {
  const terms = query.toLowerCase().split(/\s+/);
  const related = relations(events, "");
  return events.filter((event) => {
    if (!event.id.startsWith("$") || event.status || related.redacted[event.id] || ignored.includes(event.sender)) return false;
    if (event.type !== "m.room.message" && event.type !== "m.sticker") return false;
    if (event.content["m.relates_to"]?.rel_type === "m.replace") return false;
    const body = latestContent(event, related).body;
    if (typeof body !== "string") return false;
    const text = body.replace(/^(> .*\n)+\n?/, "").toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
