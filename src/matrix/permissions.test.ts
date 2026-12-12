import { canDelete, canSend, canSendState } from "./permissions.ts";
import type { Room } from "./types";

const room: Room = {
  id: "!r:example.org", name: "Room", invite: false, dm: false, space: false, encrypted: false,
  children: [], unread: 0, highlights: 0, bump: 0, joined: 3,
  power: {
    users: { mod: 50, owner: Infinity },
    usersDefault: 0,
    eventsDefault: 10,
    events: { "m.room.pinned_events": 60, "m.room.redaction": 0 },
  },
};

const cases: [string, boolean][] = [
  ["members can remove their own messages", canDelete(room, "member", "member")],
  ["members cannot remove other messages", !canDelete(room, "member", "mod")],
  ["moderators can remove others' messages", canDelete(room, "mod", "member")],
  ["custom redact levels apply", !canDelete({ ...room, power: { ...room.power!, redact: 70 } }, "mod", "member")],
  ["redaction event permissions apply even to own messages", !canDelete({ ...room, power: { ...room.power!, events: {} } }, "member", "member")],
  ["pinning respects custom levels", !canSendState(room, "mod", "m.room.pinned_events")],
  ["creators can pin", canSendState(room, "owner", "m.room.pinned_events")],
  ["default send levels apply", !canSend(room, "member", "m.room.message")],
];
for (const [name, ok] of cases) {
  if (!ok) throw new Error(name);
  console.log("ok  " + name);
}
