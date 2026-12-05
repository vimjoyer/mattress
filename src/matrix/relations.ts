import type { TimelineEvent } from "./types";

export type Reaction = { key: string; senders: string[]; mine?: string };

export type Relations = {
  byId: Map<string, TimelineEvent>;
  redacted: Set<string>;
  edits: Map<string, TimelineEvent>;
  reactions: Map<string, Reaction[]>;
};

const relation = (event: TimelineEvent) => event.content["m.relates_to"] as Record<string, any> | undefined;

export function relations(events: TimelineEvent[], me: string): Relations {
  const byId = new Map(events.map((event) => [event.id, event]));
  const live = events.filter((event) => event.status !== "failed");
  const redacted = new Set(
    live.flatMap((event) =>
      event.type === "m.room.redaction" && typeof event.content.redacts === "string" ? [event.content.redacts] : [],
    ),
  );
  for (const event of events) if (event.redacted) redacted.add(event.id);
  const kept = live.filter((event) => !redacted.has(event.id));

  const edits = new Map<string, TimelineEvent>();
  for (const event of kept) {
    const target = relation(event);
    if (target?.rel_type !== "m.replace" || !event.content["m.new_content"]) continue;
    const original = byId.get(target.event_id);
    if (original && original.sender !== event.sender) continue;
    edits.set(target.event_id, event);
  }

  const reactions = new Map<string, Reaction[]>();
  for (const event of kept) {
    const target = relation(event);
    if (event.type !== "m.reaction" || target?.rel_type !== "m.annotation" || typeof target.key !== "string") continue;
    const list = reactions.get(target.event_id) ?? [];
    reactions.set(target.event_id, list);
    const existing = list.find((reaction) => reaction.key === target.key);
    const reaction = existing ?? { key: target.key, senders: [] };
    if (!existing) list.push(reaction);
    if (reaction.senders.includes(event.sender)) continue;
    reaction.senders.push(event.sender);
    if (event.sender === me) reaction.mine = event.id;
  }

  return { byId, redacted, edits, reactions };
}

export const latestContent = (event: TimelineEvent, related: Relations) =>
  (related.edits.get(event.id)?.content["m.new_content"] as Record<string, any> | undefined) ?? event.content;
