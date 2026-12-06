export type Seen = { id: string };

export type Arrival = Seen & { notify: boolean; mention: boolean; encrypted: boolean };

export type UnreadFact =
  | { type: "order"; events: Seen[] }
  | { type: "receipt" | "read"; id: string }
  | { type: "live" | "page" | "decrypted"; events: Arrival[]; now: number };

type Group = { id: string; count: number };

export type RoomUnread = {
  events: Record<string, string[]>;
  tail?: string;
  receipts: string[];
  alerted: string[];
  locked: { id: string; at: number }[];
  mentions: Group[];
};

const blank: RoomUnread = { events: {}, receipts: [], alerted: [], locked: [], mentions: [] };

const kept = { events: 200, slack: 100, receipts: 20, alerted: 200, locked: 50, mentions: 20 };

const lateness = 120_000;

const latest = (receipts: string[], id: string) =>
  [...receipts.filter((receipt) => receipt !== id), id].slice(-kept.receipts);

function following(room: RoomUnread, id: string) {
  const found = new Set([id]);
  for (const current of found) for (const next of room.events[current] ?? []) found.add(next);
  return found;
}

function reader(room: RoomUnread) {
  const earlier: Record<string, string[]> = {};
  for (const [id, next] of Object.entries(room.events)) for (const after of next) (earlier[after] ??= []).push(id);
  const behind = new Set(room.receipts);
  for (const current of behind) for (const before of earlier[current] ?? []) behind.add(before);
  return (id: string) => behind.has(id);
}

function link(events: RoomUnread["events"], ids: string[]) {
  const linked = { ...events };
  for (const [index, id] of ids.entries()) {
    const next = linked[id] ?? [];
    const after = ids[index + 1];
    linked[id] = after === undefined || after === id || next.includes(after) ? next : [...next, after];
  }
  return linked;
}

function prune(room: RoomUnread, recent: string[]): RoomUnread {
  const ids = Object.keys(room.events);
  if (ids.length <= kept.events + kept.slack) return room;
  const keep = new Set([
    ...ids.slice(-kept.events),
    ...recent.slice(-kept.events),
    room.tail,
    ...room.receipts,
    ...room.locked.map(({ id }) => id),
    ...room.mentions.map(({ id }) => id),
  ]);
  const next = new Map(ids.map((id) => [id, new Set(room.events[id])]));
  const earlier = new Map(ids.map((id) => [id, new Set<string>()]));
  for (const [id, after] of next) for (const later of after) earlier.get(later)!.add(id);
  for (const id of ids.filter((id) => !keep.has(id))) {
    for (const before of earlier.get(id)!) {
      next.get(before)!.delete(id);
      for (const after of next.get(id)!) {
        if (after === before) continue;
        next.get(before)!.add(after);
        earlier.get(after)!.add(before);
      }
    }
    for (const after of next.get(id)!) earlier.get(after)!.delete(id);
    next.delete(id);
    earlier.delete(id);
  }
  return { ...room, events: Object.fromEntries([...next].map(([id, after]) => [id, [...after]])) };
}

function runs(ids: string[]): Group[] {
  const size = Math.min(ids.length, kept.mentions);
  const edge = (index: number) => Math.floor((index * ids.length) / size);
  return Array.from({ length: size }, (_, index) => ({ id: ids[edge(index + 1) - 1]!, count: edge(index + 1) - edge(index) }));
}

function squeeze(groups: Group[], before: (a: string, b: string) => boolean): Group[] {
  if (groups.length <= kept.mentions) return groups;
  const merges = groups.slice(1).flatMap((later, index) => {
    const earlier = groups[index]!;
    const id = before(earlier.id, later.id) ? later.id : before(later.id, earlier.id) ? earlier.id : undefined;
    return id === undefined ? [] : [{ index, group: { id, count: earlier.count + later.count } }];
  });
  if (!merges.length) return groups;
  const { index, group } = merges.reduce((best, merge) => (merge.group.count < best.group.count ? merge : best));
  return squeeze(groups.toSpliced(index, 2, group), before);
}

