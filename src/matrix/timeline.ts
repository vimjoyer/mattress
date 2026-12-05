import type { History, HistoryOp, Timeline, TimelineEvent, TimelineOp } from "./types";

const merge = (events: TimelineEvent[], incoming: TimelineEvent[]) =>
  incoming.reduce((next, event) => {
    const index = next.findLastIndex(
      (existing) =>
        existing.id === event.id || (event.txnId !== undefined && existing.txnId === event.txnId),
    );
    return index < 0 ? [...next, event] : next.with(index, event);
  }, events);

export function applyTimeline(timeline: Timeline | undefined, op: TimelineOp): Timeline {
  const events = timeline?.events ?? [];
  if (op.mode === "reset") {
    return { events: merge([], op.events), prevBatch: op.prevBatch ?? undefined, start: op.prevBatch === null };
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
