export type Intent = "join" | "leave";

export type View = "join" | "invite" | "hidden" | "gone";

export type MembershipAction = "show" | "hide" | "delete";

export type RoomMembership = {
  membership?: string;
  at: number;
  asked: number;
  stale: (string | undefined)[];
  requests: { id: number; intent: Intent }[];
};

export type MembershipEvent =
  | { type: "request"; id: number; intent: Intent }
  | { type: "succeeded"; id: number; at: number }
  | { type: "failed"; id: number }
  | { type: "synced"; sync: number; membership?: string }
  | { type: "gone"; sync: number };

const blank: RoomMembership = { at: 0, asked: 0, stale: [], requests: [] };

const known = (membership: string, at: number, asked = 0): RoomMembership => ({
  membership,
  at,
  asked,
  stale: [],
  requests: [],
});

export const superseded = (room: RoomMembership | undefined, id: number) => id < (room?.asked ?? 0);

export const newest = (room: RoomMembership | undefined, id: number) => room?.requests.at(-1)?.id === id;

const unclear = (values: (string | undefined)[], membership: string) =>
  values.includes(undefined) || values.includes(membership);

export function view({ membership, requests }: RoomMembership = blank): View {
  const intent = requests.at(-1)?.intent;
  if (intent) return intent === "leave" ? "hidden" : "join";
  if (membership === "leave" || membership === "ban") return "gone";
  return membership === "invite" ? "invite" : "join";
}

function apply(room: RoomMembership, event: MembershipEvent): RoomMembership {
  const { membership, at, asked, stale, requests } = room;
  switch (event.type) {
    case "request":
      if (superseded(room, event.id)) return room;
      return { ...room, asked: event.id, requests: [...requests, { id: event.id, intent: event.intent }] };
    case "succeeded": {
      const index = requests.findIndex(({ id }) => id === event.id);
      if (index < 0) return room;
      return {
        membership: requests[index]!.intent,
        at: event.at,
        asked,
        stale: [...stale, membership, ...requests.slice(0, index).map(({ intent }) => intent)],
        requests: requests.slice(index + 1),
      };
    }
    case "failed":
      return { ...room, requests: requests.filter(({ id }) => id !== event.id) };
    case "synced": {
      if (event.membership === undefined) return room;
      const older = event.sync <= at && unclear(stale, event.membership);
      const before = [membership, ...requests.slice(0, -1).map(({ intent }) => intent)];
      const intent = requests.at(-1)?.intent;
      const pending =
        intent !== undefined &&
        (event.membership === intent ? before.includes(intent) : unclear(before, event.membership));
      return older || pending ? room : known(event.membership, event.sync, asked);
    }
    case "gone":
      return requests.length || event.sync <= at ? room : known("leave", event.sync, asked);
  }
}

export const settled = (room: RoomMembership, sync: number) =>
  !room.requests.length && view(room) === "gone" && sync >= Math.max(room.at, room.asked);

export function reduce(room: RoomMembership | undefined, event: MembershipEvent) {
  if (!room && (event.type === "succeeded" || event.type === "failed")) return { room, action: undefined };
  const current = room ?? (event.type === "request" ? known("leave", 0) : blank);
  const next = apply(current, event);
  const shown = view(next);
  const action: MembershipAction = shown === "gone" ? "delete" : shown === "hidden" ? "hide" : "show";
  const changed = view(current) !== shown || (event.type === "synced" && action === "show");
  return { room: next, action: changed ? action : undefined };
}
