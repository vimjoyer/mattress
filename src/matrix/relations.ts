import type { TimelineEvent } from "./types";

export type Reaction = { key: string; senders: string[]; mine?: string };

export function reactionForSend(content: Record<string, unknown>): ["m.reaction", Record<string, unknown>] {
  const relation = content["m.relates_to"] as Record<string, unknown> | undefined;
  const id = relation?.event_id;
  if (relation?.rel_type !== "m.annotation" || typeof relation.key !== "string" ||
      typeof id !== "string" || !id.startsWith("$") || id.length < 2)
    throw new Error("A reaction needs a delivered message");
  return ["m.reaction", { "m.relates_to": { rel_type: "m.annotation", event_id: id, key: relation.key } }];
}

export type Edit = { id: string; ts: number; content: Record<string, any> };

export type Poll = { votes: Record<string, string[]>; ended?: number };

export type VerificationProgress = { ready?: boolean; done?: string[]; cancel?: { sender: string; code?: string } };

export type Relations = {
  failures: Record<string, TimelineEvent[]>;
  redacted: Record<string, true>;
  edits: Record<string, Edit>;
  reactions: Record<string, Reaction[]>;
  threads: Record<string, string[]>;
  polls: Record<string, Poll>;
  verifications: Record<string, VerificationProgress>;
};

const pollEnds = new Set(["m.poll.end", "org.matrix.msc3381.poll.end"]);

const pollAnswers = (event: TimelineEvent): unknown =>
  event.type === "m.poll.response"
    ? event.content["m.selections"]
    : event.type === "org.matrix.msc3381.poll.response"
      ? event.content["org.matrix.msc3381.poll.response"]?.answers
      : undefined;

const relation = (event: TimelineEvent) => event.content["m.relates_to"] as Record<string, any> | undefined;

function validEdit(event: TimelineEvent, original?: TimelineEvent) {
  const content = event.content["m.new_content"];
  return (
    !event.redacted && event.status !== "failed" && event.stateKey === undefined &&
    content && typeof content === "object" && !Array.isArray(content) &&
    (!original || (original.sender === event.sender && original.type === event.type &&
      original.stateKey === undefined && relation(original)?.rel_type !== "m.replace"))
  );
}

export function editHistory(original: TimelineEvent, events: TimelineEvent[], related: Relations): Edit[] {
  if (original.redacted || related.redacted[original.id]) return [];
  const versions = new Map<string, Edit>();
  const latest = related.edits[original.id];
  if (latest) versions.set(latest.id, latest);
  for (const event of events) {
    const target = relation(event);
    if (target?.rel_type !== "m.replace" || target.event_id !== original.id || !validEdit(event, original)) continue;
    versions.set(event.id, { id: event.id, ts: event.ts, content: event.content["m.new_content"] });
  }
  for (const event of events) if (event.redacted) versions.delete(event.id);
  const edits = [...versions.values()].filter((edit) => !related.redacted[edit.id]);
  edits.sort((a, b) => b.ts - a.ts || (a.id < b.id ? 1 : -1));
  return [...edits, original];
}

export function relations(events: TimelineEvent[], me: string): Relations {
  const senders = new Map(events.map((event) => [event.id, event.sender]));
  const live = events.filter((event) => event.status !== "failed");
  const redacted: Record<string, true> = {};
  for (const event of live) {
    const target = event.content.redacts;
    if (event.type === "m.room.redaction" && typeof target === "string") redacted[target] = true;
  }
  for (const event of events) if (event.redacted || (event.txnId && redacted[event.txnId])) redacted[event.id] = true;
  const kept = live.filter((event) => !redacted[event.id]);

  const originals = new Map(events.map((event) => [event.id, event]));
  const failures: Record<string, TimelineEvent[]> = {};
  for (const event of events) {
    if (event.status !== "failed" || !event.txnId) continue;
    const target = relation(event);
    let id = target?.event_id;
    if (event.type === "m.room.redaction") {
      id = event.content.redacts;
      const removed = originals.get(id);
      if (removed?.type === "m.reaction") id = relation(removed)?.event_id;
    } else if (!["m.annotation", "m.replace", "m.thread", "m.reference"].includes(target?.rel_type)) continue;
    if (typeof id === "string" && id.startsWith("$")) (failures[id] ??= []).push(event);
  }
  const edits: Record<string, Edit> = {};
  const ranks = new Map<string, { rank: number; id: string }>();
  const replacements = kept.flatMap((event) =>
    event.replacement && !redacted[event.replacement.id] ? [event, event.replacement] : [event],
  );
  for (const event of replacements) {
    const target = relation(event);
    const content = event.content["m.new_content"];
    if (target?.rel_type !== "m.replace" || !validEdit(event, originals.get(target.event_id))) continue;
    const rank = event.status ? Infinity : event.ts;
    const current = ranks.get(target.event_id);
    if (current && (current.rank > rank || (current.rank === rank && current.id >= event.id))) continue;
    ranks.set(target.event_id, { rank, id: event.id });
    edits[target.event_id] = { id: event.id, ts: event.ts, content };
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

  const threads: Record<string, string[]> = {};
  for (const event of kept) {
    const target = relation(event);
    if (target?.rel_type === "m.thread" && typeof target.event_id === "string")
      (threads[target.event_id] ??= []).push(event.id);
  }

  const ends: Record<string, number> = {};
  for (const event of kept) {
    const target = relation(event);
    if (
      pollEnds.has(event.type) &&
      target?.rel_type === "m.reference" &&
      senders.get(target.event_id) === event.sender
    )
      ends[target.event_id] = Math.min(ends[target.event_id] ?? Infinity, event.ts);
  }
  const polls: Record<string, Poll> = {};
  const voted: Record<string, number> = {};
  for (const event of kept) {
    const target = relation(event);
    const answers = pollAnswers(event);
    if (target?.rel_type !== "m.reference" || !Array.isArray(answers)) continue;
    const key = `${target.event_id} ${event.sender}`;
    if (event.ts > (ends[target.event_id] ?? Infinity) || (voted[key] ?? -Infinity) > event.ts) continue;
    voted[key] = event.ts;
    (polls[target.event_id] ??= { votes: {} }).votes[event.sender] = answers.filter(
      (id) => typeof id === "string",
    );
  }
  for (const [id, ts] of Object.entries(ends)) (polls[id] ??= { votes: {} }).ended = ts;

  const verifications: Record<string, VerificationProgress> = {};
  for (const event of kept) {
    const target = relation(event);
    if (!event.type.startsWith("m.key.verification.") || target?.rel_type !== "m.reference") continue;
    const progress = (verifications[target.event_id] ??= {});
    if (event.type === "m.key.verification.ready") progress.ready = true;
    if (event.type === "m.key.verification.done") (progress.done ??= []).push(event.sender);
    if (event.type === "m.key.verification.cancel") progress.cancel ??= { sender: event.sender, code: event.content.code };
  }

  return { failures, redacted, edits, reactions, threads, polls, verifications };
}

export function previewRelations(event: TimelineEvent, events: TimelineEvent[]) {
  const relevant = events.filter((item) =>
    item.id === event.id || item.type === "m.room.redaction" || relation(item)?.event_id === event.id,
  );
  return relations([...relevant, event], "");
}

export const latestContent = (event: TimelineEvent, related: Relations) =>
  related.edits[event.id]?.content ?? event.content;

export const replyId = (event: TimelineEvent): string | undefined => {
  const relation = event.content["m.relates_to"];
  return relation?.is_falling_back ? undefined : relation?.["m.in_reply_to"]?.event_id;
};
