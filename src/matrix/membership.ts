export type Intent = "join" | "leave";

export type View = "join" | "invite" | "hidden" | "gone";

export type MembershipAction = "show" | "hide" | "delete";

export type Answer = "ok" | "refused" | "unclear";

export type Result = "done" | "failed" | "replaced" | "renewed" | "changed";

type Want = { intent: Intent; generation: number };

export type Asked = Want & { tries: number; pending: boolean };

export type RoomMembership = {
  membership?: string;
  at: number;
  stale: (string | undefined)[];
  asked?: Asked;
  sent: Want[];
  heard?: { sync: number; membership: string };
  via?: string[];
};

export type MembershipEvent =
  | { type: "want"; intent: Intent; generation: number; since: number; via?: string[] }
  | { type: "sent"; generation: number }
  | { type: "answered"; generation: number; answer: Answer; at: number }
  | { type: "synced"; sync: number; membership?: string }
  | { type: "gone"; sync: number };

export const budget = 5;

export const backoff = (tries: number, retryAfterMs = 0) => Math.max(retryAfterMs, Math.min(1000 * 2 ** tries, 30000));

const blank: RoomMembership = { at: 0, stale: [], sent: [] };

const known = (membership: string, at: number, { asked, via }: RoomMembership = blank): RoomMembership => ({
  membership,
  at,
  stale: [],
  asked: asked && { ...asked, pending: false },
  sent: [],
  via,
});

export const pending = (room: RoomMembership | undefined) => (room?.asked?.pending ? room.asked : undefined);

const unclear = (values: (string | undefined)[], membership: string) =>
  values.includes(undefined) || values.includes(membership);

export function view(room: RoomMembership = blank): View {
  const intent = pending(room)?.intent;
  if (intent) return intent === "leave" ? "hidden" : "join";
  if (room.membership === "leave" || room.membership === "ban") return "gone";
  return room.membership === "invite" ? "invite" : "join";
}

function apply(room: RoomMembership, event: MembershipEvent): RoomMembership {
  const { membership, stale, asked, sent } = room;
  const want = pending(room);
  switch (event.type) {
    case "want": {
      if (asked && asked.generation > event.since && asked.intent !== event.intent) return room;
      const via = event.via?.length ? event.via : room.via;
      if (want?.intent === event.intent && !want.tries) return { ...room, via };
      return { ...room, via, asked: { intent: event.intent, generation: event.generation, tries: 0, pending: true } };
    }
    case "sent": {
      if (want?.generation !== event.generation) return room;
      const listed = sent.some(({ generation }) => generation === want.generation);
      const { intent, generation } = want;
      return {
        ...room,
        asked: { ...want, tries: want.tries + 1 },
        sent: listed ? sent : [...sent, { intent, generation }],
      };
    }
    case "answered": {
      const index = sent.findIndex(({ generation }) => generation === event.generation);
      if (index < 0) return room;
      const { intent } = sent[index]!;
      const current = want?.generation === event.generation;
      if (event.answer === "ok")
        return {
          ...room,
          membership: intent,
          at: event.at,
          stale: [...stale, membership, ...sent.slice(0, index).map(({ intent }) => intent)],
          asked: current ? { ...want, pending: false } : asked,
          sent: sent.slice(index + 1),
        };
      const spent = current && (event.answer === "refused" || want.tries >= budget);
      return {
        ...room,
        asked: spent ? { ...want, pending: false } : asked,
        sent: event.answer === "refused" ? sent.toSpliced(index, 1) : sent,
      };
    }
    case "synced": {
      if (event.membership === undefined) return room;
      const older = event.sync <= room.at && unclear(stale, event.membership);
      const before = [
        membership,
        ...sent.filter(({ generation }) => generation !== want?.generation).map(({ intent }) => intent),
      ];
      const waiting =
        want !== undefined &&
        (event.membership === want.intent ? before.includes(want.intent) : unclear(before, event.membership));
      if (older) return room;
      if (waiting) return { ...room, heard: { sync: event.sync, membership: event.membership } };
      return known(event.membership, event.sync, room);
    }
    case "gone":
      return want || event.sync <= room.at ? room : known("leave", event.sync, room);
  }
}

function result(event: MembershipEvent, next: RoomMembership, intent: Intent): Result {
  const want = pending(next);
  if (want) return want.intent === intent ? "renewed" : "replaced";
  if (event.type === "synced") return next.membership === intent ? "done" : "changed";
  return event.type === "answered" && event.answer === "ok" ? "done" : "failed";
}

export const settled = (room: RoomMembership, sync: number) =>
  !pending(room) && view(room) === "gone" && sync >= Math.max(room.at, room.asked?.generation ?? 0);

export function reduce(room: RoomMembership | undefined, event: MembershipEvent) {
  if (!room && (event.type === "sent" || event.type === "answered"))
    return { room, action: undefined, finished: undefined };
  const current = room ?? (event.type === "want" ? known("leave", 0) : blank);
  const applied = apply(current, event);
  const { heard } = applied;
  const next =
    heard && !pending(applied) ? apply({ ...applied, heard: undefined }, { type: "synced", ...heard }) : applied;
  const shown = view(next);
  const action: MembershipAction = shown === "gone" ? "delete" : shown === "hidden" ? "hide" : "show";
  const changed = view(current) !== shown || (event.type === "synced" && action === "show");
  const want = pending(current);
  const finished =
    want && pending(next)?.generation !== want.generation
      ? { ...want, result: result(event, next, want.intent) }
      : undefined;
  return { room: next, action: changed ? action : undefined, finished };
}
