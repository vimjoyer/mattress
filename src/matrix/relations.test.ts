import { editHistory, relations } from "./relations.ts";
import type { TimelineEvent } from "./types";

const original = { id: "$start", type: "m.room.message", sender: "@a:example.org", ts: 0, content: { body: "First" } };
const edit = (id: string, ts: number, changes?: Partial<TimelineEvent>): TimelineEvent => ({
  ...original, id, ts,
  content: { "m.relates_to": { rel_type: "m.replace", event_id: original.id }, "m.new_content": { body: id } },
  ...changes,
});
const latest = edit("$latest", 3);
const events = [
  { ...original, replacement: latest },
  edit("$old", 1),
  edit("$gone", 2),
  { ...original, id: "$delete", type: "m.room.redaction", content: { redacts: "$gone" } },
  edit("$foreign", 4, { sender: "@b:example.org" }),
  edit("$failed", 5, { status: "failed" }),
  edit("$wrong", 6, { type: "m.sticker" }),
  edit("$state", 7, { stateKey: "" }),
  edit("$redacted", 8, { redacted: true }),
];
const related = relations(events, "");
if (related.edits[original.id]?.id !== latest.id) throw new Error("Incorrect current edit");
const versions = editHistory(original, [...events, latest, edit("$a", 3)], related);
if (versions.map((item) => item.id).join() !== "$latest,$a,$old,$start") throw new Error("Incorrect edit history");
if (editHistory({ ...original, redacted: true }, events, related).length) throw new Error("Deleted message");
console.log("ok  edits respect sender, type, redactions, duplicates and timestamp ties");
