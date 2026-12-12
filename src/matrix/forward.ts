import type { Room, TimelineEvent } from "./types";
import { canSend } from "./permissions.ts";

const media = new Set(["m.file", "m.image", "m.video", "m.audio"]);
const text = new Set(["m.text", "m.emote", "m.notice"]);

export function destination(room: Room, userId: string, source: string) {
  return room.id !== source && !room.invite && !room.space && !room.replacement &&
    canSend(room, userId, room.encrypted ? "m.room.encrypted" : "m.room.message");
}

export function forwardContent(event: TimelineEvent, content: TimelineEvent["content"]) {
  if (event.redacted || event.status || typeof content.body !== "string") return;
  if (event.type !== "m.room.message" && event.type !== "m.sticker") return;
  const msgtype = event.type === "m.sticker" ? "m.image" : content.msgtype;
  const attachment = media.has(msgtype);
  if (!attachment && !text.has(msgtype)) return;
  if (attachment && !String(content.file?.url ?? content.url).startsWith("mxc://")) return;
  const reply = content["m.relates_to"]?.["m.in_reply_to"];
  const body = reply ? content.body.replace(/^(> [^\n]*\n)+\n?/, "") : content.body;
  const message: Record<string, unknown> = { msgtype, body, "m.mentions": {} };
  if (content.format === "org.matrix.custom.html" && typeof content.formatted_body === "string") {
    message.format = content.format;
    message.formatted_body = content.formatted_body.replace(/^\s*<mx-reply\b[^>]*>[\s\S]*?<\/mx-reply>/i, "");
  }
  if (attachment) {
    const { w, h, duration, mimetype, size } = content.info ?? {};
    message.info = { w, h, duration, mimetype, size };
    if (typeof content.filename === "string") message.filename = content.filename;
    if (msgtype === "m.audio" && content["org.matrix.msc3245.voice"]) {
      message["org.matrix.msc3245.voice"] = {};
      message["org.matrix.msc1767.audio"] = content["org.matrix.msc1767.audio"];
    }
  }
  return { message, attachment };
}
