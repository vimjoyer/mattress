import { matchingMessages, matchingRooms } from "./search.ts";
import type { Room, TimelineEvent } from "./types";

const room: Room = {
  id: "!room:example.org", name: "Book club", alias: "#readers:example.org", invite: false, space: false,
  dm: false, encrypted: true, children: [], unread: 0, highlights: 0, bump: 0, joined: 3,
};
for (const query of ["BOOK", "#readers", "!room:example.org"]) {
  const matches = matchingRooms([room, { ...room, invite: true }, { ...room, space: true }], query);
  if (matches.length !== 1 || matches[0] !== room) throw new Error("Room lookup failed");
}
const original = { id: "$1", type: "m.room.message", sender: "@a:example.org", ts: 1, content: { body: "Obsolete" } };
const events: TimelineEvent[] = [
  original,
  { ...original, id: "$2", ts: 2, content: {
    body: "* New schedule", "m.new_content": { body: "New schedule" },
    "m.relates_to": { rel_type: "m.replace", event_id: "$1" },
  } },
  { ...original, id: "$3", content: { body: "> New schedule\n\nSure" } },
  { ...original, id: "$4", content: { body: "New schedule" } },
  { ...original, id: "$5", type: "m.room.redaction", content: { redacts: "$4" } },
  { ...original, id: "$6", type: "m.room.encrypted" },
  { ...original, id: "$7", sender: "@ignored:example.org" },
];
if (matchingMessages(events, "obsolete", ["@ignored:example.org"]).length) throw new Error("Found stale text");
const matches = matchingMessages(events, "sched NEW", []);
if (matches.length !== 1 || matches[0] !== original) throw new Error("Expected only the edited message");
console.log("ok  search matches room aliases and visible message text after edits and deletions");
