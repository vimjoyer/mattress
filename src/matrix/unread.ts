export type Seen = { id: string; ts: number };

export type Arrival = Seen & { notify: boolean; mention: boolean; encrypted: boolean };

export type UnreadFact =
  | { type: "order"; events: Seen[] }
  | { type: "receipt"; id: string }
  | { type: "read"; id: string }
  | { type: "live" | "decrypted"; events: Arrival[]; now: number };

export type RoomUnread = {
  events: Record<string, { ts: number; next: string[] }>;
  receipts: string[];
  alerted: string[];
  locked: Seen[];
  mentions: (Seen & { count: number })[];
};

const blank: RoomUnread = { events: {}, receipts: [], alerted: [], locked: [], mentions: [] };

const kept = { events: 200, slack: 100, receipts: 20, alerted: 200, locked: 50, mentions: 20 };

const lateness = 120_000;

const latest = (receipts: string[], id: string) =>
  [...receipts.filter((receipt) => receipt !== id), id].slice(-kept.receipts);

function following(room: RoomUnread, id: string) {
  const found = new Set([id]);
  for (const current of found) for (const next of room.events[current]?.next ?? []) found.add(next);
  return found;
}

function reader(room: RoomUnread) {
  const earlier: Record<string, string[]> = {};
  for (const [id, { next }] of Object.entries(room.events)) for (const after of next) (earlier[after] ??= []).push(id);
  const behind = new Set(room.receipts);
  for (const current of behind) for (const before of earlier[current] ?? []) behind.add(before);
  const newest = room.receipts.at(-1);
  const ahead = newest === undefined ? new Set<string>() : following(room, newest);
  const point = room.receipts.findLast((receipt) => room.events[receipt]);
  return (event: Seen) =>
    behind.has(event.id) || (!ahead.has(event.id) && point !== undefined && event.ts <= room.events[point]!.ts);
}

function link(room: RoomUnread, order: Seen[]) {
  const linked = { ...room.events };
  for (const [index, { id, ts }] of order.entries()) {
    const next = linked[id]?.next ?? [];
    const after = order[index + 1]?.id;
    linked[id] = { ts, next: after === undefined || next.includes(after) ? next : [...next, after] };
  }
  const entries = Object.entries(linked);
  if (entries.length <= kept.events + kept.slack) return linked;
  const cut = entries.length - kept.events;
  return Object.fromEntries(
    entries
      .sort(([, a], [, b]) => a.ts - b.ts)
      .filter(([id], index) => index >= cut || room.receipts.includes(id)),
  );
}

function remember(mentions: RoomUnread["mentions"], { id, ts }: Seen) {
  const sorted = [...mentions, { id, ts, count: 1 }].sort((a, b) => a.ts - b.ts);
  if (sorted.length <= kept.mentions) return sorted;
  const sums = sorted.slice(1).map(({ count }, index) => sorted[index]!.count + count);
  const index = sums.indexOf(Math.min(...sums));
  return sorted.toSpliced(index, 2, { ...sorted[index + 1]!, count: sums[index]! });
}

function settle(room: RoomUnread) {
  if (!room.mentions.length) return room;
  const read = reader(room);
  return { ...room, mentions: room.mentions.filter((event) => !read(event)) };
}

type Arrivals = Extract<UnreadFact, { events: Arrival[] }>;

function due(room: RoomUnread, fact: Arrivals, unread: Arrival[]) {
  if (fact.type === "live") {
    const alerted = new Set(room.alerted);
    return unread.filter(({ id }) => !alerted.has(id));
  }
  const locked = new Set(room.locked.map(({ id }) => id));
  return unread.filter((event) => locked.has(event.id) && !event.encrypted && fact.now - event.ts < lateness);
}

function arrive(room: RoomUnread, fact: Arrivals): [RoomUnread, Arrival[]] {
  const read = reader(room);
  const unread = fact.events.filter((event) => !read(event));
  const decided = due(room, fact, unread);
  const settled = new Set(decided.map(({ id }) => id));
  const live = fact.type === "live" ? decided : [];
  const silent = live.filter((event) => event.encrypted && !event.notify);
  const known = new Set(room.mentions.map(({ id }) => id));
  const mentions = unread.filter((event) => event.mention && !known.has(event.id));
  return [
    {
      ...room,
      alerted: [...room.alerted, ...live.map(({ id }) => id)].slice(-kept.alerted),
      locked: [...room.locked.filter(({ id }) => !settled.has(id)), ...silent.map(({ id, ts }) => ({ id, ts }))]
        .filter(({ ts }) => fact.now - ts < lateness)
        .slice(-kept.locked),
      mentions: mentions.reduce(remember, room.mentions),
    },
    decided.filter(({ notify }) => notify),
  ];
}

function apply(room: RoomUnread, fact: UnreadFact): [RoomUnread, Arrival[]] {
  switch (fact.type) {
    case "order":
      return [settle({ ...room, events: link(room, fact.events) }), []];
    case "receipt":
      return [settle({ ...room, receipts: latest(room.receipts, fact.id) }), []];
    case "read":
      return [{ ...room, receipts: latest(room.receipts, fact.id), mentions: [] }, []];
    case "live":
    case "decrypted":
      return arrive(room, fact);
  }
}

export const mentioned = (room?: RoomUnread) => room?.mentions.reduce((sum, { count }) => sum + count, 0) ?? 0;

export function reduce(room: RoomUnread = blank, fact: UnreadFact) {
  const [next, alerts] = apply(room, fact);
  return { room: next, alerts: alerts.map(({ id }) => id) };
}