function remember(room: RoomUnread, groups: Group[]) {
  const later = new Map<string, Set<string>>();
  const after = (id: string) => later.get(id) ?? later.set(id, following(room, id)).get(id)!;
  return squeeze([...room.mentions, ...groups], (a, b) => after(a).has(b));
}

function settle(room: RoomUnread) {
  if (!room.mentions.length) return room;
  const read = reader(room);
  return { ...room, mentions: room.mentions.filter(({ id }) => !read(id)) };
}

function receive(room: RoomUnread, id: string) {
  if (room.receipts.at(-1) === id) return room;
  const after = following(room, id);
  return { ...room, receipts: latest(room.receipts, id), locked: room.locked.filter((event) => after.has(event.id)) };
}

type Arrivals = Extract<UnreadFact, { events: Arrival[] }>;

function due(room: RoomUnread, fact: Arrivals, unread: Arrival[]) {
  if (fact.type === "decrypted") {
    const locked = new Set(room.locked.filter(({ at }) => fact.now - at < lateness).map(({ id }) => id));
    return unread.filter((event) => locked.has(event.id) && !event.encrypted);
  }
  const alerted = new Set(room.alerted);
  const newest = room.receipts.at(-1);
  const after = fact.type === "page" && newest !== undefined ? following(room, newest) : undefined;
  return unread.filter(({ id }) => !alerted.has(id) && (!after || after.has(id)));
}

function arrive(room: RoomUnread, fact: Arrivals): [RoomUnread, Arrival[]] {
  const ids = fact.events.map(({ id }) => id);
  const linked =
    fact.type === "live" && ids.length
      ? { ...room, events: link(room.events, room.tail ? [room.tail, ...ids] : ids), tail: ids.at(-1) }
      : room;
  const read = reader(linked);
  const unread = fact.events.filter(({ id }) => !read(id));
  const decided = due(linked, fact, unread);
  const settled = new Set(decided.map(({ id }) => id));
  const fresh = fact.type === "decrypted" ? [] : decided;
  const silent = fresh.filter((event) => event.encrypted && !event.notify);
  const known = new Set(room.mentions.map(({ id }) => id));
  const mentions = unread.filter((event) => event.mention && !known.has(event.id)).map(({ id }) => id);
  return [
    {
      ...linked,
      alerted: [...room.alerted, ...fresh.map(({ id }) => id)].slice(-kept.alerted),
      locked: [...room.locked.filter(({ id }) => !settled.has(id)), ...silent.map(({ id }) => ({ id, at: fact.now }))]
        .filter(({ at }) => fact.now - at < lateness)
        .slice(-kept.locked),
      mentions: remember(linked, fact.type === "live" ? runs(mentions) : mentions.map((id) => ({ id, count: 1 }))),
    },
    decided.filter(({ notify }) => notify),
  ];
}

function apply(room: RoomUnread, fact: UnreadFact): [RoomUnread, Arrival[]] {
  switch (fact.type) {
    case "order":
      return [settle({ ...room, events: link(room.events, fact.events.map(({ id }) => id)) }), []];
    case "receipt":
      return [settle(receive(room, fact.id)), []];
    case "read":
      return [{ ...receive(room, fact.id), mentions: [] }, []];
    case "live":
    case "page":
    case "decrypted":
      return arrive(room, fact);
  }
}

export const mentioned = (room?: RoomUnread) => room?.mentions.reduce((sum, { count }) => sum + count, 0) ?? 0;

export function reduce(room: RoomUnread = blank, fact: UnreadFact) {
  const [next, alerts] = apply(room, fact);
  const recent = "events" in fact ? fact.events.map(({ id }) => id) : [];
  return { room: prune(next, recent), alerts: alerts.map(({ id }) => id) };
}
