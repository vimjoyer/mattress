import { destination, forwardContent } from "./forward.ts";
import type { Room } from "./types";

const source = { id: "$a", sender: "@a:example.org", type: "m.room.message", ts: 1, content: { body: "Original" } };
const content = {
  msgtype: "m.text",
  body: "> <@b:example.org> private\n\nNew",
  format: "org.matrix.custom.html",
  formatted_body: "<mx-reply><blockquote>private</blockquote></mx-reply><b>New</b>",
  "m.mentions": { room: true },
  "m.relates_to": { "m.in_reply_to": { event_id: "$other" }, rel_type: "m.thread" },
};
const copy = forwardContent(source, content)?.message;
if (!copy || copy.body !== "New" || copy.formatted_body !== "<b>New</b>" || "m.relates_to" in copy ||
    JSON.stringify(copy["m.mentions"]) !== "{}") throw new Error("Forwarded reply includes context or mentions");
if (forwardContent(source, { ...content, msgtype: "m.key.verification.request" })) throw new Error("Verification request");
const file = forwardContent(source, {
  msgtype: "m.image", body: "Sunset", filename: "photo.png", file: { url: "mxc://a/b", key: "secret" },
  info: { w: 100, h: 120, thumbnail_file: { key: "secret" } },
});
if (!file?.attachment || file.message.filename !== "photo.png" || JSON.stringify(file).includes("secret"))
  throw new Error("Attachment metadata");
const room: Room = {
  id: "!r:example.org", name: "Room", invite: false, dm: false, space: false, encrypted: false,
  children: [], unread: 0, highlights: 0, bump: 0, joined: 3,
  power: { users: {}, usersDefault: 0, events: { "m.room.encrypted": 50 } },
};
if (!destination(room, "me", "other") || destination(room, "me", room.id)) throw new Error("Wrong room");
for (const changes of [{ invite: true }, { space: true }, { encrypted: true }, { replacement: "!other" }])
  if (destination({ ...room, ...changes }, "me", "other")) throw new Error("Invalid destination");
console.log("ok  forwarding removes reply context, mentions and keys, and checks writable rooms");
