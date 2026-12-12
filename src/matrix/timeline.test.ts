import { applyTimeline, loadedEvents } from "./timeline.ts";

const message = { id: "$one", sender: "@a:example.org", type: "m.room.message", ts: 1, content: { body: "Hi" } };
const sent = { ...message, id: "$two", txnId: "txn", ts: 2, awaitingSync: true };
const live = applyTimeline(undefined, { mode: "append", events: [message, sent] });
const page = applyTimeline(live, { mode: "reset", events: [message] });
if (page.events[1]?.id !== sent.id) throw new Error("History hid a message before sync delivered it");
const synced = { ...message, id: sent.id, ts: 3 };
for (const mode of ["tail", "reset", "append"] as const) {
  const updated = applyTimeline(page, { mode, events: [message, synced] });
  if (updated.events.length !== 2 || updated.events[1]?.ts !== 3) throw new Error("Duplicate local message");
  const reset = applyTimeline(updated, { mode: "reset", events: [message] });
  if (reset.events.length !== 1) throw new Error("A synced event survived a reset");
}
console.log("ok  history keeps acknowledged messages until sync replaces them");

const loaded = loadedEvents([message, synced], [{ ...message, redacted: true }, sent]);
if (loaded.length !== 2 || !loaded[0]?.redacted || loaded[1] !== synced)
  throw new Error("Overlapping history lost a redaction or repeated an echo");
console.log("ok  live updates and history share one copy of each event and keep redactions");
