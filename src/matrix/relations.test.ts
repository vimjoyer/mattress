import { editHistory, previewRelations, reactionForSend, relations } from "./relations.ts";
import type { TimelineEvent } from "./types";

const original = { id: "$start", type: "m.room.message", sender: "@a:example.org", ts: 0, content: { body: "First" } };
const annotation = (event_id: string) => ({ "m.relates_to": { rel_type: "m.annotation", event_id, key: "👍" } });
const [type, content] = reactionForSend({ ...annotation(original.id), body: "private" });
if (type !== "m.reaction" || JSON.stringify(content) !== JSON.stringify(annotation(original.id)))
  throw new Error("Expected a direct annotation with no other content");
for (const id of ["m123.45", "~local", ""]) {
  let rejected = false;
  try {
    reactionForSend(annotation(id));
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("Reaction targeted an undelivered message");
}
console.log("ok  reactions send only the annotation and require a server event ID");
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

const preview = previewRelations(original, events);
if (preview.edits[original.id]?.id !== latest.id) throw new Error("Preview missed a bundled edit");
if (previewRelations(original, [edit("$forged", 5, { sender: "@b:example.org" })]).edits[original.id])
  throw new Error("Preview accepted another sender's edit");
const removed = { ...original, id: "$remove", type: "m.room.redaction", content: { redacts: original.id } };
if (!previewRelations(original, [removed]).redacted[original.id]) throw new Error("Preview kept deleted content");
if (!previewRelations(original, [{ ...original, redacted: true }]).redacted[original.id])
  throw new Error("Cached preview replaced a redaction");
console.log("ok  previews follow edits and deletions in the room");

const rejected = { status: "failed", txnId: "edit" } as const;
const reaction = { ...original, id: "$reaction", type, content };
const pending = relations([
  original,
  reaction,
  edit("edit", 5, rejected),
  { ...reaction, ...rejected, id: "react", txnId: "react" },
  { ...removed, ...rejected, id: "undo", txnId: "undo", content: { redacts: reaction.id } },
  { ...original, ...rejected, id: "reply", txnId: "reply", content: { "m.relates_to": { "m.in_reply_to": { event_id: original.id } } } },
], original.sender);
if (pending.failures[original.id]?.map((event) => event.txnId).join() !== "edit,react,undo")
  throw new Error("Failed actions lost their retry target");
if (pending.edits[original.id] || pending.redacted[reaction.id] || pending.reactions[original.id]?.[0]?.mine !== reaction.id)
  throw new Error("A failed action changed the original message");
console.log("ok  failed edits, reactions and removals stay on the original message for retry");
