import type { TimelineEvent } from "./types";

export type Reaction = { key: string; senders: string[]; mine?: string };

export type Edit = { ts: number; content: Record<string, any> };

export type Relations = {
  redacted: Record<string, true>;
  edits: Record<string, Edit>;
  reactions: Record<string, Reaction[]>;
};

const relation = (event: TimelineEvent) => event.content["m.relates_to"] as Record<string, any> | undefined;

export function relations(events: TimelineEvent[], me: string): Relations {
  const senders = new Map(events.map((event) => [event.id, event.sender]));
  const live = events.filter((event) => event.status !== "failed");
  const redacted: Record<string, true> = {};
  for (const event of live) {
    const target = event.content.redacts;
    if (event.type === "m.room.redaction" && typeof target === "string") redacted[target] = true;
  }
  for (const event of events) if (event.redacted) redacted[event.id] = true;
  const kept = live.filter((event) => !redacted[event.id]);

  const edits: Record<string, Edit> = {};
  for (const event of kept) {
    const target = relation(event);
    const content = event.content["m.new_content"];
    if (target?.rel_type !== "m.replace" || !content) continue;
    const original = senders.get(target.event_id);
    if (original && original !== event.sender) continue;
    edits[target.event_id] = { ts: event.ts, content };
  }

  const reactions: Record<string, Reaction[]> = {};
  for (const event of kept) {
    const target = relation(event);
    if (event.type !== "m.reaction" || target?.rel_type !== "m.annotation" || typeof target.key !== "string")
      continue;
    const list = (reactions[target.event_id] ??= []);
    const existing = list.find((reaction) => reaction.key === target.key);
    const reaction = existing ?? { key: target.key, senders: [] };
    if (!existing) list.push(reaction);
    if (reaction.senders.includes(event.sender)) continue;
    reaction.senders.push(event.sender);
    if (event.sender === me) reaction.mine = event.id;
  }

  return { redacted, edits, reactions };
}

export const latestContent = (event: TimelineEvent, related: Relations) =>
  related.edits[event.id]?.content ?? event.content;
