import type { History, HistoryOp, Timeline, TimelineEvent, TimelineOp } from "./types";

export function loadedEvents(live: TimelineEvent[], history?: TimelineEvent[]) {
  if (!history) return live;
  const events = new Map(history.map((event) => [event.id, event]));
  for (const event of live) if (!events.get(event.id)?.redacted) events.set(event.id, event);
  return [...events.values()];
}

const matches = (existing: TimelineEvent, event: TimelineEvent) =>
  existing.id === event.id || (event.txnId !== undefined && existing.txnId === event.txnId);

const matcher = (incoming: TimelineEvent[]) => {
  const ids = new Set(incoming.map((event) => event.id));
  const txnIds = new Set(incoming.flatMap((event) => (event.txnId === undefined ? [] : [event.txnId])));
  return (existing: TimelineEvent) => ids.has(existing.id) || (existing.txnId !== undefined && txnIds.has(existing.txnId));
};

const merge = (events: TimelineEvent[], incoming: TimelineEvent[]): TimelineEvent[] => {
  if (events.length && !events.some(matcher(incoming))) return [...events, ...merge([], incoming)];
  return incoming.reduce((next, event) => {
    const delivered = next.findIndex((existing) => existing.id === event.id);
    const index = delivered < 0 ? next.findLastIndex((existing) => matches(existing, event)) : delivered;
    if (index < 0) return [...next, event];
    return next.with(index, event).filter((existing, position) => position === index || !matches(existing, event));
  }, events);
};

const pending = (events: TimelineEvent[], incoming: TimelineEvent[]) => {
  const hit = matcher(incoming);
  return events.filter((event) => (event.status || event.awaitingSync) && !hit(event));
};

export function applyTimeline(timeline: Timeline | undefined, op: TimelineOp): Timeline {
  const events = timeline?.events ?? [];
  if (op.mode === "reset") {
    return { events: [...merge([], op.events), ...pending(events, op.events)], prevBatch: op.prevBatch ?? undefined, start: op.prevBatch === null };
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
    const hit = matcher(op.events);
    const kept = events.filter((event) => !hit(event));
    return {
      prevBatch: timeline?.prevBatch,
      start: timeline?.start ?? false,
      events: [...kept.filter((event) => !event.status), ...merge([], op.events), ...kept.filter((event) => event.status)],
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
