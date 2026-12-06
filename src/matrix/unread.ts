export type Seen = { id: string; ts: number };

export type Arrival = Seen & { notify: boolean; mention: boolean; encrypted: boolean };

export type UnreadFact =
  | { type: "order"; events: Seen[] }
  | { type: "receipt"; id: string }
  | { type: "read"; id: string }
  | { type: "live"; events: Arrival[] }
  | { type: "decrypted"; events: Arrival[]; now: number };

export type RoomUnread = {
  events: Record<string, { ts: number; next: string[] }>;
  receipts: string[];
  alerted: Record<string, boolean>;
  mentions: Seen[];
};

const blank: RoomUnread = { events: {}, receipts: [], alerted: {}, mentions: [] };

const kept = { events: 300, receipts: 20, alerted: 200 };

const lateness = 120_000;

const latest = (receipts: string[], id: string) =>
  [...receipts.filter((receipt) => receipt !== id), id].slice(-kept.receipts);

function following(room: RoomUnread, id: string) {
  const found = new Set([id]);
  for (const current of found) for (const next of room.events[current]?.next ?? []) found.add(next);
  return found;
}

function read(room: RoomUnread, event: Seen) {
  const after = following(room, event.id);
  if (room.receipts.some((receipt) => after.has(receipt))) return true;
  const newest = room.receipts.at(-1);
  if (newest !== undefined && following(room, newest).has(event.id)) return false;
  const point = room.receipts.findLast((receipt) => room.events[receipt]);
  return point !== undefined && event.ts <= room.events[point]!.ts;
}

function link(events: RoomUnread["events"], order: Seen[]) {
  const linked = { ...events };
  for (const [index, { id, ts }] of order.entries()) {
    const next = linked[id]?.next ?? [];
    const after = order[index + 1]?.id;
    linked[id] = { ts, next: after === undefined || next.includes(after) ? next : [...next, after] };
  }
  return Object.fromEntries(
    Object.entries(linked)
      .sort(([, a], [, b]) => a.ts - b.ts)
      .slice(-kept.events),
  );
}

function due(room: RoomUnread, fact: Extract<UnreadFact, { events: Arrival[] }>, event: Arrival) {
  if (fact.type === "live") return room.alerted[event.id] === undefined;
  return room.alerted[event.id] === false && !event.encrypted && fact.now - event.ts < lateness;
}

function apply(room: RoomUnread, fact: UnreadFact): [RoomUnread, Arrival[]] {
  switch (fact.type) {
    case "order":
      return [{ ...room, events: link(room.events, fact.events) }, []];
    case "receipt":
      return [{ ...room, receipts: latest(room.receipts, fact.id) }, []];
    case "read":
      return [{ ...room, receipts: latest(room.receipts, fact.id), mentions: [] }, []];
    case "live":
    case "decrypted": {
      const unread = fact.events.filter((event) => !read(room, event));
      const decided = unread.filter((event) => due(room, fact, event));
      const mentions = unread
        .filter((event) => event.mention && !room.mentions.some(({ id }) => id === event.id))
        .map(({ id, ts }) => ({ id, ts }));
      const alerted = [...Object.entries(room.alerted), ...decided.map(({ id, notify }) => [id, notify] as const)];
      return [
        {
          ...room,
          alerted: Object.fromEntries(alerted.slice(-kept.alerted)),
          mentions: [...room.mentions, ...mentions],
        },
        decided.filter(({ notify }) => notify),
      ];
    }
  }
}

export function reduce(room: RoomUnread = blank, fact: UnreadFact) {
  const [next, alerts] = apply(room, fact);
  return {
    room: { ...next, mentions: next.mentions.filter((event) => !read(next, event)) },
    alerts: alerts.map(({ id }) => id),
  };
}
