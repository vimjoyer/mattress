import type { History, HistoryOp, Timeline, TimelineEvent, TimelineOp } from "./types";

const matches = (existing: TimelineEvent, event: TimelineEvent) =>
  existing.id === event.id || (event.txnId !== undefined && existing.txnId === event.txnId);

const merge = (events: TimelineEvent[], incoming: TimelineEvent[]) =>
  incoming.reduce((next, event) => {
    const delivered = next.findIndex((existing) => existing.id === event.id);
    const index = delivered < 0 ? next.findLastIndex((existing) => matches(existing, event)) : delivered;
    if (index < 0) return [...next, event];
    return next.with(index, event).filter((existing, position) => position === index || !matches(existing, event));
  }, events);

const unsent = (events: TimelineEvent[], incoming: TimelineEvent[]) =>
  events.filter((event) => event.status && !incoming.some((other) => matches(event, other)));

export function applyTimeline(timeline: Timeline | undefined, op: TimelineOp): Timeline {
  const events = timeline?.events ?? [];
  if (op.mode === "reset") {
    return { events: [...merge([], op.events), ...unsent(events, op.events)], prevBatch: op.prevBatch ?? undefined, start: op.prevBatch === null };
  }
  if (op.mode === "remove") {
    const removed = new Set(op.events.map((event) => event.id));
    if (!timeline || !events.some((event) => removed.has(event.id))) return timeline ?? { events, start: false };
    return { ...timeline, events: events.filter((event) => !removed.has(event.id)) };
  }
  if (op.mode === "prepend") {
    const known = new Set(events.map((event) => event.id));
    return {
      events: [...op.events.filter((event) => !known.has(event.id)), ...events],
      prevBatch: op.prevBatch ?? undefined,
      start: op.prevBatch === null,
    };
  }
  if (op.mode === "tail") {
    const kept = events.filter((event) => !op.events.some((incoming) => matches(event, incoming)));
    return {
      prevBatch: timeline?.prevBatch,
      start: timeline?.start ?? false,
      events: [...kept.filter((event) => !event.status), ...merge([], op.events), ...unsent(kept, op.events)],
    };
  }
  return { prevBatch: timeline?.prevBatch, start: timeline?.start ?? false, events: merge(events, op.events) };
}

const token = (value: string | null | undefined, previous: string | undefined) =>
  value === null ? undefined : (value ?? previous);

export function applyHistory(history: History | undefined, op: HistoryOp): History {
  if (op.mode === "reset" || !history) {
    return { events: op.events, before: token(op.before, undefined), after: token(op.after, undefined) };
  }
  const known = new Set(history.events.map((event) => event.id));
  const fresh = op.events.filter((event) => !known.has(event.id));
  return op.mode === "prepend"
    ? { ...history, events: [...fresh, ...history.events], before: token(op.before, history.before) }
    : { ...history, events: [...history.events, ...fresh], after: token(op.after, history.after) };
}
